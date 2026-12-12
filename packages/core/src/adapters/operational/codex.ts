import type { QuotaWindow } from '@hs/protocol';
import { PlanIdSchema } from '@hs/protocol';
import { z } from 'zod';
import { composeCoverage } from '../../billing/compose-coverage.js';
import { FORBIDDEN_CODEX_METHODS, guardedPeer } from '../../billing/forbidden.js';
import { sameFilesystemPath } from '../../git/git.js';
import { JsonlPeer } from '../../proc/jsonl-peer.js';
import { spawnSafe } from '../../proc/run.js';
import { CodexTokenNormalizer } from '../../telemetry/normalize/codex.js';
import { parseCodexRateLimitsResponse } from '../../telemetry/quota/codex.js';
import {
  type AuthorizationScope,
  type CodexPeer,
  type NativeObservation,
  type OperationalAdapter,
  type TurnRequest,
  type TurnResult,
  unchecked,
} from './contracts.js';
import { resolveProviderCommand, version, watchProviderActivity } from './process.js';
import { APPROVED_READ_ONLY, supportsApprovedReadOnly } from './profiles.js';

const Id = z.string().min(1).max(256);
const Account = z.object({
  account: z
    .object({
      type: z.string(),
      planType: z.string().nullable().optional(),
      workspaceName: z.string().nullable().optional(),
    })
    .nullable(),
  userId: Id.nullable().optional(),
});
const Models = z.object({
  data: z
    .array(
      z.object({
        model: Id,
        hidden: z.boolean().optional(),
        defaultServiceTier: z.string().nullish(),
        supportedReasoningEfforts: z.array(z.object({ reasoningEffort: Id })).default([]),
      }),
    )
    .max(500),
  nextCursor: Id.nullish(),
});
const NativeLimits = z.object({
  planType: Id,
  credits: z.object({
    hasCredits: z.boolean(),
    unlimited: z.boolean(),
    balance: z.string().nullable(),
  }),
  spendControlReached: z.boolean(),
  rateLimitReachedType: z.string().nullable(),
  primary: z.object({ usedPercent: z.number() }).nullish(),
  secondary: z.object({ usedPercent: z.number() }).nullish(),
});
const Quota = z.object({
  ordinaryUsageAllowed: z.boolean().nullish(),
  accountId: Id.nullish(),
  rateLimits: NativeLimits.optional(),
  rateLimitsByLimitId: z.object({ codex: NativeLimits.optional() }).nullish(),
});
// App Server notifications may omit ordinaryUsageAllowed and report a null spend state.
// The full account read remains mandatory before sending each turn.
const UpdateLimits = NativeLimits.extend({ spendControlReached: z.boolean().nullable() });
const QuotaUpdate = Quota.extend({
  rateLimits: UpdateLimits.optional(),
  rateLimitsByLimitId: z.object({ codex: UpdateLimits.optional() }).nullish(),
});
type Limits = z.infer<typeof NativeLimits>;

function codexLimits(data: z.infer<typeof Quota>): Limits[] {
  return [data.rateLimits, data.rateLimitsByLimitId?.codex].filter(
    (report) => report !== undefined,
  );
}

function noCredits(report: z.infer<typeof UpdateLimits>) {
  const { credits, spendControlReached } = report;
  // Team returns an explicit null balance when both credit flags are false.
  return (
    !credits.hasCredits &&
    !credits.unlimited &&
    spendControlReached !== true &&
    (credits.balance === null || /^0(?:\.0+)?$/.test(credits.balance))
  );
}
async function listNativeModels(peer: CodexPeer) {
  const data: z.infer<typeof Models>['data'] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const result = Models.parse(
      await peer.request('model/list', {
        includeHidden: false,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      }),
    );
    data.push(...result.data);
    cursor = result.nextCursor ?? undefined;
    if (!cursor) return data;
    if (seen.has(cursor)) throw new Error('Native model catalog repeated a cursor.');
    seen.add(cursor);
  }
  throw new Error('Native model catalog exceeded the pagination bound.');
}
const Thread = z.object({
  thread: z.object({ id: Id }),
  cwd: z.string(),
  model: Id,
  modelProvider: z.literal('openai'),
  reasoningEffort: Id.nullish(),
  serviceTier: z.literal('default'),
  approvalPolicy: z.enum(['never', 'on-request']),
  sandbox: z.discriminatedUnion('type', [
    z.object({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
    z.object({
      type: z.literal('workspaceWrite'),
      networkAccess: z.literal(false),
      writableRoots: z.array(z.string()),
      excludeTmpdirEnvVar: z.literal(true),
      excludeSlashTmp: z.literal(true),
    }),
  ]),
});
const ReceivedTurn = z.object({ turn: z.object({ id: Id }) });
const Finished = z.object({
  threadId: Id,
  turn: z.object({
    id: Id,
    status: z.enum(['completed', 'failed', 'interrupted']),
    error: z
      .object({
        codexErrorInfo: z.unknown(),
      })
      .nullish(),
  }),
});
const Message = z.object({ threadId: Id, turnId: Id, delta: z.string().max(100_000) });
const Item = z.object({
  threadId: Id,
  turnId: Id,
  item: z.object({
    id: Id,
    type: Id,
    tool: Id.optional(),
    changes: z
      .array(z.object({ path: z.string().max(512) }))
      .max(12)
      .optional(),
  }),
});

export async function initializeCodex(peer: CodexPeer) {
  await peer.request('initialize', {
    clientInfo: { name: 'harness-studio', title: 'Harness Studio', version: '0.1.0' },
    capabilities: { experimentalApi: false },
  });
  peer.notify('initialized');
}

export async function observeCodex(
  peer: CodexPeer,
  cliVersion: string,
  scope?: AuthorizationScope,
): Promise<NativeObservation> {
  const connection = unchecked('codex', 'codex-appserver');
  connection.version = cliVersion;
  connection.observedAt = new Date().toISOString();
  const response = Account.parse(await peer.request('account/read', { refreshToken: false }));
  if (!response.account)
    return { connection: { ...connection, state: 'sign_in_required' }, authorization: null };
  if (response.account.type !== 'chatgpt') {
    return {
      connection: {
        ...connection,
        state: 'unsupported',
        auth: response.account.type === 'apiKey' ? 'api_key' : 'unknown',
      },
      authorization: null,
    };
  }

  const [catalog, limits] = await Promise.allSettled([
    listNativeModels(peer),
    peer.request('account/rateLimits/read', {}),
  ]);
  if (catalog.status === 'fulfilled')
    connection.models = catalog.value
      .filter((item) => !item.hidden)
      .map((item) => ({
        id: item.model,
        tier: item.defaultServiceTier ?? null,
        efforts: item.supportedReasoningEfforts.map((entry) => entry.reasoningEffort),
      }));
  let quota: QuotaWindow[] = [];
  let accountId: string | undefined;
  let usageAllowed = false;
  let exhaustedWithoutCredits = false;
  if (limits.status === 'fulfilled') {
    connection.ordinaryUsageAllowed =
      z.object({ ordinaryUsageAllowed: z.boolean().nullish() }).safeParse(limits.value).data
        ?.ordinaryUsageAllowed ?? null;
    quota = (await parseCodexRateLimitsResponse(limits.value)).windows;
    const observed = Quota.safeParse(limits.value);
    if (observed.success) {
      accountId = observed.data.accountId ?? undefined;
      const reports = codexLimits(observed.data);
      const withoutCharges =
        reports.length > 0 &&
        reports.every((item) => item.planType === response.account?.planType && noCredits(item));
      usageAllowed =
        withoutCharges &&
        observed.data.ordinaryUsageAllowed === true &&
        reports.every((item) => item.rateLimitReachedType === null);
      exhaustedWithoutCredits =
        withoutCharges &&
        observed.data.ordinaryUsageAllowed === false &&
        quota.some(
          (window) =>
            window.state === 'observed' &&
            (window.usedPct === 100 || window.remainingFraction === 0),
        ) &&
        reports.every((item) => item.rateLimitReachedType === null);
    }
  }
  const observedConnection = {
    ...connection,
    auth: 'subscription',
    state: 'connected',
    quota,
    plan: response.account.planType ?? null,
    accountObserved: Boolean(response.userId),
    workspaceName: response.account.workspaceName ?? null,
  } satisfies NativeObservation['connection'];
  const plan = PlanIdSchema.safeParse(`codex:${response.account.planType}`).data;
  const identity =
    response.userId && accountId && plan && cliVersion === APPROVED_READ_ONLY.codex.version
      ? {
          nativeAccountId: JSON.stringify([response.userId, accountId]),
          nativeWorkspaceId: null,
          identityKind: 'observed_pair' as const,
          mode: 'subscription' as const,
          plan,
          planRaw: response.account.planType ?? null,
          source: 'account/read + account/rateLimits/read',
          cliVersion,
        }
      : null;
  return {
    connection: observedConnection,
    authorization: identity
      ? {
          identity,
          evidence: composeCoverage(observedConnection, identity, scope, {
            allowed: usageAllowed || exhaustedWithoutCredits,
            source: 'account/rateLimits/read',
            value: usageAllowed
              ? 'ordinary_usage_without_credits'
              : exhaustedWithoutCredits
                ? 'quota_exhausted_without_credits'
                : 'native_veto',
          }),
        }
      : null,
  };
}

type ThreadRequest = Pick<
  TurnRequest,
  | 'target'
  | 'worktree'
  | 'access'
  | 'signal'
  | 'resumeSession'
  | 'bridgeUrl'
  | 'projectToolNames'
  | 'approveTool'
  | 'directChat'
  | 'projectContext'
>;

async function prepareCodexThread(peer: CodexPeer, request: ThreadRequest, ephemeral = false) {
  const { signal, target, worktree } = request;
  if (
    target.provider !== 'codex' ||
    target.speed !== 'standard' ||
    target.serviceTier !== 'standard' ||
    target.effort === null
  ) {
    throw new Error('Only an explicit standard tier and effort can be prepared for Codex');
  }
  const config = {
    ...(request.directChat || request.projectContext ? { 'features.shell_tool': false } : {}),
    'features.multi_agent': false,
    'features.hooks': false,
    'features.apps': false,
    'features.plugins': false,
    'features.memory_tool': false,
    ...(request.bridgeUrl
      ? {
          'mcp_servers.harness_bridge': {
            url: request.bridgeUrl,
            required: true,
            ...(request.directChat && { enabled_tools: request.projectToolNames ?? [] }),
            default_tools_approval_mode: 'approve',
          },
        }
      : {}),
    'sandbox_workspace_write.network_access': false,
    'sandbox_workspace_write.writable_roots': request.access === 'isolated_write' ? [worktree] : [],
    'sandbox_workspace_write.exclude_tmpdir_env_var': true,
    'sandbox_workspace_write.exclude_slash_tmp': true,
    web_search: 'disabled',
    model_reasoning_effort: target.effort,
  };
  const writes = request.access === 'isolated_write';
  const approvalPolicy = writes && request.approveTool ? 'on-request' : 'never';
  const common = {
    cwd: worktree,
    model: target.model,
    modelProvider: 'openai',
    serviceTier: 'default',
    sandbox: writes ? 'workspace-write' : 'read-only',
    approvalPolicy,
    config,
  };
  signal.throwIfAborted();
  if (request.resumeSession) {
    const idleThread = z
      .object({
        thread: z.object({
          id: Id,
          cwd: z.string(),
          status: z.object({ type: z.enum(['notLoaded', 'idle']) }),
        }),
      })
      .parse(
        await peer.request('thread/read', { threadId: request.resumeSession, includeTurns: false }),
      );
    if (
      idleThread.thread.id !== request.resumeSession ||
      !sameFilesystemPath(idleThread.thread.cwd, worktree)
    )
      throw new Error('Codex resume resolved to a different worktree.');
  }
  const thread = Thread.parse(
    request.resumeSession
      ? await peer.request('thread/resume', {
          ...common,
          threadId: request.resumeSession,
          excludeTurns: true,
        })
      : await peer.request('thread/start', { ...common, ephemeral }),
  );
  if (
    !sameFilesystemPath(thread.cwd, worktree) ||
    thread.model !== target.model ||
    (thread.reasoningEffort != null && thread.reasoningEffort !== target.effort) ||
    thread.approvalPolicy !== approvalPolicy ||
    (request.resumeSession && thread.thread.id !== request.resumeSession) ||
    (writes
      ? thread.sandbox.type !== 'workspaceWrite' ||
        thread.sandbox.writableRoots.length !== 1 ||
        !sameFilesystemPath(thread.sandbox.writableRoots[0] ?? '', worktree)
      : thread.sandbox.type !== 'readOnly')
  ) {
    throw new Error('Codex returned a different execution target');
  }

  return thread;
}

async function scopedCodexPeer(peer: CodexPeer, request: TurnRequest): Promise<CodexPeer> {
  if (!request.directChat && !request.projectContext) return peer;
  const config = z
    .object({
      config: z.object({
        mcp_servers: z.record(z.string().regex(/^[a-zA-Z0-9_-]+$/), z.unknown()).nullish(),
      }),
    })
    .parse(await peer.request('config/read', { cwd: request.worktree, includeLayers: false }));
  const disabled = Object.fromEntries(
    Object.keys(config.config.mcp_servers ?? {})
      .filter((name) => name !== 'harness_bridge' || !request.bridgeUrl)
      .map((name) => [`mcp_servers.${name}.enabled`, false]),
  );
  return {
    notify: peer.notify,
    onNotification: peer.onNotification,
    onServerRequest: peer.onServerRequest,
    close: peer.close,
    stop: peer.stop,
    request<R>(method: string, params?: unknown) {
      if (
        (method === 'thread/start' || method === 'thread/resume') &&
        params &&
        typeof params === 'object'
      ) {
        const frame = params as { config?: object };
        return peer.request<R>(method, { ...frame, config: { ...frame.config, ...disabled } });
      }
      return peer.request<R>(method, params);
    },
  };
}

export async function runCodex(peer: CodexPeer, request: TurnRequest): Promise<TurnResult> {
  const { signal, target, worktree } = request;
  const thread = await prepareCodexThread(peer, request);
  const writes = request.access === 'isolated_write';
  const sessionRef = thread.thread.id;
  let turnId: string | undefined;
  let text = '';
  let complete: (value: TurnResult) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const finished = new Promise<TurnResult>((resolve, fail) => {
    complete = resolve;
    reject = fail;
  });
  // Cancellation may happen while waiting for turn/start to return.
  void finished.catch(() => undefined);
  const active = new Set<string>();
  const patches = new Map<string, string[]>();
  const removeRequest = peer.onServerRequest(async (method, raw) => {
    if (method === 'item/commandExecution/requestApproval') return { decision: 'decline' };
    if (method !== 'item/fileChange/requestApproval')
      throw new Error('Codex server request is outside the approved profile.');
    const frame = z
      .object({ threadId: Id, turnId: Id, itemId: Id, grantRoot: z.null().optional() })
      .safeParse(raw);
    if (
      !frame.success ||
      frame.data.threadId !== sessionRef ||
      frame.data.turnId !== turnId ||
      !writes ||
      !request.approveTool ||
      signal.aborted
    )
      return { decision: 'decline' };
    const paths = patches.get(frame.data.itemId);
    if (!paths) return { decision: 'decline' };
    patches.delete(frame.data.itemId);
    return {
      decision: (await request.approveTool('isolated_patch', paths)) ? 'accept' : 'decline',
    };
  });
  const pending: Array<[string, unknown]> = [];
  const usage = new CodexTokenNormalizer({ defaultModel: target.model });
  let contextUsedFraction: number | undefined;
  let quotaStop = false;
  let billingFailure: string | undefined;
  function onMessage(method: string, params: unknown) {
    if (!turnId) {
      if (pending.length < 120) pending.push([method, params]);
      return;
    }
    if (method === 'account/rateLimits/updated') {
      const limits = QuotaUpdate.safeParse(params);
      const reports = limits.success
        ? [limits.data.rateLimits, limits.data.rateLimitsByLimitId?.codex].filter(
            (view) => view !== undefined,
          )
        : [];
      const chargesBlocked = reports.length > 0 && reports.every(noCredits);
      const ordinaryDenied = limits.success && limits.data.ordinaryUsageAllowed === false;
      if (
        !chargesBlocked ||
        ordinaryDenied ||
        reports.some((report) => report.rateLimitReachedType !== null)
      ) {
        quotaStop =
          chargesBlocked &&
          ordinaryDenied &&
          reports.some(
            (report) =>
              (report.primary?.usedPercent ?? 0) >= 100 ||
              (report.secondary?.usedPercent ?? 0) >= 100,
          );
        if (!quotaStop) {
          billingFailure = !reports.length
            ? 'codex_quota_update_unknown'
            : !chargesBlocked
              ? 'codex_credit_or_spend_veto'
              : 'codex_ordinary_usage_veto';
          request.onPolicyViolation?.('billing');
        }
        abort();
      }
    } else if (method === 'model/rerouted') {
      const rerouted = z.object({ threadId: Id, turnId: Id }).safeParse(params);
      if (
        rerouted.success &&
        rerouted.data.threadId === sessionRef &&
        rerouted.data.turnId === turnId
      ) {
        request.onPolicyViolation?.('target');
        abort();
      }
    } else if (method === 'thread/tokenUsage/updated') {
      const scope = z
        .object({
          threadId: Id,
          turnId: Id,
          tokenUsage: z
            .object({
              modelContextWindow: z.number().positive().nullable(),
              last: z.object({
                inputTokens: z.number().nonnegative(),
                outputTokens: z.number().nonnegative(),
              }),
            })
            .optional(),
        })
        .safeParse(params);
      if (scope.success && scope.data.threadId === sessionRef && scope.data.turnId === turnId) {
        const info = scope.data.tokenUsage;
        if (info?.modelContextWindow)
          contextUsedFraction = Math.min(
            1,
            (info.last.inputTokens + info.last.outputTokens) / info.modelContextWindow,
          );
        try {
          if (!request.resumeSession) usage.push({ method, params });
        } catch {
          /* Drift leaves usage unavailable. */
        }
      }
    } else if (method === 'item/agentMessage/delta') {
      const frame = Message.safeParse(params);
      if (!frame.success || frame.data.threadId !== sessionRef || frame.data.turnId !== turnId)
        return;
      text = (text + frame.data.delta).slice(0, 1_000_000);
      request.onEvent({ type: 'message', text: frame.data.delta });
    } else if (method === 'item/started' || method === 'item/completed') {
      const frame = Item.safeParse(params);
      if (!frame.success || frame.data.threadId !== sessionRef || frame.data.turnId !== turnId)
        return;
      const { item } = frame.data;
      if (
        [
          'commandExecution',
          'fileChange',
          'mcpToolCall',
          'dynamicToolCall',
          'collabAgentToolCall',
        ].includes(item.type)
      ) {
        if (method === 'item/started') {
          active.add(item.id);
          if (item.type === 'fileChange' && item.changes)
            patches.set(
              item.id,
              item.changes.map(({ path }) => path),
            );
        } else {
          active.delete(item.id);
          patches.delete(item.id);
        }
        request.onEvent({
          type: method === 'item/started' ? 'tool_started' : 'tool_finished',
          id: item.id,
          tool: item.tool ?? item.type,
        });
      }
    } else if (method === 'turn/completed') {
      const frame = Finished.safeParse(params);
      if (!frame.success || frame.data.threadId !== sessionRef || frame.data.turn.id !== turnId)
        return;
      const { turn } = frame.data;
      const quota =
        quotaStop ||
        (turn.status === 'failed' && turn.error?.codexErrorInfo === 'usageLimitExceeded');
      const delta = usage.getTurnDelta(sessionRef, turnId);
      complete({
        status: quota ? 'waiting_quota' : turn.status === 'completed' ? 'done' : turn.status,
        ...(billingFailure
          ? { failureCode: billingFailure }
          : typeof turn.error?.codexErrorInfo === 'string'
            ? { failureCode: turn.error.codexErrorInfo }
            : {}),
        sessionRef,
        effectsUnknown: active.size > 0,
        text: text || null,
        ...(turn.status === 'completed' && active.size === 0 ? { effectiveTarget: target } : {}),
        ...(delta?.verified ? { usage: [delta] } : {}),
        ...(contextUsedFraction === undefined ? {} : { contextUsedFraction }),
      });
    }
  }
  const remove = peer.onNotification(onMessage);
  let interruptTimer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => {
    if (interruptTimer) return;
    if (!turnId) {
      reject(signal.reason);
      return;
    }
    void peer.request('turn/interrupt', { threadId: sessionRef, turnId }).catch(() => undefined);
    interruptTimer ??= setTimeout(() => {
      complete({
        status: quotaStop ? 'waiting_quota' : 'interrupted',
        ...(billingFailure ? { failureCode: billingFailure } : {}),
        sessionRef,
        text: text || null,
        effectsUnknown: true,
      });
    }, 2500);
  };
  signal.addEventListener('abort', abort);
  try {
    // The trusted controller performs the last revalidation in this same provider process.
    await request.beforeSend();
    request.onSession?.(sessionRef);
    signal.throwIfAborted();
    const turn = {
      threadId: sessionRef,
      cwd: worktree,
      approvalPolicy: thread.approvalPolicy,
      serviceTierForTurn: 'default',
      sandboxPolicy: thread.sandbox,
      model: target.model,
      effort: target.effort,
      input: [{ type: 'text', text: request.prompt, text_elements: [] }],
    };
    const response = await Promise.race([
      peer.request('turn/start', turn),
      finished.then(() => {
        throw new Error('Turn ended before acknowledgement');
      }),
    ]);
    turnId = ReceivedTurn.parse(response).turn.id;
    if (signal.aborted) abort();
    for (const frame of pending) onMessage(...frame);
    return await finished;
  } finally {
    clearTimeout(interruptTimer);
    signal.removeEventListener('abort', abort);
    remove();
    removeRequest();
  }
}

export async function openCodex(cwd: string) {
  const resolved = await resolveProviderCommand('codex');
  const cliVersion = await version(resolved, cwd);
  const child = spawnSafe(resolved.command, ['app-server'], {
    cwd,
    env: resolved.env,
    stdin: 'pipe',
    streamStdout: true,
  });
  if (!child.stdin || !child.stdout) {
    await child.kill();
    throw new Error('Codex streams unavailable');
  }
  const rpc = new JsonlPeer({ input: child.stdout, output: child.stdin, omitJsonrpc: true });
  const activity = watchProviderActivity(child);
  const stop = async () => {
    rpc.close();
    activity.stop();
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    await child.kill();
    await child.result.catch(() => undefined);
  };
  const peer: CodexPeer = guardedPeer(Object.assign(rpc, { stop }), FORBIDDEN_CODEX_METHODS);
  const probe = async (scope?: AuthorizationScope) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        observeCodex(peer, cliVersion, scope),
        new Promise<never>((_, fail) => {
          timer = setTimeout(() => fail(new Error('Codex discovery timed out')), 7000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    await Promise.race([
      initializeCodex(peer),
      new Promise<void>((_, fail) => {
        const timer = setTimeout(() => fail(new Error('Codex initialization timed out')), 5000);
        timer.unref();
      }),
    ]);
    return {
      probe,
      async inspectReadOnly(target: TurnRequest['target']) {
        if (cliVersion !== APPROVED_READ_ONLY.codex.version)
          throw new Error('Codex runtime schema has not been validated');
        const signal = AbortSignal.timeout(7000);
        const thread = await Promise.race([
          prepareCodexThread(peer, { target, worktree: cwd, access: 'read_only', signal }, true),
          new Promise<never>((_, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
          ),
        ]);
        return {
          model: thread.model,
          effort: thread.reasoningEffort ?? null,
          tier: thread.serviceTier,
          sandbox: thread.sandbox.type,
          networkAccess: thread.sandbox.networkAccess,
        };
      },
      run: (request: TurnRequest) => {
        if (cliVersion !== APPROVED_READ_ONLY.codex.version)
          throw new Error('Codex runtime schema has not been validated');
        return Promise.race([
          scopedCodexPeer(peer, request).then((scoped) => runCodex(scoped, request)),
          child.result.then(() => {
            throw new Error(activity.timedOut() ? 'Codex idle timeout' : 'Codex process exited');
          }),
        ]);
      },
      close: stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export const codexAdapter: OperationalAdapter = {
  provider: 'codex',
  runtime: 'codex-appserver',
  composesCoverage: true,
  supportsReadOnlyAdmission: (release, target) =>
    supportsApprovedReadOnly('codex', release, target),
  open: openCodex,
};

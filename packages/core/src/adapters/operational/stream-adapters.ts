import { randomUUID } from 'node:crypto';
import { PlanIdSchema } from '@hs/protocol';
import { z } from 'zod';
import { composeCoverage } from '../../billing/compose-coverage.js';
import { ClaudeTokenNormalizer } from '../../telemetry/normalize/claude.js';
import {
  ANTIGRAVITY_USAGE_ARGS,
  parseAntigravityUsagePayload,
} from '../../telemetry/quota/antigravity.js';
import { parseClaudeUsageOutput } from '../../telemetry/quota/claude.js';
import { executeAcp, probeAcp } from './acp.js';
import {
  AGY_CREDITS_DECLARATION_NEEDED,
  AGY_CREDITS_SOURCE,
  AGY_DECLARATION_TTL,
  AGY_DECLARED_CREDITS_VERSION,
  AGY_GOOGLE_ONE_SOURCE,
  AGY_JSON_CREDITS_VERSION,
  ANTIGRAVITY_CREDITS_ARGS,
  AntigravityUsage,
  antigravityAcpVersion,
  antigravityCreditBalance,
} from './antigravity-observation.js';
import {
  type OperationalAdapter,
  type TurnRequest,
  type TurnResult,
  unchecked,
} from './contracts.js';
import { readCommand, resolveProviderCommand, runStream, version } from './process.js';
import { APPROVED_READ_ONLY, supportsApprovedReadOnly } from './profiles.js';

const AuthStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().nullish(),
  orgName: z.string().nullish(),
  subscriptionType: z.string().nullish(),
  orgId: z.string().min(1).max(256).nullish(),
});
const ClaudeResult = z.object({
  type: z.literal('result'),
  session_id: z.string().max(256),
  is_error: z.boolean(),
  subtype: z.string().max(80).optional(),
  terminal_reason: z.string().max(80).optional(),
  api_error_status: z.number().nullish(),
  usage: z.object({ service_tier: z.string().optional(), speed: z.string().optional() }).optional(),
  result: z.string().optional(),
  model_usage_since_last_result: z.record(z.string(), z.unknown()).optional(),
});
type Resolved = Awaited<ReturnType<typeof resolveProviderCommand>>;

async function readClaudeAuth(resolved: Resolved, cwd: string) {
  const reply = await readCommand(resolved, cwd, ['auth', 'status']);
  const status = AuthStatus.parse(JSON.parse(reply.stdout));
  return {
    status,
    subscription: reply.code === 0 && status.loggedIn && status.authMethod === 'claude.ai',
  };
}

function sameClaudeIdentity(first: z.infer<typeof AuthStatus>, second: z.infer<typeof AuthStatus>) {
  return first.orgId === second.orgId && first.subscriptionType === second.subscriptionType;
}
export function claudeToolArgs(
  request: Pick<
    TurnRequest,
    | 'access'
    | 'bridgeUrl'
    | 'directChat'
    | 'projectContext'
    | 'editableBridge'
    | 'commandAccess'
    | 'projectToolNames'
  >,
): string[] {
  const writes = request.access === 'isolated_write';
  const scoped = request.directChat || request.projectContext;
  if (writes && !request.bridgeUrl)
    throw new Error('Claude write approval transport is unavailable.');
  const bridge = request.bridgeUrl
    ? [
        '--mcp-config',
        JSON.stringify({ mcpServers: { hs: { type: 'http', url: request.bridgeUrl } } }),
      ]
    : ['--mcp-config', '{"mcpServers":{}}'];
  return [
    '--permission-mode',
    writes ||
    (request.directChat && (request.editableBridge || request.commandAccess) && request.bridgeUrl)
      ? 'default'
      : 'plan',
    '--restricted',
    '--strict-mcp-config',
    '--tools',
    scoped ? '' : writes ? 'Read,Grep,Glob,Edit,Write' : 'Read,Grep,Glob',
    ...bridge,
    ...(request.directChat && request.bridgeUrl && request.projectToolNames?.length
      ? ['--allowedTools', ...request.projectToolNames.map((name) => `mcp__hs__${name}`)]
      : request.projectContext && request.bridgeUrl
        ? ['--allowedTools', 'mcp__hs__*']
        : []),
    ...(writes && !scoped
      ? [
          '--settings',
          JSON.stringify({ permissions: { ask: ['Edit', 'Write'] } }),
          '--permission-prompt-tool',
          'mcp__hs__permission_prompt',
        ]
      : []),
  ];
}

// The orchestrator keeps its separately validated plan profile.
const approvedClaudePlanModel = APPROVED_READ_ONLY.claude.model;
export function claudePlanTargetApproved(model: string) {
  return model === approvedClaudePlanModel;
}

// Initialize the SDK transport without sending any user message. Only resolved IDs
// from the current subscription may become targets. Aliases can point elsewhere.
export function claudeCatalog(raw: unknown, orgId: string, cliVersion: string) {
  const parsed = z
    .object({
      claude_code_version: z.literal(cliVersion),
      stored_login_organization_uuid: z.literal(orgId),
      fast_mode_state: z.literal('off'),
      account: z.object({ apiProvider: z.literal('firstParty') }),
      models: z
        .array(
          z.object({
            resolvedModel: z.string().min(1).max(128).optional(),
            supportsEffort: z.boolean().optional(),
            supportedEffortLevels: z.array(z.string().min(1).max(40)).max(24).optional(),
            overflow: z.boolean().optional(),
          }),
        )
        .max(250),
    })
    .safeParse(raw);
  const models = new Map<string, string[]>();
  for (const item of parsed.data?.models ?? []) {
    const id = item.resolvedModel;
    if (!id || !item.supportsEffort || item.overflow || !item.supportedEffortLevels?.length)
      continue;
    const efforts = new Set(item.supportedEffortLevels);
    const previous = models.get(id);
    models.set(id, previous ? previous.filter((level) => efforts.has(level)) : [...efforts]);
  }
  return Array.from(models, ([id, efforts]) => ({ id, efforts, tier: null })).filter(
    (row) => row.efforts.length,
  );
}

async function readClaudeCatalog(
  resolved: Resolved,
  cwd: string,
  orgId: string,
  cliVersion: string,
) {
  const id = randomUUID();
  let catalog: ReturnType<typeof claudeCatalog> = [];
  const code = await runStream(
    resolved,
    cwd,
    [
      '--print',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      ...claudeToolArgs({ access: 'read_only', directChat: true }),
    ],
    `${JSON.stringify({
      type: 'control_request',
      request_id: id,
      request: { subtype: 'initialize', hooks: {} },
    })}\n`,
    AbortSignal.timeout(15_000),
    (raw) => {
      const frame = z
        .object({
          type: z.literal('control_response'),
          response: z.object({
            subtype: z.literal('success'),
            request_id: z.literal(id),
            response: z.unknown(),
          }),
        })
        .safeParse(raw);
      if (!frame.success) return;
      catalog = claudeCatalog(frame.data.response.response, orgId, cliVersion);
      return true;
    },
  );
  return code === 0 ? catalog : [];
}

const ClaudeFrame = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  session_id: z.string().min(1).max(256).optional(),
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  apiKeySource: z.string().optional(),
  message: z
    .object({
      model: z.string().optional(),
      content: z
        .array(
          z.object({
            type: z.string(),
            name: z.string().max(160).optional(),
            text: z.string().optional(),
            id: z.string().optional(),
            tool_use_id: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  event: z
    .object({
      type: z.string(),
      delta: z.object({ type: z.string(), text: z.string().optional() }).optional(),
    })
    .optional(),
  rate_limit_info: z
    .object({
      status: z.string().optional(),
      resetsAt: z.number().int().positive().max(4_102_444_800).optional(),
      overageStatus: z.string().optional(),
      isUsingOverage: z.boolean().optional(),
    })
    .optional(),
});

export function claudeStreamReceiver(
  cliVersion: string,
  request: TurnRequest,
  stopForQuota: () => void,
) {
  const usage = new ClaudeTokenNormalizer({ cliVersion });
  const { signal, target } = request;
  let sessionRef: string | null = null;
  let text = '';
  let streamed = false;
  let initialized = false;
  let sawOverage = false;
  let violation = false;
  let exhausted = false;
  let retryAt: string | undefined;
  let terminal: TurnResult | undefined;
  const tools = new Set<string>();
  const fail = (kind: 'billing' | 'target') => {
    if (!violation) request.onPolicyViolation?.(kind);
    violation = true;
  };
  const add = (chunk: string) => {
    text = (text + chunk).slice(0, 1_000_000);
    if (!violation) request.onEvent({ type: 'message', text: chunk });
  };
  function receive(raw: unknown) {
    const parsed = ClaudeFrame.safeParse(raw);
    if (!parsed.success) return;
    const frame = parsed.data;
    if (sessionRef && frame.session_id && frame.session_id !== sessionRef) {
      fail('target');
      return;
    }
    if (frame.type === 'system' && frame.subtype === 'init') {
      sessionRef = frame.session_id ?? null;
      initialized = sessionRef !== null;
      if (frame.apiKeySource !== 'none') fail('billing');
      if (
        frame.model !== target.model ||
        frame.permissionMode !==
          (request.access === 'isolated_write' ||
          (request.directChat &&
            (request.editableBridge || request.commandAccess) &&
            request.bridgeUrl)
            ? 'default'
            : 'plan') ||
        (request.resumeSession && sessionRef !== request.resumeSession)
      )
        fail('target');
      if (sessionRef && !violation) request.onSession?.(sessionRef);
    }
    if (frame.type === 'rate_limit_event') {
      const rate = frame.rate_limit_info;
      sawOverage = true;
      if (rate?.isUsingOverage !== false || rate?.overageStatus !== 'rejected') fail('billing');
      if (rate?.status === 'rejected' && !violation) {
        exhausted = true;
        if (rate.resetsAt) retryAt = new Date(rate.resetsAt * 1000).toISOString();
        stopForQuota();
      }
    }
    if (
      frame.type === 'stream_event' &&
      frame.event?.delta?.type === 'text_delta' &&
      frame.event.delta.text
    ) {
      streamed = true;
      add(frame.event.delta.text);
    }
    if (frame.type === 'assistant') {
      const assistantModel = frame.message?.model;
      if (assistantModel && assistantModel !== '<synthetic>' && assistantModel !== target.model)
        fail('target');
      for (const item of frame.message?.content ?? []) {
        if (!streamed && item.type === 'text' && item.text) add(item.text);
        if (item.type === 'tool_use' && item.id && !tools.has(item.id)) {
          tools.add(item.id);
          request.onEvent({ type: 'tool_started', id: item.id, tool: item.name });
        }
      }
      streamed = false;
    } else if (frame.type === 'user') {
      for (const item of frame.message?.content ?? [])
        if (item.type === 'tool_result' && item.tool_use_id && tools.delete(item.tool_use_id))
          request.onEvent({ type: 'tool_finished', id: item.tool_use_id });
    }
    const result = ClaudeResult.safeParse(raw);
    if (!result.success) return;
    const body = result.data;
    const cancelled = signal.aborted || body.terminal_reason === 'aborted_streaming';
    const models = Object.keys(body.model_usage_since_last_result ?? {});
    const matched =
      models.length === 1 &&
      models[0] === target.model &&
      body.usage?.service_tier === 'standard' &&
      body.usage?.speed === 'standard';
    if (!cancelled && !body.is_error && (!matched || !initialized)) fail('target');
    if (!cancelled && !body.is_error && !sawOverage && !violation) fail('billing');
    let deltas: ReturnType<ClaudeTokenNormalizer['push']> = [];
    if (matched && !violation) {
      try {
        deltas = usage.push(raw).filter((delta) => delta.verified);
      } catch {}
    }
    terminal = {
      status: violation
        ? 'failed'
        : exhausted
          ? 'waiting_quota'
          : cancelled
            ? 'interrupted'
            : body.is_error
              ? 'failed'
              : 'done',
      sessionRef: body.session_id,
      text: body.result ?? (text || null),
      effectsUnknown: tools.size > 0,
      usage: deltas,
      retryAt,
      failureCode: violation
        ? 'effective_profile_mismatch'
        : body.is_error
          ? (body.terminal_reason ?? body.subtype)
          : undefined,
      ...(!violation && matched && !body.is_error ? { effectiveTarget: target } : {}),
    };
    return true;
  }
  return {
    receive,
    finish: (): TurnResult =>
      terminal ?? {
        status: violation
          ? 'failed'
          : exhausted
            ? 'waiting_quota'
            : signal.aborted
              ? 'interrupted'
              : 'failed',
        sessionRef,
        text: text || null,
        retryAt,
        effectsUnknown: tools.size > 0 || (!signal.aborted && !exhausted),
      },
  };
}

async function runClaude(
  resolved: Resolved,
  cliVersion: string,
  request: TurnRequest,
): Promise<TurnResult> {
  const { signal, worktree, target } = request;
  if (
    target.provider !== 'claude' ||
    target.speed !== 'standard' ||
    target.serviceTier !== 'standard' ||
    !target.effort
  )
    throw new Error('Claude requires an explicit standard target.');
  const cli = [
    '--print',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    ...claudeToolArgs(request),
    '--model',
    target.model,
    '--effort',
    target.effort,
  ];
  if (request.resumeSession) cli.push('--resume', z.uuid().parse(request.resumeSession));
  const frame = { type: 'user', message: { role: 'user', content: request.prompt } };
  const quotaStop = new AbortController();
  const receiver = claudeStreamReceiver(cliVersion, request, () => quotaStop.abort());
  await request.beforeSend();
  await runStream(
    resolved,
    worktree,
    cli,
    `${JSON.stringify(frame)}\n`,
    AbortSignal.any([signal, quotaStop.signal]),
    receiver.receive,
    `${JSON.stringify({
      type: 'control_request',
      request_id: randomUUID(),
      request: { subtype: 'interrupt' },
    })}\n`,
  );
  return receiver.finish();
}

export const claudeAdapter: OperationalAdapter = {
  provider: 'claude',
  runtime: 'claude-streamjson',
  composesCoverage: true,
  supportsReadOnlyAdmission: (release, target) =>
    supportsApprovedReadOnly('claude', release, target),
  async open(cwd) {
    const resolved = await resolveProviderCommand('claude');
    const cliVersion = await version(resolved, cwd);
    return {
      async probe(scope) {
        const { status, subscription } = await readClaudeAuth(resolved, cwd);
        const plan = PlanIdSchema.safeParse(
          `claude:${status.subscriptionType?.toLowerCase()}`,
        ).data;
        const active = subscription && cliVersion === APPROVED_READ_ONLY.claude.version;
        const orgId = status.orgId;
        const [usage, models] =
          active && orgId && plan
            ? await Promise.all([
                readCommand(resolved, cwd, [
                  '-p',
                  '/usage',
                  '--output-format',
                  'json',
                  ...claudeToolArgs({ access: 'read_only' }),
                ]),
                readClaudeCatalog(resolved, cwd, orgId, cliVersion),
              ])
            : [null, []];
        const after = usage ? await readClaudeAuth(resolved, cwd) : null;
        const confirmed = after?.subscription === true && sameClaudeIdentity(status, after.status);
        const report =
          confirmed && usage?.code === 0
            ? z
                .object({
                  is_error: z.literal(false),
                  num_turns: z.literal(0),
                  duration_api_ms: z.literal(0),
                  local_command: z.literal('usage'),
                  result: z.string().startsWith('You are currently using your subscription'),
                })
                .safeParse(JSON.parse(usage.stdout)).data
            : undefined;
        const quota = report ? (await parseClaudeUsageOutput(report, { plan })).windows : [];
        const connection = {
          ...unchecked('claude', 'claude-streamjson'),
          version: cliVersion,
          observedAt: new Date().toISOString(),
          state: status.loggedIn ? ('connected' as const) : ('sign_in_required' as const),
          auth: active
            ? ('subscription' as const)
            : status.authMethod === 'api_key'
              ? ('api_key' as const)
              : ('unknown' as const),
          workspaceName: status.orgName ?? null,
          plan: status.subscriptionType ?? null,
          accountObserved: false,
          stableWorkspaceObserved: confirmed && !!orgId,
          quota,
          ordinaryUsageAllowed: report ? true : null,
          models: confirmed && report ? models : [],
        };
        const identity =
          active && confirmed && orgId && plan
            ? {
                nativeAccountId: orgId,
                nativeWorkspaceId: orgId,
                accountKind: 'workspace' as const,
                mode: 'subscription' as const,
                plan,
                planRaw: status.subscriptionType ?? null,
                source: 'claude auth status:orgId',
                cliVersion,
              }
            : null;
        return {
          connection,
          authorization: identity
            ? {
                identity,
                evidence: composeCoverage(connection, identity, scope, {
                  allowed: !!report,
                  source: 'claude /usage',
                  value: report ? 'subscription_zero_turns' : 'unavailable',
                }),
              }
            : null,
        };
      },
      run: (request) => runClaude(resolved, cliVersion, request),
      async close() {},
    };
  },
};

export const antigravityAdapter: OperationalAdapter = {
  provider: 'antigravity',
  runtime: 'agy-acp',
  composesCoverage: true,
  // A2/A3 and the Google One declaration were accepted by the product owner on 2026-12-11.
  supportsReadOnlyAdmission: (release, target) =>
    supportsApprovedReadOnly('antigravity', release, target),
  async open(cwd) {
    const resolved = await resolveProviderCommand('agy');
    const cliVersion = await version(resolved, cwd);
    return {
      async probe(scope, preparedProfile) {
        if (!antigravityAcpVersion(cliVersion))
          return {
            connection: {
              ...unchecked('antigravity', 'agy-acp'),
              version: cliVersion,
              state: 'unsupported' as const,
            },
            authorization: null,
          };
        const auth = await readCommand(resolved, cwd, ['login', '--status']);
        if (auth.code !== 0) {
          return {
            connection: {
              ...unchecked('antigravity', 'agy-acp'),
              version: cliVersion,
              state: auth.code === 1 ? ('sign_in_required' as const) : ('unavailable' as const),
              observedAt: new Date().toISOString(),
            },
            authorization: null,
          };
        }
        const [usage, credits, profile] = await Promise.all([
          readCommand(resolved, cwd, [...ANTIGRAVITY_USAGE_ARGS]),
          cliVersion === AGY_JSON_CREDITS_VERSION
            ? readCommand(resolved, cwd, [...ANTIGRAVITY_CREDITS_ARGS]).catch(() => null)
            : null,
          preparedProfile ?? probeAcp(resolved, cwd, cliVersion).catch(() => null),
        ]);
        const plan = profile?.tier === 'g1-pro-tier' ? 'antigravity:pro' : 'unknown';
        const payload: unknown = JSON.parse(usage.stdout);
        const usageReport = AntigravityUsage.safeParse(payload);
        const quota =
          usage.code === 0 && usageReport.success
            ? (await parseAntigravityUsagePayload(payload, { plan })).windows
            : [];
        const credit =
          credits?.code === 0 ? antigravityCreditBalance(JSON.parse(credits.stdout)) : undefined;
        const declarationSupported =
          cliVersion === AGY_DECLARED_CREDITS_VERSION &&
          credit === undefined &&
          scope?.action !== 'isolated_write_session';
        const declaredAt = scope?.antigravityCreditConfirmedAt;
        const age = typeof declaredAt === 'number' ? Date.now() - declaredAt : Infinity;
        const declaredZero =
          declarationSupported && Number.isFinite(age) && age >= 0 && age < AGY_DECLARATION_TTL;
        const noCredits = credit === 0 || declaredZero;
        const goodQuota = quota.some(
          (window) => window.bucket === 'gemini' && window.state === 'observed',
        );
        const connection = {
          ...unchecked('antigravity', 'agy-acp'),
          version: cliVersion,
          observedAt: new Date().toISOString(),
          state: goodQuota ? ('connected' as const) : ('unavailable' as const),
          auth: goodQuota && plan !== 'unknown' ? ('subscription' as const) : ('unknown' as const),
          quota,
          plan: profile?.tier ?? null,
          models: profile?.models ?? [],
          ordinaryUsageAllowed: noCredits && goodQuota ? true : null,
        };
        const identity =
          goodQuota && plan !== 'unknown'
            ? {
                nativeAccountId: `current-local-subscription:${plan}`,
                nativeWorkspaceId: null,
                accountKind: 'personal' as const,
                identityKind: 'declared' as const,
                mode: 'subscription' as const,
                plan: 'antigravity:pro' as const,
                planRaw: profile?.tier ?? null,
                source: 'agy ACP session/new',
                cliVersion,
              }
            : null;
        return {
          connection,
          revokeBillingAttestation: credit !== undefined && credit > 0,
          authorization: identity
            ? {
                identity,
                evidence: composeCoverage(connection, identity, scope, {
                  allowed: noCredits,
                  source: declaredZero ? AGY_GOOGLE_ONE_SOURCE : AGY_CREDITS_SOURCE,
                  value: declaredZero
                    ? 'zero_declared'
                    : declarationSupported
                      ? AGY_CREDITS_DECLARATION_NEEDED
                      : credit === undefined
                        ? 'unavailable'
                        : String(credit),
                }),
              }
            : null,
        };
      },
      run: (request) => executeAcp(resolved, cliVersion, request),
      async close() {},
    };
  },
};

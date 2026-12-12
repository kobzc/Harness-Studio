import { resolve } from 'node:path';
import { z } from 'zod';
import { sameFilesystemPath } from '../../git/git.js';
import { JsonlPeer, type JsonlPeerLike, JsonRpcRemoteError } from '../../proc/jsonl-peer.js';
import { spawnSafe } from '../../proc/run.js';
import { AntigravityTokenNormalizer } from '../../telemetry/normalize/antigravity.js';
import { antigravityAcpVersion } from './antigravity-observation.js';
import type { TurnRequest, TurnResult } from './contracts.js';
import { type resolveProviderCommand, watchProviderActivity } from './process.js';

const id = z.string().min(1).max(256);
const initSchema = z.object({
  protocolVersion: z.literal(1),
  agentInfo: z.object({ version: id }).optional(),
  agentCapabilities: z
    .object({
      loadSession: z.boolean().optional(),
      mcpCapabilities: z.object({ http: z.boolean().optional() }).optional(),
      sessionCapabilities: z.object({ resume: z.object({}).optional() }).optional(),
    })
    .optional(),
});
const configSchema = z.object({
  configOptions: z
    .array(
      z.object({
        id,
        category: z.string().optional(),
        currentValue: id,
        options: z.array(z.object({ value: id })).optional(),
      }),
    )
    .max(100),
});
const sessionSchema = configSchema.extend({
  sessionId: id.optional(),
  _meta: z.object({ antigravity: z.object({ tier: z.object({ id }) }).optional() }).optional(),
});
export function readAcpProfile(raw: unknown) {
  const session = sessionSchema.parse(raw);
  const option = (category: string) =>
    session.configOptions.find((item) => (item.category ?? item.id) === category);
  const efforts = option('thought_level')?.options?.map(({ value }) => value) ?? [];
  const models =
    option('model')?.options?.map(({ value }) => ({ id: value, efforts, tier: null })) ?? [];
  return { tier: session._meta?.antigravity?.tier?.id, models };
}
const bridgeInput = z.object({
  ServerName: z.literal('hs'),
  ToolName: id,
  Arguments: z.record(z.string(), z.unknown()),
});
const toolIdentity = {
  name: id.optional(),
  rawInput: z.unknown().optional(),
  args: z.unknown().optional(),
};

// Antigravity reports MCP reads as "execute". Trust only the structured MCP
// identity on this call, never a display title, shell command or persistent allow.
function bridgeName(call: { kind?: string; name?: string; rawInput?: unknown; args?: unknown }) {
  if ((call.kind && call.kind !== 'execute') || (call.name && call.name !== 'call_mcp_tool'))
    return;
  const input = bridgeInput.safeParse(call.rawInput ?? call.args);
  if (!input.success) return;
  if (
    call.args !== undefined &&
    bridgeInput.safeParse(call.args).data?.ToolName !== input.data.ToolName
  )
    return;
  return input.data.ToolName;
}

const updateSchema = z.object({
  sessionId: id,
  update: z.object({
    sessionUpdate: id,
    // ACP uses a ContentBlock for message chunks and an array for tool updates.
    content: z
      .union([
        z.object({ type: id, text: z.string().max(1_000_000).optional() }),
        z.array(z.unknown()),
      ])
      .nullish(),
    toolCallId: id.optional(),
    ...toolIdentity,
    status: id.optional(),
    kind: id.optional(),
    configOptions: configSchema.shape.configOptions.optional(),
    used: z.number().nonnegative().optional(),
    size: z.number().positive().optional(),
  }),
});
const terminalSchema = z.object({ stopReason: id });
const permission = z.object({
  sessionId: id,
  toolCall: z.object({
    toolCallId: id,
    kind: z.enum(['read', 'edit', 'delete']),
    locations: z
      .array(z.object({ path: z.string().min(1).max(512) }))
      .min(1)
      .max(12),
    content: z
      .array(
        z.object({
          type: z.string(),
          path: z.string().max(512).optional(),
          oldText: z.string().max(24_000).nullish(),
          newText: z.string().max(24_000).nullish(),
        }),
      )
      .max(12)
      .optional(),
  }),
  options: z.array(z.object({ kind: id, optionId: id })).max(12),
});

async function initializeAcp(
  peer: JsonlPeerLike,
  cliVersion: string,
  files?: TurnRequest['acpFiles'],
  terminals?: TurnRequest['acpTerminals'],
) {
  const expected = antigravityAcpVersion(cliVersion);
  if (!expected) throw new Error('Antigravity CLI version has not been validated.');
  const result = initSchema.parse(
    await peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        ...(files ? { fs: files.capabilities } : {}),
        ...(terminals ? { terminal: true } : {}),
      },
      clientInfo: { name: 'harness-studio', version: '0.1.0' },
    }),
  );
  if (result.agentInfo?.version !== expected)
    throw new Error('ACP version has not been validated.');
  return result;
}

async function configureAcp(
  peer: JsonlPeerLike,
  sessionId: string,
  config: z.infer<typeof configSchema>,
  target: TurnRequest['target'],
  mode: 'plan' | 'default',
) {
  let options = config.configOptions;
  const expected = [
    ['mode', mode],
    ['model', target.model],
    ['thought_level', target.effort],
  ] as const;
  const find = (category: string) =>
    options.find((item) => (item.category ?? item.id) === category);
  for (const [category, value] of expected) {
    const option = find(category);
    if (!value || !option) throw new Error('ACP has no explicit option for the requested profile.');
    if (option.currentValue !== value)
      options = configSchema.parse(
        await peer.request('session/set_config_option', {
          sessionId,
          configId: option.id,
          value,
        }),
      ).configOptions;
  }
  if (expected.some(([category, value]) => find(category)?.currentValue !== value))
    throw new Error('ACP effective profile differs from the verified target.');
  return options;
}

export async function runAcp(
  peer: JsonlPeerLike,
  request: TurnRequest,
  cliVersion = '1.5.23',
): Promise<TurnResult> {
  const { target, signal } = request;
  if (
    target.provider !== 'antigravity' ||
    target.serviceTier !== 'standard' ||
    target.speed !== 'standard' ||
    !target.effort
  )
    throw new Error('ACP requires an explicit, standard target.');
  signal.throwIfAborted();
  const writes = request.access === 'isolated_write';
  const mode =
    writes ||
    (request.directChat && (request.editableBridge || request.commandAccess) && request.bridgeUrl)
      ? 'default'
      : 'plan';
  if (writes && !request.approveTool) throw new Error('ACP write approval is unavailable.');
  const seen = new Set<string>();
  const bridgeCalls = new Map<string, string>();
  const approvedEdits = new Set<string>();
  const observedEdits = new Set<string>();
  let unexpectedWrite = false;
  const matchesPath = (one: string, two: string) =>
    sameFilesystemPath(resolve(request.worktree, one), resolve(request.worktree, two));
  let sessionId: string | undefined;
  let prompted = false;
  const removePermission = peer.onServerRequest(async (method, raw) => {
    if (method.startsWith('terminal/')) {
      if (!prompted || !sessionId || !request.acpTerminals || signal.aborted)
        throw new Error('ACP terminal not granted');
      return request.acpTerminals.handle(sessionId, method, raw);
    }
    if (method === 'fs/read_text_file' || method === 'fs/write_text_file') {
      if (!prompted || !sessionId || !request.acpFiles || signal.aborted)
        throw new Error('ACP file access unavailable');
      return request.acpFiles.handle(sessionId, method, raw);
    }
    if (method !== 'session/request_permission')
      throw new Error('ACP server request is outside the client capability set.');
    const cancelled = { outcome: { outcome: 'cancelled' } };
    const envelope = z
      .object({
        sessionId: id,
        toolCall: z.object({ toolCallId: id, kind: id.optional(), ...toolIdentity }),
        options: z.array(z.object({ kind: id, optionId: id })).max(12),
      })
      .safeParse(raw);
    if (
      !prompted ||
      !sessionId ||
      !envelope.success ||
      envelope.data.sessionId !== sessionId ||
      signal.aborted
    )
      return cancelled;
    // Cancelling the permission request can end the entire ACP turn. Decline just this
    // operation when offered, so the agent can continue with the scoped project tools.
    const reject = envelope.data.options.filter((item) => item.kind === 'reject_once');
    const refused =
      reject.length === 1 && reject[0]
        ? { outcome: { outcome: 'selected', optionId: reject[0].optionId } }
        : cancelled;
    if (request.directChat && !writes) {
      const call = envelope.data.toolCall;
      const announced = bridgeCalls.get(call.toolCallId);
      const hasInput = call.rawInput !== undefined || call.args !== undefined;
      const name = hasInput ? bridgeName(call) : announced;
      const allow = envelope.data.options.filter((option) => option.kind === 'allow_once');
      if (
        request.bridgeUrl &&
        name &&
        request.projectToolNames?.includes(name) &&
        (!announced || name === announced) &&
        (announced || call.name === 'call_mcp_tool') &&
        (!call.kind || call.kind === 'execute') &&
        (!call.name || call.name === 'call_mcp_tool') &&
        !seen.has(call.toolCallId) &&
        seen.size < 128 &&
        allow.length === 1 &&
        allow[0] &&
        new Set(envelope.data.options.map((option) => option.optionId)).size ===
          envelope.data.options.length
      ) {
        seen.add(call.toolCallId);
        return { outcome: { outcome: 'selected', optionId: allow[0].optionId } };
      }
      request.onEvent({
        type: 'tool_finished',
        id: envelope.data.toolCall.toolCallId,
        tool: `ACP · ${envelope.data.toolCall.kind ?? 'tool'} · denied`,
      });
      return refused;
    }
    const parsed = permission.safeParse(raw);
    if (
      !parsed.success ||
      !sessionId ||
      parsed.data.sessionId !== sessionId ||
      !writes ||
      !request.approveTool ||
      signal.aborted
    )
      return refused;
    const tool = parsed.data.toolCall;
    const mutation = tool.kind !== 'read';
    const paths = tool.locations.map(({ path }) => path);
    if (seen.size >= 128 || seen.has(tool.toolCallId)) return refused;
    const diffs = tool.content?.filter((entry) => entry.type === 'diff') ?? [];
    if (
      mutation &&
      (diffs.length === 0 ||
        diffs.some(
          (entry) =>
            !entry.path ||
            !paths.some((path) => !!entry.path && matchesPath(path, entry.path)) ||
            (tool.kind === 'delete'
              ? entry.newText !== null || entry.oldText == null
              : entry.newText == null),
        ) ||
        paths.some((path) => !diffs.some((entry) => !!entry.path && matchesPath(path, entry.path))))
    )
      return refused;
    const choices = parsed.data.options.filter((option) => option.kind === 'allow_once');
    const [choice] = choices;
    if (choices.length !== 1 || !choice) return refused;
    seen.add(tool.toolCallId);
    const detail = diffs
      .map(({ path, oldText, newText }) => `${path}\n- ${oldText ?? ''}\n+ ${newText ?? ''}`)
      .join('\n')
      .slice(0, 8000);
    if (
      !(await request.approveTool(
        mutation ? 'isolated_patch' : 'read_file',
        paths,
        detail || undefined,
      )) ||
      signal.aborted
    )
      return refused;
    if (mutation) approvedEdits.add(tool.toolCallId);
    return { outcome: { outcome: 'selected', optionId: choice.optionId } };
  });
  let resultText = '';
  let contextUsedFraction: number | undefined;
  const pending = new Set<string>();
  const removeEvents = peer.onNotification((method, raw) => {
    if (method !== 'session/update' || !prompted) return;
    const parsed = updateSchema.safeParse(raw);
    if (!parsed.success || parsed.data.sessionId !== sessionId) return;
    const update = parsed.data.update;
    if (
      update.sessionUpdate === 'agent_message_chunk' &&
      !Array.isArray(update.content) &&
      update.content?.type === 'text' &&
      update.content.text
    ) {
      resultText = (resultText + update.content.text).slice(0, 1_000_000);
      request.onEvent({ type: 'message', text: update.content.text });
    }
    if (update.sessionUpdate === 'usage_update' && update.used !== undefined && update.size)
      contextUsedFraction = Math.min(1, update.used / update.size);
    if (
      prompted &&
      update.sessionUpdate === 'config_option_update' &&
      update.configOptions?.some((item) => {
        const expected: Record<string, string | null> = {
          model: target.model,
          thought_level: target.effort,
          mode,
        };
        const category = item.category ?? item.id;
        return category in expected && expected[category] !== item.currentValue;
      })
    )
      request.onPolicyViolation?.('target');
    if (!update.toolCallId) return;
    if (update.sessionUpdate === 'tool_call' && request.directChat) {
      const name = bridgeName(update);
      bridgeCalls.delete(update.toolCallId);
      if (name && update.name === 'call_mcp_tool' && bridgeCalls.size < 128)
        bridgeCalls.set(update.toolCallId, name);
    }
    if (update.kind && ['edit', 'delete', 'move'].includes(update.kind)) {
      if (observedEdits.size >= 256) unexpectedWrite = true;
      else observedEdits.add(update.toolCallId);
    }
    if (update.status && ['completed', 'failed', 'cancelled'].includes(update.status)) {
      if (
        update.status === 'completed' &&
        observedEdits.has(update.toolCallId) &&
        !approvedEdits.has(update.toolCallId)
      )
        unexpectedWrite = true;
      observedEdits.delete(update.toolCallId);
      bridgeCalls.delete(update.toolCallId);
      pending.delete(update.toolCallId);
      request.onEvent({ type: 'tool_finished', id: update.toolCallId, tool: update.kind });
    } else if (!pending.has(update.toolCallId)) {
      pending.add(update.toolCallId);
      request.onEvent({ type: 'tool_started', id: update.toolCallId, tool: update.kind });
    }
  });
  const interrupt = () => {
    if (sessionId) peer.notify('session/cancel', { sessionId });
  };
  signal.addEventListener('abort', interrupt);
  try {
    const init = await initializeAcp(peer, cliVersion, request.acpFiles, request.acpTerminals);
    const resume = request.resumeSession;
    const canResume = !!init.agentCapabilities?.sessionCapabilities?.resume;
    if (resume && !canResume && !init.agentCapabilities?.loadSession)
      throw new Error('ACP resume is unavailable.');
    if (request.bridgeUrl && init.agentCapabilities?.mcpCapabilities?.http !== true)
      throw new Error('Antigravity ACP does not advertise HTTP MCP for the project tools.');
    const mcpServers = request.bridgeUrl
      ? [{ type: 'http', name: 'hs', url: request.bridgeUrl, headers: [] }]
      : [];
    const values = { cwd: request.worktree, mcpServers };
    const session = sessionSchema.parse(
      resume
        ? await peer.request(canResume ? 'session/resume' : 'session/load', {
            ...values,
            sessionId: resume,
          })
        : await peer.request('session/new', values),
    );
    sessionId = session.sessionId ?? resume;
    if (!sessionId || (resume && resume !== sessionId)) throw new Error('Unexpected ACP session.');
    const configOptions = await configureAcp(peer, sessionId, session, target, mode);
    await request.waitForBridge?.();
    await request.beforeSend(readAcpProfile({ ...session, configOptions }));
    request.onSession?.(sessionId);
    signal.throwIfAborted();
    prompted = true;
    const raw = await peer
      .request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: request.prompt }],
      })
      .catch((error: unknown) => {
        const status =
          error instanceof JsonRpcRemoteError
            ? z
                .object({
                  status: z.enum(['RESOURCE_EXHAUSTED', 'QUOTA_EXHAUSTED']),
                  retryAt: z.iso.datetime({ offset: true }).optional(),
                })
                .safeParse(error.data)
            : null;
        if (!status?.success) throw error;
        return { stopReason: 'quota_exhausted', retryAt: status.data.retryAt };
      });
    const result = terminalSchema.parse(raw);
    const normalizer = new AntigravityTokenNormalizer({ cliVersion, defaultModel: target.model });
    try {
      normalizer.push({ event: 'acp/prompt_result', sessionId, result: raw });
    } catch {
      /* Unverified usage. */
    }
    const endedWithoutAnswer =
      result.stopReason === 'end_turn' && request.directChat && !resultText.trim();
    return {
      sessionRef: sessionId,
      failureCode: endedWithoutAnswer ? 'provider_no_response' : result.stopReason,
      text: resultText || null,
      status:
        result.stopReason === 'quota_exhausted' || result.stopReason === 'rate_limit_exceeded'
          ? 'waiting_quota'
          : result.stopReason === 'end_turn' && !endedWithoutAnswer
            ? 'done'
            : result.stopReason === 'cancelled'
              ? 'interrupted'
              : 'failed',
      effectsUnknown: pending.size !== 0 || unexpectedWrite,
      contextUsedFraction,
      retryAt: z.object({ retryAt: z.iso.datetime({ offset: true }).optional() }).safeParse(raw)
        .data?.retryAt,
      ...(result.stopReason === 'end_turn' && !endedWithoutAnswer
        ? { effectiveTarget: target }
        : {}),
      usage: normalizer.getDeltas().filter((delta) => delta.verified),
    };
  } finally {
    signal.removeEventListener('abort', interrupt);
    removeEvents();
    removePermission();
  }
}

export async function probeAcp(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cwd: string,
  cliVersion: string,
  target?: TurnRequest['target'],
) {
  const child = spawnSafe(resolved.command, ['acp', '--stdio', '--sandbox'], {
    cwd,
    env: resolved.env,
    stdin: 'pipe',
    timeoutMs: 20_000,
    streamStdout: true,
  });
  const { stdin, stdout } = child;
  if (!stdin || !stdout) {
    await child.kill();
    throw new Error('ACP transport streams are unavailable.');
  }
  const peer = new JsonlPeer({ input: stdout, output: stdin });
  try {
    const response = await initializeAcp(peer, cliVersion);
    const session = sessionSchema.parse(await peer.request('session/new', { cwd, mcpServers: [] }));
    if (target) {
      if (!session.sessionId) throw new Error('ACP readiness session missing.');
      session.configOptions = await configureAcp(peer, session.sessionId, session, target, 'plan');
    }
    return { ...readAcpProfile(session), serverVersion: response.agentInfo?.version };
  } finally {
    peer.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

export async function executeAcp(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cliVersion: string,
  request: TurnRequest,
) {
  request.signal.throwIfAborted();
  const args = ['acp', '--stdio', '--sandbox'];
  if (request.directChat || request.projectContext)
    args.push('--include-default-customizations=false');
  if (request.bridgeUrl) args.push('--process-per-session');
  const child = spawnSafe(resolved.command, args, {
    cwd: request.worktree,
    env: resolved.env,
    stdin: 'pipe',
    streamStdout: true,
  });
  const { stdin, stdout } = child;
  if (!stdin || !stdout) {
    await child.kill();
    throw new Error('ACP transport streams are unavailable.');
  }
  const peer = new JsonlPeer({ input: stdout, output: stdin });
  const activity = watchProviderActivity(child);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interrupt = () => {
    timer = setTimeout(() => {
      peer.close();
      void child.kill().catch(() => undefined);
    }, 2500);
  };
  request.signal.addEventListener('abort', interrupt, { once: true });
  try {
    return await Promise.race([
      runAcp(peer, request, cliVersion),
      child.result.then(() => {
        throw new Error(activity.timedOut() ? 'ACP idle timeout' : 'ACP process exited');
      }),
    ]);
  } finally {
    clearTimeout(timer);
    activity.stop();
    request.signal.removeEventListener('abort', interrupt);
    peer.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

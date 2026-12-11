import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { sameFilesystemPath } from '../../git/git.js';
import { JsonlPeer, type JsonlPeerLike } from '../../proc/jsonl-peer.js';
import { spawnSafe } from '../../proc/run.js';
import { AntigravityTokenNormalizer } from '../../telemetry/normalize/antigravity.js';
import type { TurnRequest, TurnResult } from './contracts.js';
import type { resolveProviderCommand } from './process.js';

const id = z.string().min(1).max(256);
const initSchema = z.object({
  protocolVersion: z.literal(1),
  agentCapabilities: z.object({ loadSession: z.boolean().optional() }).optional(),
});
const configSchema = z.object({
  configOptions: z
    .array(z.object({ id, category: z.string().optional(), currentValue: id }))
    .max(100),
});
const sessionSchema = configSchema.extend({ sessionId: id.optional() });
const updateSchema = z.object({
  sessionId: id,
  update: z.object({
    sessionUpdate: id,
    content: z.object({ type: id, text: z.string().max(100_000).optional() }).optional(),
    toolCallId: id.optional(),
    status: id.optional(),
    kind: id.optional(),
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
  if (writes && !request.approveTool) throw new Error('ACP write approval is unavailable.');
  const seen = new Set<string>();
  const approvedEdits = new Set<string>();
  const observedEdits = new Set<string>();
  let unexpectedWrite = false;
  const matchesPath = (one: string, two: string) =>
    sameFilesystemPath(resolve(request.worktree, one), resolve(request.worktree, two));
  let sessionId: string | undefined;
  const removePermission = peer.onServerRequest(async (method, raw) => {
    if (method !== 'session/request_permission')
      throw new Error('ACP server request is outside the client capability set.');
    const refused = { outcome: { outcome: 'cancelled' } };
    const parsed = permission.safeParse(raw);
    if (
      !parsed.success ||
      !sessionId ||
      parsed.data.sessionId !== sessionId ||
      !request.approveTool ||
      signal.aborted
    )
      return refused;
    const tool = parsed.data.toolCall;
    const mutation = tool.kind !== 'read';
    const paths = tool.locations.map(({ path }) => path);
    if (seen.size >= 128 || seen.has(tool.toolCallId) || (mutation && !writes)) return refused;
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
  const pending = new Set<string>();
  const removeEvents = peer.onNotification((method, raw) => {
    if (method !== 'session/update') return;
    const parsed = updateSchema.safeParse(raw);
    if (!parsed.success || parsed.data.sessionId !== sessionId) return;
    const update = parsed.data.update;
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.text) {
      resultText = (resultText + update.content.text).slice(-6000);
      request.onEvent({ type: 'message', text: update.content.text.slice(0, 500) });
    }
    if (!update.toolCallId) return;
    if (update.kind && ['edit', 'delete', 'move'].includes(update.kind)) {
      if (observedEdits.size >= 256) unexpectedWrite = true;
      else observedEdits.add(update.toolCallId);
    }
    if (update.status && ['completed', 'failed'].includes(update.status)) {
      if (
        update.status === 'completed' &&
        observedEdits.has(update.toolCallId) &&
        !approvedEdits.has(update.toolCallId)
      )
        unexpectedWrite = true;
      observedEdits.delete(update.toolCallId);
      pending.delete(update.toolCallId);
      request.onEvent({ type: 'tool_finished', id: update.toolCallId });
    } else {
      pending.add(update.toolCallId);
      request.onEvent({ type: 'tool_started', id: update.toolCallId });
    }
  });
  const interrupt = () => {
    if (sessionId) peer.notify('session/cancel', { sessionId });
  };
  signal.addEventListener('abort', interrupt);
  try {
    const init = initSchema.parse(
      await peer.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'harness-studio', version: '0.1.0' },
      }),
    );
    const resume = request.resumeSession;
    if (resume && !init.agentCapabilities?.loadSession)
      throw new Error('ACP resume is unavailable.');
    const mode = writes ? 'default' : 'plan';
    const mcpServers = request.bridgeUrl
      ? [
          {
            name: 'hs',
            command: process.execPath,
            args: [
              join(dirname(resolve(process.argv[1] ?? '')), 'mcp-stdio.mjs'),
              request.bridgeUrl,
            ],
            env: [],
          },
        ]
      : [];
    const values = { cwd: request.worktree, mcpServers };
    const session = sessionSchema.parse(
      resume
        ? await peer.request('session/load', { ...values, sessionId: resume })
        : await peer.request('session/new', values),
    );
    sessionId = session.sessionId ?? resume;
    if (!sessionId || (resume && resume !== sessionId)) throw new Error('Unexpected ACP session.');
    let options = session.configOptions;
    for (const [category, value] of [
      ['mode', mode],
      ['model', target.model],
      ['thought_level', target.effort],
    ] as const) {
      const option = options.find((item) => (item.category ?? item.id) === category);
      if (!option) throw new Error('ACP has no explicit option for the requested profile.');
      if (option.currentValue !== value) {
        options = configSchema.parse(
          await peer.request('session/set_config_option', {
            sessionId,
            configId: option.id,
            value,
          }),
        ).configOptions;
      }
    }
    const current = (category: string) =>
      options.find((item) => (item.category ?? item.id) === category)?.currentValue;
    if (
      current('mode') !== mode ||
      current('model') !== target.model ||
      current('thought_level') !== target.effort
    )
      throw new Error('ACP effective profile differs from the verified target.');
    await request.beforeSend();
    signal.throwIfAborted();
    const raw = await peer.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: request.prompt }],
    });
    const result = terminalSchema.parse(raw);
    const normalizer = new AntigravityTokenNormalizer({ cliVersion, defaultModel: target.model });
    try {
      normalizer.push({ event: 'acp/prompt_result', sessionId, result: raw });
    } catch {
      /* Unverified usage. */
    }
    return {
      sessionRef: sessionId,
      failureCode: result.stopReason,
      text: resultText || null,
      status:
        result.stopReason === 'end_turn'
          ? 'done'
          : result.stopReason === 'cancelled'
            ? 'interrupted'
            : 'failed',
      effectsUnknown: pending.size !== 0 || unexpectedWrite,
      ...(result.stopReason === 'end_turn' ? { effectiveTarget: target } : {}),
      usage: normalizer.getDeltas().filter((delta) => delta.verified),
    };
  } finally {
    signal.removeEventListener('abort', interrupt);
    removeEvents();
    removePermission();
  }
}

export async function executeAcp(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cliVersion: string,
  request: TurnRequest,
) {
  request.signal.throwIfAborted();
  const child = spawnSafe(resolved.command, ['acp', '--stdio', '--sandbox'], {
    cwd: request.worktree,
    env: resolved.env,
    stdin: 'pipe',
    timeoutMs: 180_000,
    maxStdoutBytes: 4 * 1024 * 1024,
  });
  const { stdin, stdout } = child;
  if (!stdin || !stdout) {
    await child.kill();
    throw new Error('ACP transport streams are unavailable.');
  }
  const peer = new JsonlPeer({ input: stdout, output: stdin });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interrupt = () => {
    timer = setTimeout(() => {
      peer.close();
      void child.kill().catch(() => undefined);
    }, 2500);
  };
  request.signal.addEventListener('abort', interrupt, { once: true });
  try {
    return await runAcp(peer, request, cliVersion);
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', interrupt);
    peer.close();
    await child.kill();
  }
}

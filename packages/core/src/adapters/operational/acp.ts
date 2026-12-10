import { z } from 'zod';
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
  }),
});
const terminalSchema = z.object({ stopReason: id });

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
  let sessionId: string | undefined;
  const removePermission = peer.onServerRequest(async (method, raw) => {
    if (method !== 'session/request_permission')
      throw new Error('ACP server request is outside the client capability set.');
    const refused = { outcome: { outcome: 'cancelled' } };
    const parsed = z
      .object({
        sessionId: id,
        toolCall: z.object({
          kind: z.literal('read'),
          locations: z
            .array(z.object({ path: id }))
            .min(1)
            .max(12),
        }),
        options: z.array(z.object({ kind: id, optionId: id })).max(12),
      })
      .safeParse(raw);
    if (
      !parsed.success ||
      !sessionId ||
      parsed.data.sessionId !== sessionId ||
      !request.approveTool
    )
      return refused;
    const choices = parsed.data.options.filter((option) => option.kind === 'allow_once');
    const [choice] = choices;
    if (
      choices.length !== 1 ||
      !choice ||
      !(await request.approveTool(
        'read_file',
        parsed.data.toolCall.locations.map(({ path }) => path),
      ))
    )
      return refused;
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
    if (update.status && ['completed', 'failed'].includes(update.status)) {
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
    const values = { cwd: request.worktree, mcpServers: [] };
    const session = sessionSchema.parse(
      resume
        ? await peer.request('session/load', { ...values, sessionId: resume })
        : await peer.request('session/new', values),
    );
    sessionId = session.sessionId ?? resume;
    if (!sessionId || (resume && resume !== sessionId)) throw new Error('Unexpected ACP session.');
    let options = session.configOptions;
    for (const [category, value] of [
      ['mode', 'plan'],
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
      current('mode') !== 'plan' ||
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
      effectsUnknown: pending.size !== 0,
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

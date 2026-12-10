import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ClaudeTokenNormalizer } from '../../telemetry/normalize/claude.js';
import { parseAntigravityUsagePayload } from '../../telemetry/quota/antigravity.js';
import { executeAcp } from './acp.js';
import {
  type OperationalAdapter,
  type TurnRequest,
  type TurnResult,
  unchecked,
} from './contracts.js';
import { readCommand, resolveProviderCommand, runStream, version } from './process.js';

const AuthStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().nullish(),
  orgName: z.string().nullish(),
  subscriptionType: z.string().nullish(),
});
const ClaudeResult = z.object({
  type: z.literal('result'),
  session_id: z.string().max(256),
  is_error: z.boolean(),
  subtype: z.string().max(80).optional(),
  result: z.string().optional(),
  model_usage_since_last_result: z.record(z.string(), z.unknown()).optional(),
});
type Resolved = Awaited<ReturnType<typeof resolveProviderCommand>>;
export function claudeToolArgs(request: Pick<TurnRequest, 'access' | 'bridgeUrl'>): string[] {
  const writes = request.access === 'isolated_write';
  if (writes && !request.bridgeUrl)
    throw new Error('Claude write approval transport is unavailable.');
  const bridge = request.bridgeUrl
    ? [
        '--mcp-config',
        JSON.stringify({ mcpServers: { hs: { type: 'http', url: request.bridgeUrl } } }),
      ]
    : [];
  return [
    '--permission-mode',
    writes ? 'default' : 'plan',
    '--restricted',
    '--strict-mcp-config',
    '--tools',
    writes ? 'Read,Grep,Glob,Edit,Write' : 'Read,Grep,Glob',
    ...bridge,
    ...(writes
      ? [
          '--settings',
          JSON.stringify({ permissions: { ask: ['Edit', 'Write'] } }),
          '--permission-prompt-tool',
          'mcp__hs__permission_prompt',
        ]
      : []),
  ];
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
    ...claudeToolArgs(request),
    '--model',
    target.model,
    '--effort',
    target.effort,
  ];
  if (request.resumeSession) cli.push('--resume', z.uuid().parse(request.resumeSession));
  const frame = {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: request.prompt }] },
  };
  let terminal: TurnResult | undefined;
  const usage = new ClaudeTokenNormalizer({ cliVersion });
  await request.beforeSend();
  const exit = await runStream(
    resolved,
    worktree,
    cli,
    `${JSON.stringify(frame)}\n`,
    signal,
    (value) => {
      const stream = z
        .object({
          type: z.string(),
          event: z
            .object({
              type: z.string(),
              delta: z.object({ type: z.string(), text: z.string().optional() }).optional(),
            })
            .optional(),
        })
        .safeParse(value);
      const delta = stream.success ? stream.data.event?.delta : undefined;
      if (delta?.type === 'text_delta' && delta.text)
        request.onEvent({ type: 'message', text: delta.text.slice(0, 500) });
      const parsed = ClaudeResult.safeParse(value);
      if (!parsed.success) return;
      const result = parsed.data;
      // The requested model and system/init can both disagree with actual execution.
      const used = Object.keys(result.model_usage_since_last_result ?? {});
      const matched = used.length === 1 && used[0] === target.model;
      let counters: ReturnType<ClaudeTokenNormalizer['push']> = [];
      if (result.model_usage_since_last_result) {
        try {
          counters = usage.push(value).filter((delta) => delta.verified);
        } catch {
          /* Unverified usage. */
        }
      }
      terminal = {
        status: signal.aborted ? 'interrupted' : result.is_error || !matched ? 'failed' : 'done',
        sessionRef: result.session_id,
        text: result.result?.slice(0, 6000) ?? null,
        effectsUnknown:
          result.is_error ||
          !matched ||
          Boolean(request.resumeSession && request.resumeSession !== result.session_id),
        usage: counters,
        ...(!matched
          ? { failureCode: 'effective_model_mismatch' }
          : result.subtype
            ? { failureCode: result.subtype }
            : {}),
        ...(!result.is_error && matched ? { effectiveTarget: target } : {}),
      };
      return true;
    },
    `${JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })}\n`,
  );
  return (
    (exit === 0 ? terminal : undefined) ?? {
      status: signal.aborted ? 'interrupted' : 'failed',
      sessionRef: null,
      text: null,
      effectsUnknown: true,
    }
  );
}

export const claudeAdapter: OperationalAdapter = {
  provider: 'claude',
  runtime: 'claude-streamjson',
  supportsReadOnlyAdmission: () => false,
  async open(cwd) {
    const resolved = await resolveProviderCommand('claude');
    const cliVersion = await version(resolved, cwd);
    return {
      async probe() {
        const reply = await readCommand(resolved, cwd, ['auth', 'status']);
        const status = AuthStatus.parse(JSON.parse(reply.stdout));
        return {
          connection: {
            ...unchecked('claude', 'claude-streamjson'),
            version: cliVersion,
            observedAt: new Date().toISOString(),
            state: status.loggedIn ? 'connected' : 'sign_in_required',
            auth:
              status.authMethod === 'claude.ai'
                ? 'subscription'
                : status.authMethod === 'api_key'
                  ? 'api_key'
                  : 'unknown',
            workspaceName: status.orgName ?? null,
            plan: status.subscriptionType ?? null,
          },
          authorization: null,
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
  supportsReadOnlyAdmission: () => false,
  async open(cwd) {
    const resolved = await resolveProviderCommand('agy');
    const cliVersion = await version(resolved, cwd);
    return {
      async probe() {
        const [reply, modelList] = await Promise.all([
          readCommand(resolved, cwd, ['usage', '--json']),
          readCommand(resolved, cwd, ['models']).catch(() => null),
        ]);
        const payload: unknown = JSON.parse(reply.stdout);
        const standalone = z.object({ groups: z.array(z.unknown()) }).safeParse(payload);
        const normalized = await parseAntigravityUsagePayload(
          standalone.success ? { command: { name: 'usage', data: standalone.data } } : payload,
        );
        const observed = normalized.windows.some((window) => window.state === 'observed');
        const models = new Map<string, Set<string>>();
        if (modelList?.code === 0) {
          for (const line of modelList.stdout.split(/\r?\n/)) {
            const native = /^\s*(?:[-*]\s+)?((?:gemini|claude|gpt)-[a-z0-9.-]+)(?=\s|[:,]|$)/i.exec(
              line,
            )?.[1];
            if (!native) continue;
            const effort = /-(low|medium|high|xhigh|max)$/.exec(native)?.[1];
            const model = effort ? native.slice(0, -effort.length - 1) : native;
            const efforts = models.get(model) ?? new Set<string>();
            if (effort) efforts.add(effort);
            models.set(model, efforts);
          }
        }
        return {
          connection: {
            ...unchecked('antigravity', 'agy-acp'),
            version: cliVersion,
            state: normalized.windows.some((window) => window.reason === 'auth_required')
              ? 'sign_in_required'
              : observed
                ? 'connected'
                : 'unavailable',
            quota: normalized.windows,
            models: [...models].map(([id, efforts]) => ({ id, efforts: [...efforts], tier: null })),
            observedAt: new Date().toISOString(),
          },
          authorization: null,
        };
      },
      run: (request) => executeAcp(resolved, cliVersion, request),
      async close() {},
    };
  },
};

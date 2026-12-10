import { z } from 'zod';
import { parseAntigravityUsagePayload } from '../../telemetry/quota/antigravity.js';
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
  result: z.string().optional(),
});
const AgResult = z.object({
  event: z.literal('result'),
  result: z.object({
    conversation_id: z.string().max(256),
    status: z.enum(['SUCCESS', 'ERROR', 'CANCELLED']),
    response: z.string().optional(),
  }),
});

type Resolved = Awaited<ReturnType<typeof resolveProviderCommand>>;
async function scripted(
  provider: 'claude' | 'antigravity',
  resolved: Resolved,
  request: TurnRequest,
): Promise<TurnResult> {
  if (
    request.target.provider !== provider ||
    request.target.speed !== 'standard' ||
    request.target.serviceTier !== 'standard'
  ) {
    throw new Error('The stream adapter requires an explicit standard target');
  }
  const { signal, worktree, target } = request;
  const cli =
    provider === 'claude'
      ? [
          '--print',
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--verbose',
          '--permission-mode',
          'plan',
          '--bare',
          '--disallowedTools',
          '*',
          '--model',
          target.model,
        ]
      : [
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--sandbox',
          '--mode',
          'plan',
          '--disable-slash-commands',
          '--model',
          target.model,
        ];
  if (target.effort) cli.push('--effort', target.effort);
  const frame =
    provider === 'claude'
      ? {
          type: 'user',
          message: { role: 'user', content: [{ type: 'text', text: request.prompt }] },
        }
      : { event: 'user', message: { content: request.prompt } };
  let terminal: TurnResult | null = null;
  await request.beforeSend();
  const exit = await runStream(
    resolved,
    worktree,
    cli,
    `${JSON.stringify(frame)}\n`,
    signal,
    (value) => {
      if (provider === 'claude') {
        const parsed = ClaudeResult.safeParse(value);
        if (!parsed.success) return;
        const result = parsed.data;
        terminal = {
          status: result.is_error ? 'failed' : 'done',
          sessionRef: result.session_id,
          text: result.result?.slice(0, 6000) ?? null,
          effectsUnknown: result.is_error,
        };
      } else {
        const parsed = AgResult.safeParse(value);
        if (!parsed.success) return;
        const result = parsed.data.result;
        terminal = {
          status:
            result.status === 'SUCCESS'
              ? 'done'
              : result.status === 'CANCELLED'
                ? 'interrupted'
                : 'failed',
          sessionRef: result.conversation_id,
          text: result.response?.slice(0, 6000) ?? null,
          effectsUnknown: result.status !== 'SUCCESS',
        };
      }
    },
  );
  return (
    (exit === 0 ? terminal : null) ?? {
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
      run: (request) => scripted('claude', resolved, request),
      async close() {},
    };
  },
};

export const antigravityAdapter: OperationalAdapter = {
  provider: 'antigravity',
  runtime: 'agy-headless',
  supportsReadOnlyAdmission: () => false,
  async open(cwd) {
    const resolved = await resolveProviderCommand('agy');
    const cliVersion = await version(resolved, cwd);
    return {
      async probe() {
        const reply = await readCommand(resolved, cwd, ['usage', '--json']);
        const payload: unknown = JSON.parse(reply.stdout);
        const standalone = z.object({ groups: z.array(z.unknown()) }).safeParse(payload);
        const normalized = await parseAntigravityUsagePayload(
          standalone.success ? { command: { name: 'usage', data: standalone.data } } : payload,
        );
        const observed = normalized.windows.some((window) => window.state === 'observed');
        return {
          connection: {
            ...unchecked('antigravity', 'agy-headless'),
            version: cliVersion,
            state: normalized.windows.some((window) => window.reason === 'auth_required')
              ? 'sign_in_required'
              : observed
                ? 'unsupported'
                : 'unavailable',
            quota: normalized.windows,
            observedAt: new Date().toISOString(),
          },
          authorization: null,
        };
      },
      run: (request) => scripted('antigravity', resolved, request),
      async close() {},
    };
  },
};

import { z } from 'zod';
import { buildChildEnv } from '../proc/env.js';
import { resolveCommand } from '../proc/resolve-command.js';
import { type SafeChild, spawnSafe } from '../proc/run.js';
import { redact } from '../raw/redact.js';
import type { BridgeTool } from './mcp.js';

// Only development tasks. No shell, provider CLIs or implicit execution on a write grant.
const commands = [
  'npm test',
  'npm run build',
  'npm run lint',
  'npm run typecheck',
  'pnpm test',
  'pnpm run build',
  'pnpm run lint',
  'pnpm run typecheck',
  'yarn test',
  'yarn run build',
  'yarn run lint',
  'yarn run typecheck',
  'node --test',
  'cargo test',
  'cargo check',
  'cargo build',
  'python -m pytest',
  'python -m unittest',
  'go test ./...',
  'go build',
  'go vet',
  'dotnet test',
  'dotnet build',
  'pytest',
  'ruff check',
  'cargo fmt --check',
] as const;

const token = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9_@./:+,=-]+$/);
const invocation = z.strictObject({
  command: z.string().min(1).max(2000),
  args: z.array(token).max(48).optional(),
});

export function projectArgv(raw: unknown) {
  const input = invocation.parse(raw);
  const argv = z
    .array(token)
    .max(48)
    .parse([...input.command.split(' '), ...(input.args ?? [])]);
  const line = argv.join(' ');
  const supported = commands.some((task) => line === task || line.startsWith(`${task} `));
  const script = /^(?:npm|pnpm|yarn) run [a-zA-Z0-9_][a-zA-Z0-9_:-]*(?: |$)/.test(line);
  if (
    (!supported && !script) ||
    line.length > 800 ||
    argv.some((arg) =>
      /(^|\/)\.\.(\/|$)|^\/|^[a-z]:\/|^--(?:prefix|cwd|dir|config|script-shell|userconfig|require|import|eval|loader|exec)(=|$)/i.test(
        arg,
      ),
    )
  )
    throw new Error('Unsupported project task. Use a test, build, check or package script.');
  return argv;
}

export function projectCommands(
  root: string,
  signal: AbortSignal,
  active: () => Promise<void>,
  approve: (detail: string) => Promise<boolean>,
  observe?: (command: string, child: SafeChild) => void,
) {
  async function start(raw: unknown) {
    const [name, ...args] = projectArgv(raw);
    if (!name) throw new Error('Missing program');
    signal.throwIfAborted();
    await active();
    const env = buildChildEnv(process.env);
    const resolved = await resolveCommand(name, env);
    const preview = [[name, ...args].join(' '), resolved.file, ...resolved.prefixArgs].join('\n');
    if (!(await approve(preview))) throw new Error('Project operation declined');
    await active();
    signal.throwIfAborted();
    const child = spawnSafe(resolved, args, {
      cwd: root,
      env,
      stdin: 'ignore',
      timeoutMs: 180_000,
      maxStdoutBytes: 256 * 1024,
    });
    observe?.([name, ...args].join(' '), child);
    const stop = () => void child.kill().catch(() => undefined);
    signal.addEventListener('abort', stop, { once: true });
    const cleanup = () => signal.removeEventListener('abort', stop);
    void child.result.then(cleanup, cleanup);
    return child;
  }
  const tool: BridgeTool = {
    name: 'run_project_command',
    description: `Run a project task. Examples include ${commands.join(', ')} and npm/pnpm/yarn run <script>. Pass optional arguments separately. No shell operators. Each invocation requires approval. Report the exit code and errors.`,
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', maxLength: 2000 },
        args: { type: 'array', items: { type: 'string' }, maxItems: 48 },
      },
      required: ['command'],
      additionalProperties: false,
    },
    async call(raw) {
      const child = await start(raw);
      const result = await child.result;
      signal.throwIfAborted();
      const output = redact([result.stdout, result.stderr].join('\n'));
      return {
        code: result.code,
        timedOut: result.timedOut,
        truncated: result.truncated || output.length > 16000,
        output: output.slice(-16000),
      };
    },
  };
  return { start, tool };
}

import { z } from 'zod';
import { buildChildEnv } from '../proc/env.js';
import { resolveCommand } from '../proc/resolve-command.js';
import { spawnSafe } from '../proc/run.js';
import { redact } from '../raw/redact.js';
import type { BridgeTool } from './mcp.js';

// No shell, free-form flags, provider CLIs or implicit execution on a write grant.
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
] as const;

export function projectCommandTool(
  root: string,
  signal: AbortSignal,
  active: () => Promise<void>,
  approve: (detail: string) => Promise<boolean>,
): BridgeTool {
  return {
    name: 'run_project_command',
    description:
      'Run one build, check or test in the live project. Each invocation requires human approval. Report the exit code and any errors.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: { command: { type: 'string', enum: commands } },
      required: ['command'],
      additionalProperties: false,
    },
    async call(raw) {
      const { command } = z.strictObject({ command: z.enum(commands) }).parse(raw);
      const [name, ...args] = command.split(' ');
      signal.throwIfAborted();
      await active();
      const env = buildChildEnv(process.env);
      const resolved = await resolveCommand(name as string, env);
      const preview = [command, resolved.file, ...resolved.prefixArgs].join('\n');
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
      const stop = () => void child.kill().catch(() => undefined);
      signal.addEventListener('abort', stop, { once: true });
      try {
        const result = await child.result;
        signal.throwIfAborted();
        const output = redact([result.stdout, result.stderr].join('\n'));
        return {
          code: result.code,
          timedOut: result.timedOut,
          truncated: result.truncated || output.length > 16000,
          output: output.slice(-16000),
        };
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  };
}

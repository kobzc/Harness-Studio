import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import type { projectCommands } from '../../bridge/project-command.js';
import { sameFilesystemPath } from '../../git/git.js';
import type { SafeChild } from '../../proc/run.js';
import { redact } from '../../raw/redact.js';

const create = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  cwd: z.string().nullish(),
  env: z.array(z.never()).max(0).optional(),
  outputByteLimit: z.int().positive().nullish(),
});

function capture(
  child: SafeChild,
  limit: number,
  activity: (name: string, state: 'finished') => void,
) {
  let bytes = Buffer.alloc(0);
  let truncated = false;
  let exitStatus: { exitCode: number | null; signal: string | null } | undefined;
  const append = (chunk: Buffer) => {
    const next = Buffer.concat([bytes, chunk]);
    if (next.length > limit) truncated = true;
    let offset = Math.max(0, next.length - limit);
    while (offset < next.length && ((next[offset] ?? 0) & 0xc0) === 0x80) offset++;
    bytes = next.subarray(offset);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  const done = child.result
    .then(
      (result) => ({ exitCode: result.code, signal: result.signal }),
      () => ({ exitCode: null, signal: 'error' }),
    )
    .then((status) => {
      exitStatus = status;
      activity(`exit ${status.exitCode ?? status.signal}`, 'finished');
      return status;
    });
  return {
    done,
    kill: child.kill,
    output: () => ({ output: redact(bytes.toString('utf8')), truncated, exitStatus }),
  };
}

// Each turn owns its terminal handles. Both ACP and MCP use the same reviewed
// invocation in the real project. The agent cannot supply a different cwd or env.
export function acpTerminals(
  cwd: string,
  signal: AbortSignal,
  start: ReturnType<typeof projectCommands>['start'],
  activity: (name: string, state: 'started' | 'finished') => void,
) {
  const terminals = new Map<string, ReturnType<typeof capture>>();
  signal.addEventListener('abort', () => terminals.clear(), { once: true });
  return {
    async handle(sessionId: string, method: string, raw: unknown) {
      signal.throwIfAborted();
      const params = z
        .object({ sessionId: z.literal(sessionId), terminalId: z.string().optional() })
        .parse(raw);
      if (method === 'terminal/create') {
        const request = create.parse(raw);
        if (
          terminals.size >= 8 ||
          (request.cwd != null &&
            (!isAbsolute(request.cwd) || !sameFilesystemPath(cwd, request.cwd)))
        )
          throw new Error('ACP terminal outside the session');
        const child = await start({ command: request.command, args: request.args });
        signal.throwIfAborted();
        const terminalId = randomUUID();
        terminals.set(
          terminalId,
          capture(child, Math.min(64 * 1024, request.outputByteLimit ?? 16_000), activity),
        );
        activity('terminal/create', 'started');
        return { terminalId };
      }
      const id = params.terminalId;
      const terminal = id && terminals.get(id);
      if (!id || !terminal) throw new Error('Unknown ACP terminal');
      if (method === 'terminal/output') return terminal.output();
      if (method === 'terminal/wait_for_exit') return terminal.done;
      if (method !== 'terminal/kill' && method !== 'terminal/release')
        throw new Error('Unsupported ACP terminal method');
      if (method === 'terminal/release') terminals.delete(id);
      await terminal.kill();
      return {};
    },
  };
}

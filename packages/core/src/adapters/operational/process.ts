import { createInterface } from 'node:readline';
import { buildChildEnv } from '../../proc/env.js';
import { CommandNotFoundError, resolveCommand } from '../../proc/resolve-command.js';
import { spawnSafe } from '../../proc/run.js';

const env = () => buildChildEnv(process.env);
export async function resolveProviderCommand(name: string) {
  const childEnv = env();
  const command = await resolveCommand(name, childEnv);
  // Direct executables and recognized Node shims can keep protocol inputs out of a shell.
  if (command.via === 'cmd') throw new CommandNotFoundError(name);
  return { command, env: childEnv };
}

export async function readCommand(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cwd: string,
  argv: string[],
) {
  const result = await spawnSafe(resolved.command, argv, {
    cwd,
    env: resolved.env,
    timeoutMs: 7500,
    maxStdoutBytes: 512 * 1024,
  }).result;
  if (result.timedOut || result.truncated) throw new Error('Provider discovery did not finish');
  return result;
}

export async function version(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cwd: string,
) {
  const result = await readCommand(resolved, cwd, ['--version']);
  const match =
    result.code === 0
      ? /(?:^|\s)(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)(?=\s|$)/.exec(result.stdout)
      : null;
  if (!match?.[1]) throw new Error('Unsupported provider version response');
  return match[1];
}

/** Streams only parsed records. The payload goes over stdin and is never a command-line argument. */
export async function runStream(
  resolved: Awaited<ReturnType<typeof resolveProviderCommand>>,
  cwd: string,
  argv: string[],
  input: string,
  signal: AbortSignal,
  receive: (value: unknown) => void,
) {
  signal.throwIfAborted();
  const child = spawnSafe(resolved.command, argv, {
    cwd,
    env: resolved.env,
    stdin: 'pipe',
    timeoutMs: 180_000,
    maxStdoutBytes: 4 * 1024 * 1024,
  });
  const interrupt = () => {
    void child.kill().catch(() => undefined);
  };
  signal.addEventListener('abort', interrupt);
  try {
    if (!child.stdin || !child.stdout) throw new Error('Provider streams unavailable');
    // A provider can exit before it consumes stdin.
    child.stdin.on('error', interrupt);
    const reader = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
    const consuming = (async () => {
      for await (const line of reader) {
        if (!line || line.length > 256 * 1024) continue;
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        receive(event);
      }
    })();
    child.stdin.end(input);
    const [result] = await Promise.all([child.result, consuming]);
    if (result.truncated || result.timedOut)
      throw new Error('Provider did not complete within the stream bounds');
    return result.code;
  } finally {
    signal.removeEventListener('abort', interrupt);
    child.stdin?.destroy();
    await child.kill();
  }
}

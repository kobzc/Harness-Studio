import { createInterface } from 'node:readline';
import { buildChildEnv } from '../../proc/env.js';
import { resolveCommand } from '../../proc/resolve-command.js';
import { type SafeChild, spawnSafe } from '../../proc/run.js';

export function watchProviderActivity(child: SafeChild, idleMs = 10 * 60_000) {
  let idle = false;
  let timer: ReturnType<typeof setTimeout>;
  const activity = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      void child.kill().catch(() => undefined);
    }, idleMs);
    timer.unref();
  };
  activity();
  child.stdout?.on('data', activity);
  const stop = () => {
    clearTimeout(timer);
    child.stdout?.off('data', activity);
  };
  void child.result.then(stop, stop);
  return { stop, timedOut: () => idle };
}

const env = () => buildChildEnv(process.env);
export async function resolveProviderCommand(name: string) {
  const childEnv = env();
  const command = await resolveCommand(name, childEnv);
  // Direct executables and recognized Node shims can keep protocol inputs out of a shell.
  if (command.via === 'cmd') throw new Error('Unsupported provider shell launcher');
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
    timeoutMs: 15_000,
    maxStdoutBytes: 512 * 1024,
  }).result;
  if (result.timedOut || result.truncated) throw new Error('Provider discovery did not finish');
  return result;
}

export async function runOfficialLogin(
  name: 'codex' | 'claude' | 'agy',
  cwd: string,
  signal: AbortSignal,
) {
  const resolved = await resolveProviderCommand(name);
  signal.throwIfAborted();
  const child = spawnSafe(resolved.command, name === 'claude' ? ['auth', 'login'] : ['login'], {
    cwd,
    env: resolved.env,
    timeoutMs: 180_000,
    maxStdoutBytes: 64 * 1024,
  });
  const abort = () => void child.kill().catch(() => undefined);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await child.result;
    return result.code === 0 && !result.timedOut && !result.truncated;
  } finally {
    signal.removeEventListener('abort', abort);
  }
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
  receive: (value: unknown) => boolean | undefined,
  interruptFrame?: string,
) {
  signal.throwIfAborted();
  const child = spawnSafe(resolved.command, argv, {
    cwd,
    env: resolved.env,
    stdin: 'pipe',
    streamStdout: true,
  });
  const activity = watchProviderActivity(child);
  const interrupt = () => {
    void child.kill().catch(() => undefined);
  };
  let grace: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (!interruptFrame || !child.stdin || child.stdin.destroyed || child.stdin.writableEnded) {
      interrupt();
      return;
    }
    child.stdin.end(interruptFrame);
    grace = setTimeout(interrupt, 2500);
  };
  signal.addEventListener('abort', cancel);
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
        if (receive(event) && child.stdin && !child.stdin.writableEnded) {
          child.stdin.end();
          grace ??= setTimeout(interrupt, 2500);
        }
      }
    })();
    if (interruptFrame) child.stdin.write(input);
    else child.stdin.end(input);
    const [result] = await Promise.all([child.result, consuming]);
    if (activity.timedOut()) throw new Error('Provider stopped producing output (idle timeout)');
    return result.code;
  } finally {
    clearTimeout(grace);
    activity.stop();
    signal.removeEventListener('abort', cancel);
    child.stdin?.destroy();
    await child.kill();
  }
}

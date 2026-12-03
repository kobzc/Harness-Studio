import { type ChildProcess, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { getEnvValue } from './env.js';
import { killTree } from './kill-tree.js';
import type { ResolvedCommand } from './resolve-command.js';

const SAFE_CMD_ARG_REGEX = /^[A-Za-z0-9_\-./:=@,+\\ ]*$/;
const MAX_STDERR_BYTES = 16 * 1024 * 1024;

/** Thrown when an argument passed to a `.cmd`/`.bat` wrapper contains disallowed shell characters. */
export class UnsafeArgumentError extends Error {
  readonly argument: string;

  constructor(argument: string) {
    super(`Unsafe argument for cmd invocation: ${JSON.stringify(argument)}`);
    this.name = 'UnsafeArgumentError';
    this.argument = argument;
  }
}

export interface SpawnSafeOptions {
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  stdin?: 'pipe' | 'ignore';
}

export interface SafeChildResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
}

export interface SafeChild {
  child: ChildProcess;
  pid: number | undefined;
  stdin: Writable | null;
  stdout: Readable | null;
  stderr: Readable | null;
  kill(): Promise<void>;
  result: Promise<SafeChildResult>;
}

function quoteCmdToken(token: string): string {
  return token === '' || /[ \t]/.test(token) ? `"${token}"` : token;
}

function buildSpawnSpec(
  cmd: ResolvedCommand,
  args: string[],
  env: Record<string, string>,
): { file: string; spawnArgs: string[]; windowsVerbatimArguments: boolean } {
  if (cmd.via === 'cmd') {
    if (cmd.file.includes('"')) {
      throw new UnsafeArgumentError(cmd.file);
    }
    const allArgs = [...cmd.prefixArgs, ...args];
    for (const arg of allArgs) {
      if (!SAFE_CMD_ARG_REGEX.test(arg)) {
        throw new UnsafeArgumentError(arg);
      }
    }

    const comSpec = getEnvValue(env, 'ComSpec') ?? getEnvValue(process.env, 'ComSpec') ?? 'cmd.exe';
    const commandLine = `"${[quoteCmdToken(cmd.file), ...allArgs.map(quoteCmdToken)].join(' ')}"`;
    return {
      file: comSpec,
      spawnArgs: ['/d', '/s', '/c', commandLine],
      windowsVerbatimArguments: true,
    };
  }

  return {
    file: cmd.file,
    spawnArgs: [...cmd.prefixArgs, ...args],
    windowsVerbatimArguments: false,
  };
}

/**
 * Spawns a previously resolved command without a shell, enforcing strict `.cmd` argument
 * validation, UTF-8 stream decoding, bounded stdout capture, and process-tree timeout killing.
 */
export function spawnSafe(cmd: ResolvedCommand, args: string[], opts: SpawnSafeOptions): SafeChild {
  const { file, spawnArgs, windowsVerbatimArguments } = buildSpawnSpec(cmd, args, opts.env);
  const stdinMode = opts.stdin ?? 'ignore';

  const child = spawn(file, spawnArgs, {
    cwd: opts.cwd,
    env: opts.env,
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments,
    detached: process.platform !== 'win32',
    stdio: [stdinMode, 'pipe', 'pipe'],
  });

  const maxStdoutBytes = opts.maxStdoutBytes ?? Number.POSITIVE_INFINITY;
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let truncated = false;
  let timedOut = false;
  let closed = false;
  let settled = false;

  child.stdout?.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (stdoutBytes >= maxStdoutBytes) {
      if (buf.length > 0) {
        truncated = true;
      }
      return;
    }

    const remaining = maxStdoutBytes - stdoutBytes;
    if (buf.length > remaining) {
      if (remaining > 0) {
        stdoutChunks.push(buf.subarray(0, remaining));
        stdoutBytes += remaining;
      }
      truncated = true;
      return;
    }

    stdoutChunks.push(buf);
    stdoutBytes += buf.length;
  });

  child.stderr?.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (stderrBytes >= MAX_STDERR_BYTES) {
      return;
    }
    const remaining = MAX_STDERR_BYTES - stderrBytes;
    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    stderrChunks.push(slice);
    stderrBytes += slice.length;
  });

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  if (opts.timeoutMs !== undefined) {
    timeoutHandle = setTimeout(
      () => {
        if (closed) {
          return;
        }
        timedOut = true;
        if (child.pid !== undefined) {
          void killTree(child.pid);
        }
      },
      Math.max(0, opts.timeoutMs),
    );
  }

  const clearTimer = (): void => {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }
  };

  const result = new Promise<SafeChildResult>((resolveResult, rejectResult) => {
    child.once('error', (err) => {
      clearTimer();
      if (settled) {
        return;
      }
      settled = true;
      rejectResult(err);
    });

    child.once('close', (code, signal) => {
      closed = true;
      clearTimer();
      if (settled) {
        return;
      }
      settled = true;
      resolveResult({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        truncated,
        timedOut,
      });
    });
  });

  return {
    child,
    pid: child.pid,
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    async kill(): Promise<void> {
      if (!closed && child.pid !== undefined) {
        await killTree(child.pid);
      }
    },
    result,
  };
}

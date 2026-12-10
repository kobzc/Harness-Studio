import { renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createCoreComposition, type QuotaReaders } from './composition.js';
import {
  PARENT_PID_ENV,
  type ParentWatchdog,
  parseParentPid,
  startParentWatchdog,
} from './parent-watchdog.js';
import { type RpcServerHandle, type StartServerOptions, startServer } from './rpc/server.js';

export interface CoreMainOptions
  extends Omit<StartServerOptions, 'db' | 'repos' | 'schemaVersion' | 'quotaScheduler'> {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  installSignalHandlers?: boolean;
  /** Quota readers override (tests / fixture E2E). Defaults to the three real M0 readers. */
  readers?: QuotaReaders;
  /** Quota polling interval; defaults to `DEFAULT_QUOTA_POLL_INTERVAL_MS` (5 min). */
  pollIntervalMs?: number;
  /**
   * PID of the desktop app; when it is gone the core shuts down (QA-A). Defaults to
   * `HARNESS_STUDIO_PARENT_PID`; unset or invalid means no watchdog.
   */
  parentPid?: number | null;
  /** Liveness probe override (tests); defaults to `process.kill(pid, 0)`. */
  isParentAlive?: (pid: number) => boolean;
  /** Parent poll interval; defaults to `PARENT_POLL_INTERVAL_MS` (2 s). */
  parentPollIntervalMs?: number;
  /** Process exit override (tests); defaults to `process.exit`. */
  exit?: (code: number) => void;
}

/**
 * Boots the `@hs/core` daemon on the configured named pipe from the composition root
 * (database + repositories + real `QuotaScheduler`), emitting a token-free JSON readiness
 * line, then starting quota polling with a fire-and-forget first refresh, and registering
 * clean `SIGINT`/`SIGTERM` shutdown hooks.
 */
export async function runCoreMain(options: CoreMainOptions = {}): Promise<RpcServerHandle> {
  const writeOut = options.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = options.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const {
    readers,
    pollIntervalMs,
    stdout: _o,
    stderr: _e,
    parentPid: _p,
    isParentAlive,
    parentPollIntervalMs,
    exit: _x,
    ...serverOptions
  } = options;
  const exit = options.exit ?? ((code: number) => process.exit(code));

  const composition = createCoreComposition({
    dataDir: options.dataDir,
    pipePath: options.pipePath,
    tokenPath: options.tokenPath,
    // Packaged QA can exercise the normal shell/core path without launching provider CLIs.
    readers:
      readers ?? (process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1' ? {} : undefined),
    pollIntervalMs,
    log: writeErr,
  });
  const scheduler = composition.quotaScheduler;

  let inner: RpcServerHandle;
  try {
    inner = await startServer({
      ...serverOptions,
      db: composition.db,
      repos: composition.repos,
      schemaVersion: composition.schemaVersion,
      quotaScheduler: scheduler,
      ownsQuotaScheduler: true,
      onError(err) {
        writeErr(`[harness-core] ${err.message}\n`);
        options.onError?.(err);
      },
    });
  } catch (err) {
    composition.close();
    throw err;
  }

  let watchdog: ParentWatchdog | null = null;
  const server: RpcServerHandle = {
    ...inner,
    async close(): Promise<void> {
      watchdog?.stop();
      await inner.close();
      composition.close();
    },
  };

  writeOut(
    `${JSON.stringify({
      event: 'ready',
      pipePath: server.pipePath,
      coreVersion: server.coreVersion,
      schemaVersion: server.schemaVersion,
    })}\n`,
  );

  scheduler.start();
  void scheduler.refresh().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    writeErr(`[harness-core] initial quota refresh failed: ${message}\n`);
  });

  let shuttingDown = false;
  const shutdown = (code: number): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void server.close().finally(() => {
      exit(code);
    });
  };

  if (options.installSignalHandlers ?? true) {
    process.once('SIGINT', () => shutdown(0));
    process.once('SIGTERM', () => shutdown(0));
  }

  const parentPid =
    options.parentPid !== undefined
      ? options.parentPid
      : parseParentPid(process.env[PARENT_PID_ENV]);
  if (parentPid !== null) {
    watchdog = startParentWatchdog({
      parentPid,
      isAlive: isParentAlive,
      intervalMs: parentPollIntervalMs,
      onParentGone: () => {
        writeErr(`[harness-core] parent process ${parentPid} is gone; shutting down\n`);
        shutdown(0);
      },
    });
  }

  return server;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

async function runSupervisedCore(): Promise<void> {
  if (process.argv[2] !== '--supervised-ipc') {
    throw new Error('Start the packaged core from the Harness Studio desktop');
  }
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  const messages = input[Symbol.asyncIterator]();
  try {
    const bootstrap = await messages.next();
    if (bootstrap.done || !/^[0-9a-f]{64} [0-9a-f]{64} [0-9a-f]{24}$/.test(bootstrap.value)) {
      throw new Error('Invalid supervised IPC bootstrap');
    }
    const token = bootstrap.value.slice(0, 64);
    const desktopToken = bootstrap.value.slice(65, 129);
    const stagingId = bootstrap.value.slice(130);
    if (token === desktopToken) throw new Error('IPC roles require distinct credentials');
    await runCoreMain({
      token,
      supervision: {
        desktopToken,
        async publish(tokenPath): Promise<void> {
          process.stdout.write('{"event":"ipc-bound"}\n');
          const published = await messages.next();
          if (published.done || published.value !== 'ipc-staged') {
            throw new Error('Supervisor did not stage the secured IPC endpoint');
          }
          // The Node process holds the ownership lock through the commit.
          if (process.platform === 'win32') {
            renameSync(`${tokenPath}.endpoint.${stagingId}.pending`, `${tokenPath}.endpoint`);
          }
          renameSync(`${tokenPath}.${stagingId}.pending`, tokenPath);
        },
      },
    });
  } finally {
    input.close();
    process.stdin.pause();
  }
}

if (isMainModule()) {
  runSupervisedCore().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[harness-core] startup failed: ${message}\n`);
    process.exitCode = 1;
  });
}

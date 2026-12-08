import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCoreComposition, type QuotaReaders } from './composition.js';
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
  const { readers, pollIntervalMs, stdout: _o, stderr: _e, ...serverOptions } = options;

  const composition = createCoreComposition({
    dataDir: options.dataDir,
    pipePath: options.pipePath,
    tokenPath: options.tokenPath,
    readers,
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

  const server: RpcServerHandle = {
    ...inner,
    async close(): Promise<void> {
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

  if (options.installSignalHandlers ?? true) {
    let shuttingDown = false;
    const shutdown = (signal: NodeJS.Signals): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      void server.close().finally(() => {
        process.exit(signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1);
      });
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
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

if (isMainModule()) {
  runCoreMain().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[harness-core] startup failed: ${message}\n`);
    process.exitCode = 1;
  });
}

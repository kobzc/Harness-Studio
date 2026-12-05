import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type RpcServerHandle, type StartServerOptions, startServer } from './rpc/server.js';

export interface CoreMainOptions extends StartServerOptions {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  installSignalHandlers?: boolean;
}

/**
 * Boots the `@hs/core` daemon on the configured named pipe, emitting a token-free
 * JSON readiness line and registering clean `SIGINT`/`SIGTERM` shutdown hooks.
 */
export async function runCoreMain(options: CoreMainOptions = {}): Promise<RpcServerHandle> {
  const writeOut = options.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = options.stderr ?? ((chunk: string) => process.stderr.write(chunk));

  const server = await startServer({
    ...options,
    onError(err) {
      writeErr(`[harness-core] ${err.message}\n`);
      options.onError?.(err);
    },
  });

  writeOut(
    `${JSON.stringify({
      event: 'ready',
      pipePath: server.pipePath,
      coreVersion: server.coreVersion,
      schemaVersion: server.schemaVersion,
    })}\n`,
  );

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

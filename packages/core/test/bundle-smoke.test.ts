import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(testDir, '..');
const buildScript = resolve(pkgRoot, 'scripts/build.mjs');
const bundleEntry = resolve(pkgRoot, 'dist/main.mjs');

function createPipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-bundle-smoke-${id}`;
  }
  return join(tmpdir(), `hs-bundle-smoke-${id}.sock`);
}

describe('bundled @hs/core daemon smoke test', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('builds dist/main.mjs, starts cleanly on Node 24 ESM, and answers core.hello + core.ping', async () => {
    execFileSync(process.execPath, [buildScript], {
      cwd: pkgRoot,
      stdio: 'pipe',
      timeout: 10_000,
    });

    const dataDir = mkdtempSync(join(tmpdir(), 'hs-bundle-smoke-'));
    tempDirs.push(dataDir);
    const pipePath = createPipePath();

    // Import the production bundle and use its composition seam, so even a regression
    // in a runtime environment flag cannot accidentally start a real provider command.
    const launcher = `import { runCoreMain } from ${JSON.stringify(pathToFileURL(bundleEntry).href)};
await runCoreMain({ readers: {} });`;
    const child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', '--input-type=module', '--eval', launcher],
      {
        cwd: pkgRoot,
        env: {
          ...process.env,
          HARNESS_STUDIO_DATA_DIR: dataDir,
          HARNESS_STUDIO_PIPE: pipePath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    try {
      const readyLine = await new Promise<Record<string, unknown>>((resolveReady, rejectReady) => {
        const timer = setTimeout(() => {
          rejectReady(new Error(`Bundled core did not become ready in time. stderr:\n${stderr}`));
        }, 10_000);

        child.once('exit', (code, signal) => {
          clearTimeout(timer);
          rejectReady(
            new Error(
              `Bundled core exited early (code=${String(code)}, signal=${String(signal)}). stderr:\n${stderr}`,
            ),
          );
        });

        child.stdout.on('data', (chunk: string) => {
          stdout += chunk;
          const nlIdx = stdout.indexOf('\n');
          if (nlIdx !== -1) {
            clearTimeout(timer);
            const line = stdout.slice(0, nlIdx).trim();
            try {
              resolveReady(JSON.parse(line) as Record<string, unknown>);
            } catch (err) {
              rejectReady(err);
            }
          }
        });
      });

      expect(readyLine.event).toBe('ready');
      expect(readyLine.pipePath).toBe(pipePath);

      const token = readFileSync(join(dataDir, 'core.token'), 'utf8').trim();
      expect(token).toMatch(/^[0-9a-f]{64}$/);

      const pingResult = await new Promise<Record<string, unknown>>((resolvePing, rejectPing) => {
        const sock = connect({ path: pipePath, signal: AbortSignal.timeout(10_000) });
        let buf = '';
        let step = 0;

        sock.setEncoding('utf8');
        sock.once('error', rejectPing);
        sock.on('connect', () => {
          sock.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'core.hello',
              params: { token, client: 'bundle-smoke', protocolVersion: 1 },
            })}\n`,
          );
        });
        sock.on('data', (chunk: string) => {
          buf += chunk;
          let idx = buf.indexOf('\n');
          while (idx !== -1) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (line.length > 0) {
              const msg = JSON.parse(line) as Record<string, unknown>;
              if (step === 0) {
                step = 1;
                sock.write(
                  `${JSON.stringify({
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'core.ping',
                    params: {},
                  })}\n`,
                );
              } else {
                sock.destroy();
                resolvePing(msg);
                return;
              }
            }
            idx = buf.indexOf('\n');
          }
        });
      });

      expect(pingResult.result).toEqual({ ok: true });
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolveExit) => {
          const killTimer = setTimeout(() => {
            child.kill('SIGKILL');
            resolveExit();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(killTimer);
            resolveExit();
          });
          child.kill('SIGTERM');
        });
      }
    }
  }, 35_000); // Includes separate deadlines for the build, ready line, RPC and shutdown.
});

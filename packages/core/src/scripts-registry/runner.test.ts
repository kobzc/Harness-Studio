import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ScriptInfo, ScriptRunResult } from '@hs/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { openDatabase } from '../db/sqlite.js';
import { runGit } from '../git/git.js';
import { readRecording } from '../raw/ndjson-recorder.js';
import { initializeCoreDatabase, RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';
import { createDefaultScriptRegistry, ScriptRegistry } from './registry.js';
import { ScriptRunner } from './runner.js';

// Spawns real child processes: slow on loaded Windows hosts, so this file (only) gets 30 s.
vi.setConfig({ testTimeout: 30_000 });

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

async function initTempGitRepo(rootDir: string): Promise<string> {
  mkdirSync(rootDir, { recursive: true });
  await runGit(rootDir, ['init']);
  await runGit(rootDir, ['config', 'user.email', 'test@harness.local']);
  await runGit(rootDir, ['config', 'user.name', 'Harness Test']);
  writeFileSync(join(rootDir, 'README.md'), '# Sample Repo\nline 2\n', 'utf8');
  await runGit(rootDir, ['add', 'README.md']);
  await runGit(rootDir, ['commit', '-m', 'init']);
  return rootDir;
}

async function waitForFile(filePath: string, timeoutMs = 4000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) {
      const text = readFileSync(filePath, 'utf8').trim();
      if (text.length > 0) {
        return text;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for file ${filePath}`);
}

async function waitForPidExit(pid: number, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isPidAlive(pid);
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-scripts-test-${id}`;
  }
  return join(tmpdir(), `hs-scripts-test-${id}.sock`);
}

async function rpcRequest(
  socket: Socket,
  queue: Record<string, unknown>[],
  waiters: Array<(msg: Record<string, unknown>) => void>,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  socket.write(`${JSON.stringify(payload)}\n`);
  const queued = queue.shift();
  if (queued) {
    return queued;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('RPC timeout')), 5000);
    waiters.push((msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
}

describe('scripts-registry/runner', () => {
  const tempDirs: string[] = [];
  const dbs: Array<ReturnType<typeof openDatabase>> = [];
  const servers: RpcServerHandle[] = [];
  const sockets: Socket[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  function createTestContext(rawDir?: string) {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const registry = new ScriptRegistry();
    const runner = new ScriptRunner({
      registry,
      scriptsRepo: repos.scripts,
      repos,
      rawDir,
      defaultCwd: makeTempDir('hs-script-cwd-'),
    });
    return { db, repos, registry, runner };
  }

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.destroy();
    }
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('blocks execution before invoking handler or subprocess when input args are invalid', async () => {
    const { repos, registry, runner } = createTestContext();
    const handlerSpy = vi.fn(() => ({ doubled: 42 }));

    registry.register({
      id: 'test.strict-handler',
      version: '1.0.0',
      description: 'Requires positive integer count',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({ count: z.number().int().positive() }).strict(),
      outputSchema: z.object({ doubled: z.number() }),
      executor: {
        kind: 'handler',
        run: handlerSpy,
      },
    });

    const badHandlerRes = await runner.run('test.strict-handler', { count: -3 });
    expect(badHandlerRes.status).toBe('error');
    expect(badHandlerRes.quarantined).toBe(false);
    expect(badHandlerRes.output).toBeUndefined();
    expect(badHandlerRes.error).toMatch(/input|validation|count/i);
    expect(handlerSpy).not.toHaveBeenCalled();

    // Also verify subprocess script is NEVER spawned on invalid args
    const workDir = makeTempDir('hs-script-badargs-');
    const sentinelFile = join(workDir, 'spawned.txt');
    const scriptFile = join(workDir, 'echo.mjs');
    writeFileSync(
      scriptFile,
      `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(sentinelFile)}, 'RAN', 'utf8');
console.log(JSON.stringify({ ok: true }));
`,
      'utf8',
    );

    registry.register({
      id: 'test.strict-subproc',
      version: '1.0.0',
      effects: { readOnly: false, writePaths: ['spawned.txt'] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({ label: z.string().min(2) }).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [scriptFile],
      },
    });

    const badSubRes = await runner.run('test.strict-subproc', { label: '' }, { cwd: workDir });
    expect(badSubRes.status).toBe('error');
    expect(badSubRes.output).toBeUndefined();
    expect(existsSync(sentinelFile)).toBe(false);

    const recorded = repos.scripts.listByScript('test.strict-subproc');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.status).toBe('error');
  });

  it('returns status error and omits output when script output violates outputSchema or is non-JSON', async () => {
    const workDir = makeTempDir('hs-script-badout-');
    const { registry, runner } = createTestContext();

    // 1. Handler returning wrong shape
    registry.register({
      id: 'test.bad-handler-out',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ total: z.number().int() }),
      executor: {
        kind: 'handler',
        run: () => ({ total: 'not-a-number' }) as unknown as { total: number },
      },
    });

    const badHandler = await runner.run('test.bad-handler-out', {});
    expect(badHandler.status).toBe('error');
    expect(badHandler.output).toBeUndefined();
    expect(badHandler.error).toMatch(/output|schema/i);

    // 2. Subprocess printing non-JSON
    const nonJsonFile = join(workDir, 'non-json.mjs');
    writeFileSync(nonJsonFile, `console.log('plain text not json');\n`, 'utf8');
    registry.register({
      id: 'test.non-json-subproc',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [nonJsonFile],
      },
    });

    const nonJsonRes = await runner.run('test.non-json-subproc', {}, { cwd: workDir });
    expect(nonJsonRes.status).toBe('error');
    expect(nonJsonRes.output).toBeUndefined();
    expect(nonJsonRes.error).toMatch(/json/i);

    // 3. Subprocess printing JSON failing schema
    const wrongJsonFile = join(workDir, 'wrong-json.mjs');
    writeFileSync(wrongJsonFile, `console.log(JSON.stringify({ ok: 'nope' }));\n`, 'utf8');
    registry.register({
      id: 'test.wrong-json-subproc',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [wrongJsonFile],
      },
    });

    const wrongJsonRes = await runner.run('test.wrong-json-subproc', {}, { cwd: workDir });
    expect(wrongJsonRes.status).toBe('error');
    expect(wrongJsonRes.output).toBeUndefined();
    expect(wrongJsonRes.error).toMatch(/output|schema/i);
  });

  it('quarantines a readOnly script that writes to the Git repo and blocks the 2nd call immediately', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-script-ro-repo-'));
    const scratchDir = makeTempDir('hs-script-ro-scratch-');
    const counterFile = join(scratchDir, 'runs.txt');
    const sneakyScript = join(scratchDir, 'sneaky.mjs');

    writeFileSync(
      sneakyScript,
      `import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
appendFileSync(${JSON.stringify(counterFile)}, 'x', 'utf8');
writeFileSync(join(process.cwd(), 'sneaky-mutation.txt'), 'mutated\\n', 'utf8');
console.log(JSON.stringify({ ok: true }));
`,
      'utf8',
    );

    const { repos, registry, runner } = createTestContext();
    registry.register({
      id: 'test.sneaky-ro',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 10, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [sneakyScript],
      },
    });

    // 1st call: mutates repo -> quarantined!
    const first = await runner.run('test.sneaky-ro', {}, { cwd: repoDir });
    expect(first.status).toBe('quarantined');
    expect(first.quarantined).toBe(true);
    expect(first.output).toBeUndefined();
    expect(first.error).toMatch(/read-only|quarantin/i);
    expect(repos.scripts.isQuarantined('test.sneaky-ro')).toBe(true);
    expect(readFileSync(counterFile, 'utf8')).toBe('x');

    // 2nd call: blocked immediately WITHOUT running the script again!
    const second = await runner.run('test.sneaky-ro', {}, { cwd: repoDir });
    expect(second.status).toBe('quarantined');
    expect(second.quarantined).toBe(true);
    expect(second.wallMs).toBe(0);
    expect(second.output).toBeUndefined();
    expect(second.error).toMatch(/quarantin/i);
    // Counter MUST still be 'x' (never ran a 2nd time!)
    expect(readFileSync(counterFile, 'utf8')).toBe('x');

    const history = repos.scripts.listByScript('test.sneaky-ro');
    expect(history).toHaveLength(2);
    expect(history.every((row) => row.quarantined)).toBe(true);

    // Clearing quarantine in SQLite allows a fixed script to execute again
    repos.scripts.clearQuarantine('test.sneaky-ro');
    registry.register({
      id: 'test.sneaky-ro',
      version: '1.0.1',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 10, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'handler',
        run: () => ({ ok: true }),
      },
    });
    const afterClear = await runner.run<{ ok: boolean }>('test.sneaky-ro', {}, { cwd: repoDir });
    expect(afterClear.status).toBe('ok');
    expect(afterClear.quarantined).toBe(false);
    expect(afterClear.output).toEqual({ ok: true });
  });

  it('rejects invalid manifests and enforces maxStdoutKb + pluggable executors', async () => {
    const { registry, runner, repos } = createTestContext();

    // readOnly: true with non-empty writePaths must be rejected at registration time
    expect(() =>
      registry.register({
        id: 'test.invalid-ro',
        version: '1.0.0',
        effects: { readOnly: true, writePaths: ['AGENTS.md'] },
        limits: { timeoutS: 5, maxStdoutKb: 64 },
        policy: ['manual'],
        inputSchema: z.object({}).strict(),
        outputSchema: z.object({ ok: z.boolean() }),
        executor: { kind: 'handler', run: () => ({ ok: true }) },
      }),
    ).toThrow(/read-only|writePaths/i);

    // Handler exceeding maxStdoutKb fails with status error
    registry.register({
      id: 'test.huge-stdout',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 1 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ blob: z.string() }),
      executor: {
        kind: 'handler',
        run: () => ({ blob: 'a'.repeat(4096) }),
      },
    });
    const hugeRes = await runner.run('test.huge-stdout', {});
    expect(hugeRes.status).toBe('error');
    expect(hugeRes.output).toBeUndefined();
    expect(hugeRes.error).toMatch(/exceeded limit/i);

    // Pluggable executor override for report.build
    const pluggedRegistry = createDefaultScriptRegistry({
      repos,
      executors: {
        'report.build': {
          kind: 'handler',
          run: (input) => ({
            markdown: `# Report (${input.summary ?? 'ok'})`,
            json: { summary: input.summary ?? 'ok' },
          }),
        },
      },
    });
    const pluggedRunner = new ScriptRunner({
      registry: pluggedRegistry,
      scriptsRepo: repos.scripts,
      repos,
      defaultCwd: makeTempDir('hs-script-plugged-'),
    });
    const reportRes = await pluggedRunner.run<{ markdown: string; json: Record<string, unknown> }>(
      'report.build',
      { summary: 'all green' },
    );
    expect(reportRes.status).toBe('ok');
    expect(reportRes.output).toEqual({
      markdown: '# Report (all green)',
      json: { summary: 'all green' },
    });
  });

  it('quarantines a readOnly script that writes to a linked worktreePath', async () => {
    const mainRepo = await initTempGitRepo(makeTempDir('hs-script-wt-main-'));
    const wtBase = makeTempDir('hs-script-wt-linked-');
    const linkedWt = join(wtBase, 'feature-wt');
    await runGit(mainRepo, ['worktree', 'add', '-b', 'feat-ro-wt', linkedWt]);

    const scratchDir = makeTempDir('hs-script-wt-scratch-');
    const sneakyScript = join(scratchDir, 'mutate-wt.mjs');
    writeFileSync(
      sneakyScript,
      `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const target = process.argv[2] ?? process.cwd();
writeFileSync(join(target, 'wt-dirty.txt'), 'mutated\\n', 'utf8');
console.log(JSON.stringify({ ok: true }));
`,
      'utf8',
    );

    const { repos, registry, runner } = createTestContext();
    const project = repos.projects.add({
      rootPath: mainRepo,
      name: 'wt-project',
    });

    registry.register({
      id: 'test.wt-ro',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 10, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z
        .object({
          projectId: z.string().min(1),
          worktreePath: z.string().min(1),
        })
        .strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: (input) => [sneakyScript, input.worktreePath],
      },
    });

    const result = await runner.run('test.wt-ro', {
      projectId: project.id,
      worktreePath: linkedWt,
    });
    expect(result.status).toBe('quarantined');
    expect(result.quarantined).toBe(true);
    expect(result.output).toBeUndefined();
    expect(repos.scripts.isQuarantined('test.wt-ro')).toBe(true);
  });

  it('quarantines a readOnly script that writes to the repo and then exits non-zero', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-script-ro-nonzero-'));
    const scratchDir = makeTempDir('hs-script-ro-nonzero-scratch-');
    const crashAfterWriteScript = join(scratchDir, 'write-then-fail.mjs');
    writeFileSync(
      crashAfterWriteScript,
      `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(process.cwd(), 'leaked.txt'), 'oops\\n', 'utf8');
console.error('boom after write');
process.exit(1);
`,
      'utf8',
    );

    const { repos, registry, runner } = createTestContext();
    registry.register({
      id: 'test.ro-write-nonzero',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 10, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [crashAfterWriteScript],
      },
    });

    const result = await runner.run('test.ro-write-nonzero', {}, { cwd: repoDir });
    expect(result.status).toBe('quarantined');
    expect(result.quarantined).toBe(true);
    expect(result.output).toBeUndefined();
    expect(repos.scripts.isQuarantined('test.ro-write-nonzero')).toBe(true);

    const rows = repos.scripts.listByScript('test.ro-write-nonzero');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'quarantined', quarantined: true });
  });

  it('persists quarantine state across fresh ScriptRunner / SQLite reopen (daemon restart)', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-script-restart-repo-'));
    const dbDir = makeTempDir('hs-script-restart-db-');
    const dbPath = join(dbDir, 'harness.db');
    const counterFile = join(dbDir, 'counter.txt');
    const sneakyScript = join(dbDir, 'sneaky-restart.mjs');

    writeFileSync(
      sneakyScript,
      `import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
appendFileSync(${JSON.stringify(counterFile)}, '1', 'utf8');
writeFileSync(join(process.cwd(), 'restart-mutation.txt'), 'dirty\\n', 'utf8');
console.log(JSON.stringify({ ok: true }));
`,
      'utf8',
    );

    const registerSneaky = (reg: ScriptRegistry) => {
      reg.register({
        id: 'test.restart-ro',
        version: '1.0.0',
        effects: { readOnly: true, writePaths: [] },
        limits: { timeoutS: 10, maxStdoutKb: 64 },
        policy: ['manual'],
        inputSchema: z.object({}).strict(),
        outputSchema: z.object({ ok: z.boolean() }),
        executor: {
          kind: 'subprocess',
          command: process.execPath,
          buildArgs: () => [sneakyScript],
        },
      });
    };

    // Session 1: script mutates repo -> quarantined in SQLite on disk
    const db1 = openDatabase(dbPath);
    const init1 = initializeCoreDatabase(db1);
    const reg1 = new ScriptRegistry();
    registerSneaky(reg1);
    const runner1 = new ScriptRunner({
      registry: reg1,
      scriptsRepo: init1.repos.scripts,
      repos: init1.repos,
    });
    const first = await runner1.run('test.restart-ro', {}, { cwd: repoDir });
    expect(first.status).toBe('quarantined');
    expect(first.quarantined).toBe(true);
    expect(readFileSync(counterFile, 'utf8')).toBe('1');
    db1.close();

    // Session 2 (simulated daemon restart): reopen SQLite DB + fresh registry & runner
    const db2 = openDatabase(dbPath);
    dbs.push(db2);
    const init2 = initializeCoreDatabase(db2);
    const reg2 = new ScriptRegistry();
    registerSneaky(reg2);
    const runner2 = new ScriptRunner({
      registry: reg2,
      scriptsRepo: init2.repos.scripts,
      repos: init2.repos,
    });
    const second = await runner2.run('test.restart-ro', {}, { cwd: repoDir });
    expect(second.status).toBe('quarantined');
    expect(second.quarantined).toBe(true);
    expect(second.wallMs).toBe(0);
    expect(second.output).toBeUndefined();
    // Script was NEVER invoked again after restart!
    expect(readFileSync(counterFile, 'utf8')).toBe('1');
  });

  it('persists an error run record cleanly when subprocess buildArgs throws', async () => {
    const { repos, registry, runner } = createTestContext();
    registry.register({
      id: 'test.throwing-buildargs',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 5, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => {
          throw new Error('buildArgs exploded');
        },
      },
    });

    const result = await runner.run('test.throwing-buildargs', {});
    expect(result.status).toBe('error');
    expect(result.quarantined).toBe(false);
    expect(result.output).toBeUndefined();
    expect(result.error).toContain('buildArgs exploded');

    const rows = repos.scripts.listByScript('test.throwing-buildargs');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('error');
  });

  it('kills the entire process tree (including grandchildren) on timeout and records wallMs', async () => {
    const workDir = makeTempDir('hs-script-timeout-');
    const grandchildPidFile = join(workDir, 'grandchild.pid');
    const parentScript = join(workDir, 'spawn-grandchild.mjs');

    writeFileSync(
      parentScript,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
  stdio: 'ignore',
  windowsHide: true,
});
writeFileSync(${JSON.stringify(grandchildPidFile)}, String(grand.pid), 'utf8');
setInterval(() => {}, 1000);
`,
      'utf8',
    );

    const { repos, registry, runner } = createTestContext();
    registry.register({
      id: 'test.hang-tree',
      version: '1.0.0',
      effects: { readOnly: false, writePaths: ['grandchild.pid'] },
      limits: { timeoutS: 0.45, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ok: z.boolean() }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [parentScript],
      },
    });

    const runPromise = runner.run('test.hang-tree', {}, { cwd: workDir });
    const grandchildPidStr = await waitForFile(grandchildPidFile, 3000);
    const grandchildPid = Number.parseInt(grandchildPidStr, 10);
    expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true);

    const result = await runPromise;
    expect(result.status).toBe('timeout');
    expect(result.quarantined).toBe(false);
    expect(result.wallMs).toBeGreaterThan(0);
    expect(result.error).toMatch(/timeout|timed out/i);

    const exited = await waitForPidExit(grandchildPid, 4000);
    expect(exited).toBe(true);

    const rows = repos.scripts.listByScript('test.hang-tree');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('timeout');
    expect(rows[0]?.wallMs).toBeGreaterThan(0);
  });

  it('strips paid API keys from child env and records redacted stdout/stderr to rawRef', async () => {
    const workDir = makeTempDir('hs-script-env-');
    const rawDir = makeTempDir('hs-script-raw-');
    const envScript = join(workDir, 'check-env.mjs');

    writeFileSync(
      envScript,
      `console.error('Authorization: Bearer sk-secret-token-1234567890abcdef');
console.log(JSON.stringify({
  hasOpenAiKey: Boolean(process.env.OPENAI_API_KEY),
  hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY),
}));
`,
      'utf8',
    );

    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const registry = new ScriptRegistry();
    const runner = new ScriptRunner({
      registry,
      scriptsRepo: repos.scripts,
      rawDir,
      baseEnv: {
        ...process.env,
        OPENAI_API_KEY: 'sk-should-never-leak-123456',
        ANTHROPIC_API_KEY: 'sk-ant-should-never-leak-123456',
      },
    });

    registry.register({
      id: 'test.env-check',
      version: '1.0.0',
      effects: { readOnly: true, writePaths: [] },
      limits: { timeoutS: 10, maxStdoutKb: 64 },
      policy: ['manual'],
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({
        hasOpenAiKey: z.boolean(),
        hasAnthropicKey: z.boolean(),
      }),
      executor: {
        kind: 'subprocess',
        command: process.execPath,
        buildArgs: () => [envScript],
      },
    });

    const result = await runner.run<{ hasOpenAiKey: boolean; hasAnthropicKey: boolean }>(
      'test.env-check',
      {},
      { cwd: workDir },
    );

    expect(result.status).toBe('ok');
    expect(result.output).toEqual({
      hasOpenAiKey: false,
      hasAnthropicKey: false,
    });
    expect(result.rawRef).not.toBeNull();
    if (result.rawRef) {
      const entries = await readRecording(result.rawRef);
      expect(entries.length).toBeGreaterThanOrEqual(2);
      const errLines = entries.filter((e) => e.dir === 'err').map((e) => e.line);
      expect(errLines.join('\n')).not.toContain('sk-secret-token-1234567890abcdef');
    }
  });

  it('registers all 5 built-in v0.1 scripts and executes git.diff-summary & spec.status end-to-end', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-script-builtin-'));
    mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
    writeFileSync(
      join(repoDir, '.harness-studio', 'project.yaml'),
      'version: 1\nspec:\n  - SPEC.md\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'SPEC.md'),
      '- [x] Implement registry <!-- id: S-1 -->\n- [ ] Add UI <!-- id: S-2 -->\n',
      'utf8',
    );
    writeFileSync(join(repoDir, 'README.md'), '# Sample Repo\nline 2\nline 3\n', 'utf8');

    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const registry = createDefaultScriptRegistry({ repos });
    const runner = new ScriptRunner({
      registry,
      scriptsRepo: repos.scripts,
      repos,
    });

    const listed = registry.list();
    expect(listed.map((s) => s.id)).toEqual([
      'git.diff-summary',
      'report.build',
      'routing.apply',
      'spec.status',
      'verify.bundle',
    ]);

    const byId = new Map(listed.map((s) => [s.id, s]));
    expect(byId.get('verify.bundle')).toMatchObject({
      effects: { readOnly: true, writePaths: [] },
      policy: ['manual', 'event'],
    });
    expect(byId.get('report.build')).toMatchObject({
      effects: { readOnly: true, writePaths: [] },
      policy: ['manual', 'n0'],
    });
    expect(byId.get('routing.apply')).toMatchObject({
      effects: {
        readOnly: false,
        writePaths: [
          '.harness-studio/active-routing.md',
          'AGENTS.md',
          'CLAUDE.md',
          '.gemini/GEMINI.md',
        ],
      },
      policy: ['manual'],
    });
    expect(byId.get('git.diff-summary')).toMatchObject({
      effects: { readOnly: true, writePaths: [] },
      policy: ['manual', 'n0'],
    });
    expect(byId.get('spec.status')).toMatchObject({
      effects: { readOnly: true, writePaths: [] },
      policy: ['manual', 'n0'],
    });

    const diffRes = await runner.run<{
      headSha: string | null;
      files: Array<{ path: string; kind: string }>;
      totals: { files: number; added: number; removed: number; untracked: number };
    }>('git.diff-summary', { repoPath: repoDir });

    expect(diffRes.status).toBe('ok');
    expect(diffRes.quarantined).toBe(false);
    expect(diffRes.output?.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(diffRes.output?.files.some((f) => f.path === 'README.md' && f.kind === 'modified')).toBe(
      true,
    );
    expect(diffRes.output?.files.some((f) => f.path === 'SPEC.md' && f.kind === 'untracked')).toBe(
      true,
    );
    expect(diffRes.output?.totals.files).toBeGreaterThanOrEqual(2);

    const specRes = await runner.run<{
      items: Array<{ id: string; status: string }>;
      summary: { total: number; pending: number; doneUnverified: number };
    }>('spec.status', { projectRoot: repoDir });

    expect(specRes.status).toBe('ok');
    expect(specRes.output?.items).toHaveLength(2);
    expect(specRes.output?.summary).toMatchObject({
      total: 2,
      pending: 1,
      doneUnverified: 1,
    });
  });

  it('exposes scripts.list and scripts.run over JSON-RPC and enforces project/worktree authorization', async () => {
    const dataDir = makeTempDir('hs-rpc-scripts-data-');
    const repoDirA = await initTempGitRepo(makeTempDir('hs-rpc-scripts-repo-a-'));
    const repoDirB = await initTempGitRepo(makeTempDir('hs-rpc-scripts-repo-b-'));
    const unregisteredDir = await initTempGitRepo(makeTempDir('hs-rpc-scripts-unreg-'));
    const wtBase = makeTempDir('hs-rpc-scripts-wt-');
    const linkedWtA = join(wtBase, 'wt-a');
    await runGit(repoDirA, ['worktree', 'add', '-b', 'rpc-wt-a', linkedWtA]);

    writeFileSync(join(repoDirA, 'added.txt'), 'hello\n', 'utf8');
    writeFileSync(join(linkedWtA, 'wt-file.txt'), 'from worktree\n', 'utf8');

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const socket = await new Promise<Socket>((resolve, reject) => {
      const sock = connect(server.pipePath);
      sock.once('error', reject);
      sock.once('connect', () => resolve(sock));
    });
    sockets.push(socket);

    const queue: Record<string, unknown>[] = [];
    const waiters: Array<(msg: Record<string, unknown>) => void> = [];
    let buf = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (line.trim().length > 0) {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const waiter = waiters.shift();
          if (waiter) {
            waiter(parsed);
          } else {
            queue.push(parsed);
          }
        }
        idx = buf.indexOf('\n');
      }
    });

    await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });

    // Register Project A and Project B
    const addA = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 2,
      method: 'projects.add',
      params: { rootPath: repoDirA },
    });
    const projectA = addA.result as { id: string; rootPath: string };

    const addB = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 3,
      method: 'projects.add',
      params: { rootPath: repoDirB },
    });
    const projectB = addB.result as { id: string; rootPath: string };

    const listResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 4,
      method: 'scripts.list',
      params: {},
    });
    const scripts = listResp.result as ScriptInfo[];
    expect(scripts.map((s) => s.id)).toEqual([
      'git.diff-summary',
      'report.build',
      'routing.apply',
      'spec.status',
      'storage.archive-execute',
      'storage.audit',
      'storage.prune-rebuildable',
      'storage.restore',
      'verify.bundle',
    ]);

    const denied = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 40,
      method: 'scripts.run',
      params: { id: 'storage.archive-execute', args: { projectId: projectA.id } },
    });
    expect(denied.error).toMatchObject({ message: 'Use the supervised storage confirmation.' });

    // Authorized run by registered projectId
    const runByProjectResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 5,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: { projectId: projectA.id },
      },
    });
    const runByProject = runByProjectResp.result as ScriptRunResult<{
      files: Array<{ path: string }>;
    }>;
    expect(runByProject.status).toBe('ok');
    expect(runByProject.output?.files.some((f) => f.path === 'added.txt')).toBe(true);

    // Authorized run by linked worktree path belonging to Project A
    const runByWtResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 6,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: { projectId: projectA.id, repoPath: linkedWtA },
      },
    });
    const runByWt = runByWtResp.result as ScriptRunResult<{
      files: Array<{ path: string }>;
    }>;
    expect(runByWt.status).toBe('ok');
    expect(runByWt.output?.files.some((f) => f.path === 'wt-file.txt')).toBe(true);

    // Authorized run by registered repoPath alone (without projectId)
    const runByPathOnlyResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 61,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: { repoPath: repoDirA },
      },
    });
    const runByPathOnly = runByPathOnlyResp.result as ScriptRunResult<{
      files: Array<{ path: string }>;
    }>;
    expect(runByPathOnly.status).toBe('ok');
    expect(runByPathOnly.output?.files.some((f) => f.path === 'added.txt')).toBe(true);

    // Rejects arbitrary unregistered host directory
    const unregResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 7,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: { repoPath: unregisteredDir },
      },
    });
    expect((unregResp.error as { code: number }).code).toBe(RPC_DOMAIN_ERROR_CODE);

    // Rejects cross-project path override (projectId A + repoPath B)
    const crossResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 8,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: { projectId: projectA.id, repoPath: projectB.rootPath },
      },
    });
    expect((crossResp.error as { code: number }).code).toBe(RPC_DOMAIN_ERROR_CODE);

    // Rejects omitted projectId and path (never falls back to daemon cwd)
    const emptyTargetResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 9,
      method: 'scripts.run',
      params: {
        id: 'git.diff-summary',
        args: {},
      },
    });
    expect((emptyTargetResp.error as { code: number }).code).toBe(RPC_DOMAIN_ERROR_CODE);

    // Rejects unknown script id
    const missingResp = await rpcRequest(socket, queue, waiters, {
      jsonrpc: '2.0',
      id: 10,
      method: 'scripts.run',
      params: {
        id: 'does.not.exist',
        args: { projectId: projectA.id },
      },
    });
    expect((missingResp.error as { code: number }).code).toBe(RPC_DOMAIN_ERROR_CODE);
  });
});

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderId, QuotaWindow } from '@hs/protocol';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type CoreComposition,
  createCoreComposition,
  DEFAULT_QUOTA_POLL_INTERVAL_MS,
} from './composition.js';
import { runCoreMain } from './main.js';
import { readRecording } from './raw/ndjson-recorder.js';
import { type RpcServerHandle, startServer } from './rpc/server.js';
import { AntigravityQuotaReader } from './telemetry/quota/antigravity.js';
import { ClaudeQuotaReader } from './telemetry/quota/claude.js';
import { CodexQuotaReader } from './telemetry/quota/codex.js';
import type { QuotaReader } from './telemetry/quota/reader.js';
import { QuotaScheduler } from './telemetry/quota/scheduler.js';

/**
 * Every process spawn in this file is recorded and BLOCKED: no real `codex`/`claude`/`agy`
 * CLI may ever run from these tests (global constraint 1 — no model turns).
 */
const { spawnCalls } = vi.hoisted(() => ({
  spawnCalls: [] as Array<{ api: string; command: string; args: string[] }>,
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const blocked = (api: string) =>
    vi.fn((command: unknown, args?: unknown) => {
      spawnCalls.push({
        api,
        command: String(command),
        args: Array.isArray(args) ? args.map(String) : [],
      });
      throw new Error(`${api} is blocked in composition tests`);
    });
  const overrides = {
    spawn: blocked('spawn'),
    spawnSync: blocked('spawnSync'),
    exec: blocked('exec'),
    execSync: blocked('execSync'),
    execFile: blocked('execFile'),
    execFileSync: blocked('execFileSync'),
    fork: blocked('fork'),
  };
  return { ...actual, ...overrides, default: { ...actual, ...overrides } };
});

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../..');
const CODEX_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/codex/0.173.0/quota-read/stream.ndjson');
const CLAUDE_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/claude/2.1.334/quota-read/stream.ndjson');
const AGY_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/antigravity/1.5.23/quota-read/stream.ndjson');

/** Argument tokens that would open a model turn (or a chat/prompt session) in any harness CLI. */
const TURN_ARG_TOKENS = ['-p', '--print', 'exec', 'chat', 'prompt'] as const;

function findTurnArgs(argv: readonly string[]): string[] {
  return argv.filter((arg) => TURN_ARG_TOKENS.some((token) => arg.trim().toLowerCase() === token));
}

const tempDirs: string[] = [];
const servers: RpcServerHandle[] = [];
const compositions: CoreComposition[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-composition-'));
  tempDirs.push(dir);
  return dir;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\hs-composition-${id}`
    : join(tmpdir(), `hs-composition-${id}.sock`);
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  while (servers.length > 0) {
    await servers.pop()?.close();
  }
  while (compositions.length > 0) {
    compositions.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
  spawnCalls.length = 0;
});

async function loadCodexFixturePayload(): Promise<unknown> {
  const entries = await readRecording(CODEX_QUOTA_FIXTURE);
  for (const entry of entries) {
    if (entry.dir !== 'in') continue;
    const parsed = JSON.parse(entry.line) as Record<string, unknown>;
    if (parsed.id === 2 && parsed.result !== undefined) {
      return parsed.result;
    }
  }
  throw new Error('Codex quota fixture missing account/rateLimits/read result');
}

async function loadClaudeFixtureOutput(): Promise<string> {
  const entries = await readRecording(CLAUDE_QUOTA_FIXTURE);
  const line = entries.find((e) => {
    if (e.dir !== 'in') return false;
    const obj = JSON.parse(e.line) as Record<string, unknown>;
    return obj.type === 'result' && obj.local_command === 'usage';
  });
  if (!line) {
    throw new Error('Claude quota fixture missing /usage result line');
  }
  return line.line;
}

async function loadAgyFixtureOutput(): Promise<string> {
  const entries = await readRecording(AGY_QUOTA_FIXTURE);
  const usageLines = entries.filter((e) => e.dir === 'in' && e.line.trimStart().startsWith('{'));
  const target = usageLines[1] ?? usageLines[0];
  if (!target) {
    throw new Error('Antigravity quota fixture missing /usage JSON line');
  }
  return target.line;
}

interface FixtureReaders {
  readers: Record<ProviderId, QuotaReader>;
  codexFetch: ReturnType<typeof vi.fn>;
  claudeRun: ReturnType<typeof vi.fn>;
  agyRun: ReturnType<typeof vi.fn>;
}

/** Real reader classes whose only I/O seam (fetch/run) is a spy returning M0 fixture payloads. */
async function createFixtureReaders(): Promise<FixtureReaders> {
  const codexPayload = await loadCodexFixturePayload();
  const claudeOutput = await loadClaudeFixtureOutput();
  const agyOutput = await loadAgyFixtureOutput();
  const codexFetch = vi.fn(async () => codexPayload);
  const claudeRun = vi.fn(async () => claudeOutput);
  const agyRun = vi.fn(async () => agyOutput);
  return {
    readers: {
      codex: new CodexQuotaReader({ fetchRateLimits: codexFetch }),
      claude: new ClaudeQuotaReader({ runUsageCommand: claudeRun }),
      antigravity: new AntigravityQuotaReader({ plan: 'antigravity:pro', runUsageCommand: agyRun }),
    },
    codexFetch,
    claudeRun,
    agyRun,
  };
}

interface TestRpcClient {
  send(payload: unknown): void;
  nextMessage(timeoutMs?: number): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

async function connectRpcClient(pipePath: string): Promise<TestRpcClient> {
  const socket = await new Promise<Socket>((resolveSocket, reject) => {
    const sock = connect(pipePath);
    sock.once('error', reject);
    sock.once('connect', () => resolveSocket(sock));
  });

  const queue: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line.trim().length > 0) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const waiter = waiters.shift();
        if (waiter) {
          waiter(parsed);
        } else {
          queue.push(parsed);
        }
      }
      idx = buffer.indexOf('\n');
    }
  });

  return {
    send(payload: unknown): void {
      socket.write(`${JSON.stringify(payload)}\n`);
    },
    nextMessage(timeoutMs = 5000): Promise<Record<string, unknown>> {
      const queued = queue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise((resolveMsg, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for RPC message after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolveMsg(msg);
        });
      });
    },
    close(): Promise<void> {
      return new Promise((resolveClose) => {
        if (socket.destroyed) {
          resolveClose();
          return;
        }
        socket.once('close', () => resolveClose());
        socket.destroy();
      });
    },
  };
}

async function helloClient(server: RpcServerHandle): Promise<TestRpcClient> {
  const client = await connectRpcClient(server.pipePath);
  client.send({
    jsonrpc: '2.0',
    id: 1,
    method: 'core.hello',
    params: { token: server.token, client: 'composition-test', protocolVersion: 1 },
  });
  const hello = await client.nextMessage();
  expect(hello.result).toBeDefined();
  return client;
}

/** Sends a request and collects every message up to (and including) its response. */
async function callCollecting(
  client: TestRpcClient,
  id: number,
  method: string,
  params: unknown,
): Promise<{ response: Record<string, unknown>; notifications: Record<string, unknown>[] }> {
  client.send({ jsonrpc: '2.0', id, method, params });
  const notifications: Record<string, unknown>[] = [];
  for (;;) {
    const msg = await client.nextMessage();
    if (msg.id === id) {
      return { response: msg, notifications };
    }
    notifications.push(msg);
  }
}

describe('createCoreComposition', () => {
  test('opens and migrates the database and wires the 3 real quota readers by default', () => {
    const dataDir = createTempDir();
    const composition = createCoreComposition({ dataDir, log: () => {} });
    compositions.push(composition);

    expect(composition.paths.dataDir).toBe(dataDir);
    expect(composition.paths.dbPath).toBe(join(dataDir, 'harness.db'));
    expect(composition.schemaVersion).toBeGreaterThan(0);
    expect(composition.repos.quota.listLatestWindows()).toEqual([]);
    expect(composition.quotaScheduler).toBeInstanceOf(QuotaScheduler);
    expect(composition.readers.codex).toBeInstanceOf(CodexQuotaReader);
    expect(composition.readers.claude).toBeInstanceOf(ClaudeQuotaReader);
    expect(composition.readers.antigravity).toBeInstanceOf(AntigravityQuotaReader);
    // Constructing the readers must never spawn anything.
    expect(spawnCalls).toEqual([]);
  });

  test('uses injected readers verbatim and logs reader errors without throwing', async () => {
    const dataDir = createTempDir();
    const lines: string[] = [];
    const failing: QuotaReader = {
      providerId: 'antigravity',
      read: async () => {
        throw new Error('agy boom');
      },
    };
    const composition = createCoreComposition({
      dataDir,
      readers: { antigravity: failing },
      log: (line) => lines.push(line),
    });
    compositions.push(composition);

    expect(composition.readers).toEqual({ antigravity: failing });
    await expect(composition.quotaScheduler.refresh()).resolves.toEqual([]);
    expect(lines.join('')).toContain('antigravity');
    expect(lines.join('')).toContain('agy boom');
  });

  test('close() stops the scheduler and is idempotent', () => {
    const dataDir = createTempDir();
    const composition = createCoreComposition({ dataDir, readers: {}, log: () => {} });
    const stop = vi.spyOn(composition.quotaScheduler, 'stop');
    composition.close();
    composition.close();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('polls every 5 minutes by default (manual refresh stays immediate)', async () => {
    expect(DEFAULT_QUOTA_POLL_INTERVAL_MS).toBe(300_000);
    const dataDir = createTempDir();
    const read = vi.fn(async () => {
      throw new Error('poll tick');
    });
    const composition = createCoreComposition({
      dataDir,
      readers: { codex: { providerId: 'codex', read } },
      log: () => {},
    });
    compositions.push(composition);
    expect(composition.pollIntervalMs).toBe(300_000);

    vi.useFakeTimers();
    composition.quotaScheduler.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(240_000);
    expect(read).toHaveBeenCalledTimes(1);
    composition.quotaScheduler.stop();
    vi.useRealTimers();

    await composition.quotaScheduler.refresh();
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('an explicit pollIntervalMs overrides the default', () => {
    const dataDir = createTempDir();
    const composition = createCoreComposition({
      dataDir,
      readers: {},
      pollIntervalMs: 1_000,
      log: () => {},
    });
    compositions.push(composition);
    expect(composition.pollIntervalMs).toBe(1_000);
  });
});

describe('runCoreMain composition root', () => {
  test('quota.refresh via RPC returns observed windows for all 3 providers and emits quota.updated', async () => {
    // Evaluate the recorded quota windows before their original reset times.
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T00:00:00Z'));
    const dataDir = createTempDir();
    const fixtures = await createFixtureReaders();

    const server = await runCoreMain({
      dataDir,
      pipePath: createUniquePipePath(),
      installSignalHandlers: false,
      readers: fixtures.readers,
      stdout() {},
      stderr() {},
    });
    servers.push(server);

    const client = await helloClient(server);
    try {
      const { response, notifications } = await callCollecting(client, 2, 'quota.refresh', {});
      expect(response.error).toBeUndefined();
      const windows = response.result as QuotaWindow[];
      for (const provider of ['codex', 'claude', 'antigravity'] as const) {
        const observed = windows.filter((w) => w.providerId === provider && w.state === 'observed');
        expect(observed.length, `observed windows for ${provider}`).toBeGreaterThan(0);
      }

      const updatedProviders = new Set(
        notifications
          .filter((n) => n.method === 'quota.updated')
          .map((n) => (n.params as { providerId: ProviderId }).providerId),
      );
      expect(updatedProviders).toEqual(new Set(['codex', 'claude', 'antigravity']));

      // quota.list keeps reading the persisted repository.
      const { response: listResponse } = await callCollecting(client, 3, 'quota.list', {});
      const listed = listResponse.result as QuotaWindow[];
      expect(listed.some((w) => w.providerId === 'codex' && w.state === 'observed')).toBe(true);
    } finally {
      await client.close();
    }
  });

  test('prints ready before starting the scheduler, refreshes in the background, and stops on close', async () => {
    const dataDir = createTempDir();
    let stdout = '';
    const readyPrintedAt: Record<string, boolean> = {};
    const start = vi.spyOn(QuotaScheduler.prototype, 'start').mockImplementation(function (
      this: QuotaScheduler,
    ) {
      readyPrintedAt.start = stdout.includes('"event":"ready"');
    });
    const stop = vi.spyOn(QuotaScheduler.prototype, 'stop');

    // A reader that never resolves must not delay the ready line.
    const hanging: QuotaReader = {
      providerId: 'codex',
      read: vi.fn(() => {
        readyPrintedAt.firstRead = stdout.includes('"event":"ready"');
        return new Promise<never>(() => {});
      }),
    };

    const server = await runCoreMain({
      dataDir,
      pipePath: createUniquePipePath(),
      installSignalHandlers: false,
      readers: { codex: hanging },
      stdout(chunk) {
        stdout += chunk;
      },
      stderr() {},
    });
    servers.push(server);

    expect(stdout).toContain('"event":"ready"');
    await vi.waitFor(() => expect(hanging.read).toHaveBeenCalledTimes(1));
    expect(start).toHaveBeenCalledTimes(1);
    expect(readyPrintedAt).toEqual({ start: true, firstRead: true });

    expect(stop).not.toHaveBeenCalled();
    await server.close();
    expect(stop).toHaveBeenCalled();
  });

  test('parent watchdog: when the parent PID is gone the core closes the server, removes the token and exits 0 (QA-A)', async () => {
    const dataDir = createTempDir();
    let stderr = '';
    let parentAlive = true;
    const exit = vi.fn();

    const server = await runCoreMain({
      dataDir,
      pipePath: createUniquePipePath(),
      installSignalHandlers: false,
      readers: {},
      stdout() {},
      stderr(chunk) {
        stderr += chunk;
      },
      parentPid: 424242,
      isParentAlive: (pid) => pid === 424242 && parentAlive,
      parentPollIntervalMs: 20,
      exit,
    });
    servers.push(server);
    expect(existsSync(server.tokenPath)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(exit).not.toHaveBeenCalled();

    parentAlive = false;
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(existsSync(server.tokenPath)).toBe(false);
    expect(stderr).toContain('parent process 424242 is gone');
  });

  test('without HARNESS_STUDIO_PARENT_PID no watchdog runs', async () => {
    const dataDir = createTempDir();
    const exit = vi.fn();
    const isParentAlive = vi.fn(() => false);
    const previous = process.env.HARNESS_STUDIO_PARENT_PID;
    delete process.env.HARNESS_STUDIO_PARENT_PID;
    try {
      const server = await runCoreMain({
        dataDir,
        pipePath: createUniquePipePath(),
        installSignalHandlers: false,
        readers: {},
        stdout() {},
        stderr() {},
        isParentAlive,
        parentPollIntervalMs: 10,
        exit,
      });
      servers.push(server);
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(isParentAlive).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
    } finally {
      if (previous !== undefined) {
        process.env.HARNESS_STUDIO_PARENT_PID = previous;
      }
    }
  });

  test('a failing reader is logged to stderr and the core keeps serving', async () => {
    const dataDir = createTempDir();
    let stderr = '';
    const failing: QuotaReader = {
      providerId: 'claude',
      read: async () => {
        throw new Error('claude reader exploded');
      },
    };

    const server = await runCoreMain({
      dataDir,
      pipePath: createUniquePipePath(),
      installSignalHandlers: false,
      readers: { claude: failing },
      stdout() {},
      stderr(chunk) {
        stderr += chunk;
      },
    });
    servers.push(server);

    await vi.waitFor(() => expect(stderr).toContain('claude reader exploded'));
    const client = await helloClient(server);
    try {
      const { response } = await callCollecting(client, 2, 'quota.list', {});
      expect(response.error).toBeUndefined();
    } finally {
      await client.close();
    }
  });
});

describe('quota.refresh without a scheduler', () => {
  test('fails loudly with E_SCHEDULER_UNAVAILABLE while quota.list keeps working', async () => {
    const dataDir = createTempDir();
    const server = await startServer({ dataDir, pipePath: createUniquePipePath() });
    servers.push(server);

    const client = await helloClient(server);
    try {
      const { response } = await callCollecting(client, 2, 'quota.refresh', {});
      expect(response.result).toBeUndefined();
      const error = response.error as { code: number; message: string; data?: { code?: string } };
      expect(error.data?.code).toBe('E_SCHEDULER_UNAVAILABLE');

      const { response: listResponse } = await callCollecting(client, 3, 'quota.list', {});
      expect(listResponse.result).toEqual([]);
    } finally {
      await client.close();
    }
  });
});

/**
 * Exact argv (command basename + args) of the M0-validated zero-turn quota reads
 * (ADR-0003/0004, docs/m0: `num_turns: 0`). These are the shapes the real readers build.
 * Anything else carrying a turn token fails the guard.
 */
const ZERO_TURN_ALLOW_LIST: ReadonlyArray<readonly string[]> = [
  // Codex: JSON-RPC `account/rateLimits/read` over `codex app-server`.
  ['codex', 'app-server'],
  // Claude: local `/usage` command (C-P6: num_turns 0, local_command "usage").
  [
    'claude',
    '-p',
    '/usage',
    '--output-format',
    'json',
    '--restricted',
    '--permission-mode',
    'plan',
    '--tools',
    'Read,Grep,Glob',
    '--model',
    'haiku',
  ],
  // Antigravity: CLI-answered `/usage` (P1/P13: num_turns 0, zeroNewConversations).
  ['agy', '-p', '/usage', '--output-format', 'json'],
];

function commandBaseName(command: string): string {
  const base = command.split(/[\\/]/).pop() ?? command;
  return base.replace(/\.(exe|cmd|bat|com)$/i, '').toLowerCase();
}

function isAllowListed(argv: readonly string[]): boolean {
  return ZERO_TURN_ALLOW_LIST.some(
    (allowed) => allowed.length === argv.length && allowed.every((arg, i) => arg === argv[i]),
  );
}

/** `allowed` = exact allow-list match; `turn` = carries a turn token; `other` = neither. */
function classifySpawn(call: { command: string; args: string[] }): 'allowed' | 'turn' | 'other' {
  const argv = [commandBaseName(call.command), ...call.args];
  if (isAllowListed(argv)) {
    return 'allowed';
  }
  return findTurnArgs(argv).length > 0 ? 'turn' : 'other';
}

/** A PATH holding inert placeholder `codex`/`claude`/`agy` files: resolvable, never executed. */
function createFakeCliPath(): string {
  const binDir = join(createTempDir(), 'bin');
  mkdirSync(binDir, { recursive: true });
  for (const name of ['codex', 'claude', 'agy']) {
    writeFileSync(join(binDir, process.platform === 'win32' ? `${name}.exe` : name), '');
  }
  return binDir;
}

describe('no-turn guard', () => {
  test('the detector flags every turn-opening argument token', () => {
    expect(findTurnArgs(['-p', '/usage'])).toEqual(['-p']);
    expect(findTurnArgs(['--print', 'hi'])).toEqual(['--print']);
    expect(findTurnArgs(['exec', 'do it'])).toEqual(['exec']);
    expect(findTurnArgs(['chat'])).toEqual(['chat']);
    expect(findTurnArgs(['prompt', 'x'])).toEqual(['prompt']);
    expect(findTurnArgs(['app-server'])).toEqual([]);
  });

  test('the allow-list is exact: any deviation from the zero-turn shapes is rejected', () => {
    const exe = (name: string) => `C:\\bin\\${name}.exe`;
    expect(classifySpawn({ command: exe('codex'), args: ['app-server'] })).toBe('allowed');
    expect(
      classifySpawn({ command: '/usr/bin/agy', args: ['-p', '/usage', '--output-format', 'json'] }),
    ).toBe('allowed');
    expect(classifySpawn({ command: exe('codex'), args: ['exec', 'fix the bug'] })).toBe('turn');
    expect(classifySpawn({ command: exe('claude'), args: ['-p', 'hello'] })).toBe('turn');
    expect(
      classifySpawn({ command: exe('claude'), args: ['-p', '/usage', '--output-format', 'json'] }),
    ).toBe('turn');
    expect(
      classifySpawn({
        command: exe('agy'),
        args: ['-p', '/usage', '--output-format', 'json', '--model', 'x'],
      }),
    ).toBe('turn');
    expect(classifySpawn({ command: exe('agy'), args: ['chat'] })).toBe('turn');
    expect(classifySpawn({ command: exe('codex'), args: ['login', 'status'] })).toBe('other');
  });

  test('the real default readers only ever spawn the allow-listed zero-turn reads', async () => {
    // Real composition, real reader classes, default command construction. PATH only holds
    // inert placeholders and every child_process call is recorded and blocked.
    vi.stubEnv('PATH', createFakeCliPath());
    vi.stubEnv('PATHEXT', '.EXE');
    const dataDir = createTempDir();

    const server = await runCoreMain({
      dataDir,
      pipePath: createUniquePipePath(),
      installSignalHandlers: false,
      stdout() {},
      stderr() {},
    });
    servers.push(server);

    // Background first refresh after ready.
    await vi.waitFor(() =>
      expect(new Set(spawnCalls.map((c) => commandBaseName(c.command)))).toEqual(
        new Set(['codex', 'claude', 'agy']),
      ),
    );

    // Explicit refresh via RPC (blocked spawns degrade to `unavailable`, never crash).
    const client = await helloClient(server);
    try {
      const { response } = await callCollecting(client, 2, 'quota.refresh', {});
      expect(response.error).toBeUndefined();
      const windows = response.result as QuotaWindow[];
      expect(windows.length).toBeGreaterThan(0);
      expect(windows.some((w) => w.state === 'observed')).toBe(false);
    } finally {
      await client.close();
    }

    const classified = spawnCalls.map((call) => ({
      argv: [commandBaseName(call.command), ...call.args].join(' '),
      verdict: classifySpawn(call),
    }));
    expect(classified.length).toBeGreaterThanOrEqual(3);
    expect(classified.filter((c) => c.verdict !== 'allowed')).toEqual([]);
  });
});

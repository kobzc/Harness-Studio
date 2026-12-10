import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type QuotaWindow, QuotaWindowSchema } from '@hs/protocol';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { migrate } from '../../db/migrate.js';
import { QuotaRepo } from '../../db/repos/quota.js';
import { type DatabaseHandle, openDatabase } from '../../db/sqlite.js';
import { JsonlPeer } from '../../proc/jsonl-peer.js';
import { readRecording } from '../../raw/ndjson-recorder.js';
import { type RpcServerHandle, startServer } from '../../rpc/server.js';
import { AntigravityQuotaReader } from './antigravity.js';
import { ClaudeQuotaReader } from './claude.js';
import { CodexQuotaReader } from './codex.js';
import { QuotaScheduler, type QuotaUpdatedPayload } from './scheduler.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../../../..');
const CODEX_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/codex/0.173.0/quota-read/stream.ndjson');
const CLAUDE_SINGLE_TURN_FIXTURE = join(
  REPO_ROOT,
  'fixtures/claude/2.1.334/single-turn/stream.ndjson',
);

const tempDirs: string[] = [];
const handles: DatabaseHandle[] = [];
const servers: RpcServerHandle[] = [];
const schedulers: QuotaScheduler[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-quota-sched-'));
  tempDirs.push(dir);
  return dir;
}

function createTestRepo(): { repo: QuotaRepo; db: DatabaseHandle; rawDir: string } {
  const dir = createTempDir();
  const db = openDatabase(join(dir, 'test.db'));
  migrate(db);
  handles.push(db);
  return { repo: new QuotaRepo(db), db, rawDir: join(dir, 'raw') };
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\hs-quota-rpc-${id}`
    : join(tmpdir(), `hs-quota-rpc-${id}.sock`);
}

async function connectRpcClient(pipePath: string): Promise<{
  send(payload: unknown): void;
  nextMessage(timeoutMs?: number): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}> {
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
    nextMessage(timeoutMs = 3000): Promise<Record<string, unknown>> {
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

afterEach(async () => {
  vi.useRealTimers();
  while (schedulers.length > 0) {
    schedulers.pop()?.stop();
  }
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) {
      await server.close();
    }
  }
  while (handles.length > 0) {
    handles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('telemetry/quota/scheduler', () => {
  test('persists refreshed windows to QuotaRepo and preserves lastValid on subsequent failure', async () => {
    const { repo, rawDir } = createTestRepo();
    let codexFail = false;

    const codexReader = new CodexQuotaReader({
      rawDir,
      fetchRateLimits: async () => {
        if (codexFail) {
          throw new Error('codex offline');
        }
        return {
          rateLimits: {
            limitId: 'codex',
            planType: 'plus',
            primary: { usedPercent: 19, windowDurationMins: 300, resetsAt: 1796437304 },
            secondary: { usedPercent: 52, windowDurationMins: 10080, resetsAt: 1796900458 },
          },
        };
      },
    });

    const events: QuotaUpdatedPayload[] = [];
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: { codex: codexReader },
      planByProvider: { codex: 'codex:plus' },
      rawDir,
      onUpdated: (payload) => events.push(payload),
    });
    schedulers.push(scheduler);

    const okWindows = await scheduler.refresh('codex');
    expect(okWindows).toHaveLength(2);
    expect(events).toHaveLength(1);
    expect(events[0]?.providerId).toBe('codex');

    // Now fail the reader -> persisted unavailable snapshot keeps usedPct: null + lastValid from SQLite
    codexFail = true;
    const failedWindows = await scheduler.refresh('codex');
    expect(failedWindows).toHaveLength(2);
    for (const w of failedWindows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
      expect(w.lastValid).not.toBeNull();
    }

    const fromDb = scheduler.list('codex');
    expect(fromDb.find((w) => w.window === '5h')?.usedPct).toBeNull();
    expect(fromDb.find((w) => w.window === '5h')?.lastValid?.usedPct).toBe(19);
    expect(fromDb.find((w) => w.window === '7d')?.usedPct).toBeNull();
    expect(fromDb.find((w) => w.window === '7d')?.lastValid?.usedPct).toBe(52);
  });

  test('refresh() without provider coordinates Codex, Antigravity, and Claude readers together', async () => {
    const { repo, rawDir } = createTestRepo();
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {
        codex: new CodexQuotaReader({
          fetchRateLimits: async () => ({
            rateLimits: {
              limitId: 'codex',
              planType: 'pro',
              primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1796437304 },
              secondary: { usedPercent: 25, windowDurationMins: 10080, resetsAt: 1796900458 },
            },
          }),
        }),
        antigravity: new AntigravityQuotaReader({
          plan: 'antigravity:plus',
          runUsageCommand: async () =>
            JSON.stringify({
              status: 'SUCCESS',
              command: {
                name: 'usage',
                data: {
                  groups: [
                    {
                      name: 'Gemini Models',
                      buckets: [
                        {
                          id: 'gemini-5h',
                          window: '5h',
                          remaining_fraction: 0.9,
                          reset_time: '2026-12-05T02:00:00Z',
                        },
                        {
                          id: 'gemini-weekly',
                          window: 'weekly',
                          remaining_fraction: 0.6,
                          reset_time: '2026-12-08T00:00:00Z',
                        },
                      ],
                    },
                  ],
                },
              },
            }),
        }),
        claude: new ClaudeQuotaReader({
          plan: 'claude:ultra',
          runUsageCommand: async () =>
            JSON.stringify({
              type: 'result',
              local_command: 'usage',
              is_error: false,
              num_turns: 0,
              result:
                'Current session: 10% used · resets Dec 5, 2:00pm (UTC)\nCurrent week (all models): 15% used · resets Dec 11, 2:00pm (UTC)',
            }),
        }),
      },
      planByProvider: {
        codex: 'codex:pro',
        antigravity: 'antigravity:plus',
        claude: 'claude:ultra',
      },
      rawDir,
    });
    schedulers.push(scheduler);

    const all = await scheduler.refresh();
    expect(all).toHaveLength(6);
    expect(scheduler.list()).toHaveLength(6);

    // The scheduler persists readings even when they contradict the plan catalog.
    const fiveHour = all.filter((w) => w.window === '5h');
    expect(fiveHour).toHaveLength(3);
    for (const w of fiveHour) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('observed');
      expect(w.reason).toBe('plan_window_contradiction');
      expect(w.usedPct).toEqual(expect.any(Number));
      expect(w.remainingFraction).toEqual(expect.any(Number));
    }
  });

  test('Codex push notification (account/rateLimits/updated) persists and immediately emits quota.updated', async () => {
    const { repo, rawDir } = createTestRepo();
    const events: QuotaUpdatedPayload[] = [];
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {},
      planByProvider: { codex: 'codex:team' },
      rawDir,
      onUpdated: (payload) => events.push(payload),
    });
    schedulers.push(scheduler);

    // Wire a real JsonlPeer over in-memory streams and replay the real M0 push notification line
    const input = new PassThrough();
    const output = new PassThrough();
    const peer = new JsonlPeer({ input, output, omitJsonrpc: true });
    scheduler.attachCodexPeer(peer);

    const fixtureEntries = await readRecording(CODEX_QUOTA_FIXTURE);
    const pushLine = fixtureEntries.find(
      (e) => e.dir === 'in' && e.line.includes('"account/rateLimits/updated"'),
    );
    if (!pushLine) {
      throw new Error('Missing account/rateLimits/updated line in Codex M0 fixture');
    }

    const received = new Promise<QuotaUpdatedPayload>((resolveEvt) => {
      scheduler.onUpdated((evt) => {
        if (evt.providerId === 'codex') {
          resolveEvt(evt);
        }
      });
    });

    input.write(`${pushLine.line}\n`);
    const evt = await received;

    expect(evt.kind).toBe('delta');
    expect(evt.providerId).toBe('codex');
    expect(evt.windows).toHaveLength(2);
    expect(evt.windows.find((w) => w.window === '5h')?.usedPct).toBe(0);
    expect(evt.windows.find((w) => w.window === '7d')?.usedPct).toBe(53);
    expect(scheduler.list('codex')).toHaveLength(2);

    peer.close();
  });

  test('forgets the prior Codex plan after an explicitly unknown update', async () => {
    const { repo } = createTestRepo();
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {},
      planByProvider: { codex: 'codex:plus' },
    });
    const first = await scheduler.handleCodexNotification('account/rateLimits/updated', {
      primary: { usedPercent: 10 },
      planType: 'enterprise',
    });
    expect(first?.[0]?.plan).toBe('unknown');
    const second = await scheduler.handleCodexNotification('account/rateLimits/updated', {
      secondary: { usedPercent: 30 },
    });
    expect(second?.[0]?.plan).toBe('unknown');
  });

  test('Claude stream rate_limit_event persists and emits quota.updated', async () => {
    const { repo, rawDir } = createTestRepo();
    const events: QuotaUpdatedPayload[] = [];
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {},
      planByProvider: { claude: 'claude:max' },
      now: () => new Date('2026-12-01T00:00:00Z'),
      rawDir,
      onUpdated: (payload) => events.push(payload),
    });
    schedulers.push(scheduler);

    const fixtureEntries = await readRecording(CLAUDE_SINGLE_TURN_FIXTURE);
    const rateLimitLine = fixtureEntries.find(
      (e) => e.dir === 'in' && e.line.includes('"rate_limit_event"'),
    );
    if (!rateLimitLine) {
      throw new Error('Missing rate_limit_event in Claude M0 fixture');
    }

    const windows = await scheduler.handleClaudeRateLimitEvent(JSON.parse(rateLimitLine.line));
    expect(windows).toHaveLength(2);
    expect(events).toHaveLength(1);
    expect(events[0]?.providerId).toBe('claude');
    expect(scheduler.list('claude').find((w) => w.window === '5h')?.usedPct).toBe(88);
  });

  test('start/stop polling lifecycle invokes readers on interval and cleans up all timers on stop', async () => {
    vi.useFakeTimers();
    const { repo, rawDir } = createTestRepo();
    const agySpy = vi.fn(async () =>
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                buckets: [
                  {
                    id: 'gemini-weekly',
                    window: 'weekly',
                    remaining_fraction: 0.75,
                    reset_time: '2026-12-08T00:00:00Z',
                  },
                ],
              },
            ],
          },
        },
      }),
    );

    const claudeSpy = vi.fn(async () =>
      JSON.stringify({
        type: 'result',
        local_command: 'usage',
        is_error: false,
        num_turns: 0,
        result:
          'Current session: 20% used · resets Dec 5, 2:00pm (UTC)\nCurrent week (all models): 5% used · resets Dec 11, 2:00pm (UTC)',
      }),
    );

    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {
        antigravity: new AntigravityQuotaReader({
          plan: 'antigravity:pro',
          runUsageCommand: agySpy,
        }),
        claude: new ClaudeQuotaReader({
          plan: 'claude:max',
          runUsageCommand: claudeSpy,
        }),
      },
      planByProvider: {
        antigravity: 'antigravity:pro',
        claude: 'claude:max',
      },
      rawDir,
      pollIntervalMs: 60_000,
    });
    schedulers.push(scheduler);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(agySpy).toHaveBeenCalledTimes(1);
    expect(claudeSpy).toHaveBeenCalledTimes(1);

    // At 120s: Antigravity stays cached (5m TTL), Claude polls again
    await vi.advanceTimersByTimeAsync(60_000);
    expect(agySpy).toHaveBeenCalledTimes(1);
    expect(claudeSpy).toHaveBeenCalledTimes(2);

    scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('RPC server wires quota.refresh and broadcasts quota.updated to authenticated clients', async () => {
    const dataDir = createTempDir();
    const pipePath = createUniquePipePath();
    const db = openDatabase(join(dataDir, 'rpc-quota.db'));
    migrate(db);
    handles.push(db);
    const quotaRepo = new QuotaRepo(db);

    const scheduler = new QuotaScheduler({
      quotaRepo,
      readers: {
        codex: new CodexQuotaReader({
          fetchRateLimits: async () => ({
            rateLimits: {
              limitId: 'codex',
              planType: 'plus',
              primary: { usedPercent: 31, windowDurationMins: 300, resetsAt: 1796437304 },
              secondary: { usedPercent: 44, windowDurationMins: 10080, resetsAt: 1796900458 },
            },
          }),
        }),
      },
      planByProvider: { codex: 'codex:plus' },
      rawDir: join(dataDir, 'raw'),
    });
    schedulers.push(scheduler);

    const server = await startServer({
      dataDir,
      pipePath,
      db,
      quotaScheduler: scheduler,
    });
    servers.push(server);

    const client = await connectRpcClient(server.pipePath);
    try {
      client.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'core.hello',
        params: { token: server.token, client: 'quota-test', protocolVersion: 1 },
      });
      await client.nextMessage();

      client.send({
        jsonrpc: '2.0',
        id: 2,
        method: 'quota.refresh',
        params: { provider: 'codex' },
      });

      const msg1 = await client.nextMessage();
      const msg2 = await client.nextMessage();
      const messages = [msg1, msg2];

      const notification = messages.find((m) => m.method === 'quota.updated');
      const response = messages.find((m) => m.id === 2);

      expect(notification).toBeDefined();
      expect(response).toBeDefined();
      if (!response) {
        throw new Error('Expected quota.refresh response');
      }
      const notifParams = notification?.params as QuotaUpdatedPayload;
      expect(notifParams.providerId).toBe('codex');
      expect(notifParams.windows).toHaveLength(2);
      expect((response.result as QuotaWindow[]).find((w) => w.window === '5h')?.usedPct).toBe(31);
    } finally {
      await client.close();
    }
  });

  test('isolates unexpected provider errors, attributes onError to failing provider, and still refreshes other providers', async () => {
    const { repo, rawDir } = createTestRepo();
    const errors: Array<{ providerId: string; message: string }> = [];

    const throwingReader = {
      providerId: 'antigravity' as const,
      async read(): Promise<never> {
        throw new Error('unexpected antigravity boom');
      },
    };

    const claudeReader = new ClaudeQuotaReader({
      plan: 'claude:max',
      runUsageCommand: async () =>
        JSON.stringify({
          type: 'result',
          local_command: 'usage',
          is_error: false,
          num_turns: 0,
          result:
            'Current session: 12% used · resets Dec 5, 2:00pm (UTC)\nCurrent week (all models): 8% used · resets Dec 11, 2:00pm (UTC)',
        }),
    });

    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: {
        antigravity: throwingReader,
        claude: claudeReader,
      },
      planByProvider: { claude: 'claude:max' },
      rawDir,
      onError: (providerId, err) => {
        errors.push({ providerId, message: err.message });
      },
    });
    schedulers.push(scheduler);

    const updated = await scheduler.refresh();
    expect(errors).toEqual([{ providerId: 'antigravity', message: 'unexpected antigravity boom' }]);
    expect(updated).toHaveLength(2);
    expect(updated.every((w) => w.providerId === 'claude' && w.state === 'observed')).toBe(true);
    expect(scheduler.list('claude')).toHaveLength(2);
  });

  test('retains the learned plan and an observed 5h reading through a later read failure', async () => {
    const { repo, rawDir } = createTestRepo();
    let shouldFail = false;

    const codexReader = new CodexQuotaReader({
      rawDir,
      fetchRateLimits: async () => {
        if (shouldFail) {
          throw new Error('codex temporary outage');
        }
        return {
          rateLimits: {
            limitId: 'codex',
            planType: 'pro',
            primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1796437304 },
            secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: 1796900458 },
          },
        };
      },
    });

    // Intentionally omit planByProvider.codex so the plan must be learned from read #1
    const scheduler = new QuotaScheduler({
      quotaRepo: repo,
      readers: { codex: codexReader },
      rawDir,
    });
    schedulers.push(scheduler);

    const first = await scheduler.refresh('codex');
    expect(first.find((w) => w.window === '5h')).toMatchObject({
      state: 'observed',
      reason: 'plan_window_contradiction',
    });
    expect(first.find((w) => w.window === '7d')?.usedPct).toBe(41);

    shouldFail = true;
    const second = await scheduler.refresh('codex');
    const w5h = second.find((w) => w.window === '5h');
    const w7d = second.find((w) => w.window === '7d');

    expect(w5h?.plan).toBe('codex:pro');
    expect(w5h?.state).toBe('unavailable');
    expect(w5h?.reason).toBe('cli_error');
    expect(w5h?.lastValid?.usedPct).toBe(0);
    expect(w5h?.rawRef).toBeNull();
    expect(w5h?.usedPct).toBeNull();

    expect(w7d?.plan).toBe('codex:pro');
    expect(w7d?.state).toBe('unavailable');
    expect(w7d?.reason).toBe('cli_error');
    expect(w7d?.usedPct).toBeNull();
    expect(w7d?.lastValid?.usedPct).toBe(41);
  });
});

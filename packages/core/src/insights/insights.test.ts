import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InsightsCacheSchema,
  InsightsLastTaskSchema,
  InsightsModelsSchema,
  InsightsOperationsSchema,
  InsightsRoutingComparisonSchema,
  InsightsSpendByDaySchema,
  InsightsSummarySchema,
  PerfSnapshotSchema,
  RPC_ERROR_CODES,
} from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories, type Repositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import type { ProjectsService } from '../projects/service.js';
import { createCoreMethodRegistry, type RpcMethodRegistry } from '../rpc/methods.js';
import { buildSummary } from './metrics.js';

const dirs: string[] = [];
const handles: DatabaseHandle[] = [];

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'hs-insights-'));
  dirs.push(dir);
  const handle = openDatabase(join(dir, 'core.db'));
  handles.push(handle);
  migrate(handle);
  const repos = createRepositories(handle);
  const registry = createCoreMethodRegistry({
    repos,
    projects: {} as ProjectsService,
    logsDir: dir,
  });
  return { repos, registry, dir };
}

afterEach(() => {
  for (const h of handles.splice(0)) {
    h.db.close();
  }
  for (const d of dirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

async function call(registry: RpcMethodRegistry, method: string, params: unknown = {}) {
  const def = registry.get(method);
  if (!def) {
    throw new Error(`missing method ${method}`);
  }
  return def.handler(def.paramsSchema.parse(params), { client: 'test' });
}

function expectUnavailable02(metric: unknown) {
  expect(metric).toMatchObject({ state: 'unavailable', phase: '0.2' });
  expect(metric).not.toHaveProperty('value');
  expect((metric as { reason: string }).reason.length).toBeGreaterThan(0);
}

describe('insights RPCs without sources (ADR-0023)', () => {
  it('registers every read-only method', () => {
    const { registry } = setup();
    for (const name of [
      'insights.summary',
      'insights.spendByDay',
      'insights.lastTask',
      'insights.routingComparison',
      'insights.cache',
      'insights.operations',
      'insights.models',
      'perf.snapshot',
      'sessions.list',
      'sessions.resumeCandidates',
    ]) {
      expect(registry.has(name), name).toBe(true);
    }
  });

  it('answers unavailable with phase 0.2 and never a number for cost, savings and cache', async () => {
    const { registry } = setup();
    const summary = InsightsSummarySchema.parse(await call(registry, 'insights.summary'));
    expectUnavailable02(summary.spend);
    expectUnavailable02(summary.savings);
    expectUnavailable02(summary.cacheHitRatio);

    const spend = InsightsSpendByDaySchema.parse(await call(registry, 'insights.spendByDay'));
    expectUnavailable02(spend.days);
    const routing = InsightsRoutingComparisonSchema.parse(
      await call(registry, 'insights.routingComparison'),
    );
    expectUnavailable02(routing.comparison);
    expectUnavailable02(routing.savingsBySource);
    const cache = InsightsCacheSchema.parse(await call(registry, 'insights.cache'));
    for (const metric of Object.values(cache)) {
      expectUnavailable02(metric);
    }
    expectUnavailable02(
      InsightsLastTaskSchema.parse(await call(registry, 'insights.lastTask')).task,
    );
    expectUnavailable02(InsightsModelsSchema.parse(await call(registry, 'insights.models')).usage);
  });

  it('has no numeric value anywhere in a source-less response (no simulated data)', async () => {
    const { registry } = setup();
    const responses = await Promise.all(
      [
        'insights.spendByDay',
        'insights.lastTask',
        'insights.routingComparison',
        'insights.cache',
        'insights.models',
      ].map((m) => call(registry, m)),
    );
    const numbers: number[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === 'number') {
        numbers.push(node);
      } else if (node !== null && typeof node === 'object') {
        for (const v of Object.values(node)) {
          walk(v);
        }
      }
    };
    walk(responses);
    expect(numbers).toEqual([]);
  });

  it('lists real session records only for the requested project and leaves resume closed', async () => {
    const { registry, repos, dir } = setup();
    const a = repos.projects.add({ rootPath: join(dir, 'project-a') });
    const b = repos.projects.add({ rootPath: join(dir, 'project-b') });
    const session = repos.sessions.create({
      projectId: a.id,
      provider: 'codex',
      requestedModel: 'fixture-model',
      role: 'implementer',
    });
    expect(await call(registry, 'sessions.list')).toEqual([]);
    expect(await call(registry, 'sessions.list', { projectId: a.id })).toEqual([session]);
    expect(await call(registry, 'sessions.list', { projectId: b.id })).toEqual([]);
    await expect(call(registry, 'sessions.list', { projectId: '' })).rejects.toThrow();
    await expect(call(registry, 'sessions.list', { projectId: 'missing' })).rejects.toMatchObject({
      data: { code: 'PROJECT_NOT_FOUND' },
    });
    expect(await call(registry, 'sessions.resumeCandidates', { provider: 'codex' })).toEqual([]);
    await expect(
      call(registry, 'sessions.resumeCandidates', { provider: 'gemini' }),
    ).rejects.toThrow();
    expect(RPC_ERROR_CODES.INVALID_PARAMS).toBeDefined();
  });
});

describe('insights.summary quota availability', () => {
  it('is unavailable (no_quota_reading) without a reading and available with an observed window', async () => {
    const { registry, repos } = setup();
    let summary = InsightsSummarySchema.parse(await call(registry, 'insights.summary'));
    expect(summary.quota.claude).toEqual({
      state: 'unavailable',
      reason: 'no_quota_reading',
      phase: undefined,
    });

    repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'default',
      window: '5h',
      state: 'observed',
      usedPct: 30,
      readAt: '2026-12-08T10:00:00.000Z',
      source: 'statusline',
    });
    repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'default',
      window: '5h',
      state: 'unavailable',
      reason: 'not_logged_in',
      source: 'codex-appserver',
    });
    summary = InsightsSummarySchema.parse(await call(registry, 'insights.summary'));
    expect(summary.quota.claude).toEqual({
      state: 'available',
      value: { remainingFraction: 0.7, window: '5h', resetsAt: null },
      source: 'statusline',
      at: '2026-12-08T10:00:00.000Z',
    });
    expect(summary.quota.codex.state).toBe('unavailable');
    expect(summary.quota.antigravity.state).toBe('unavailable');
  });
});

describe('insights.summary quota clamping', () => {
  it('clamps usedPct above 100 so remainingFraction stays within [0,1] and the summary parses', () => {
    // The repo rejects out-of-range rows on write, so feed the read model directly (defense in depth).
    const window = {
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'default',
      window: '5h',
      state: 'observed',
      usedPct: 130,
      remainingFraction: null,
      resetsAt: null,
      readAt: '2026-12-08T10:00:00.000Z',
      source: 'statusline',
    };
    const { repos: actual } = setup();
    const repos = {
      ...actual,
      quota: { listLatestWindows: () => [window] },
    } as unknown as Repositories;
    const summary = InsightsSummarySchema.parse(buildSummary(repos));
    expect(summary.quota.claude).toMatchObject({
      state: 'available',
      value: { remainingFraction: 0 },
    });
  });
});

describe('insights.operations', () => {
  it('reports script runs as unavailable (no_script_runs) when none were recorded, never 0', async () => {
    const { registry } = setup();
    const ops = InsightsOperationsSchema.parse(await call(registry, 'insights.operations'));
    expect(ops.scriptRuns).toMatchObject({ state: 'unavailable', reason: 'no_script_runs' });
    expect(ops.scriptRuns).not.toHaveProperty('value');
  });

  it('timestamps script runs with the last run start, not now', async () => {
    const { registry, repos } = setup();
    repos.scripts.recordRun({
      scriptId: 's',
      scriptVersion: '1',
      args: {},
      status: 'ok',
      wallMs: 5,
    });
    const last = repos.scripts.countRuns().lastStartedAt;
    const ops = InsightsOperationsSchema.parse(await call(registry, 'insights.operations'));
    expect(ops.scriptRuns).toMatchObject({ state: 'available', value: 1, at: last });
  });

  it('counts real script runs from script_runs and leaves Zero-Cota unavailable', async () => {
    const { registry, repos } = setup();
    for (let i = 0; i < 3; i++) {
      repos.scripts.recordRun({
        scriptId: 's',
        scriptVersion: '1',
        args: {},
        status: 'ok',
        wallMs: 5,
      });
    }
    const ops = InsightsOperationsSchema.parse(await call(registry, 'insights.operations'));
    expect(ops.scriptRuns).toMatchObject({ state: 'available', value: 3, source: 'script_runs' });
    expect(ops.zeroCotaAnswers).toMatchObject({ state: 'unavailable', phase: '0.2' });
  });
});

describe('perf.snapshot', () => {
  it('reports real numbers and flips firstUsefulDataMarked after perf.mark', async () => {
    const { registry } = setup();
    const before = PerfSnapshotSchema.parse(await call(registry, 'perf.snapshot'));
    expect(before.rssBytes).toBeGreaterThan(0);
    expect(before.uptimeSec).toBeGreaterThan(0);
    expect(before.firstUsefulDataMarked).toBe(false);
    expect(before.firstUsefulDataMs).toBeNull();

    await call(registry, 'perf.mark', { name: 'first-useful-data', ms: 420 });
    const after = PerfSnapshotSchema.parse(await call(registry, 'perf.snapshot'));
    expect(after.firstUsefulDataMarked).toBe(true);
    expect(after.firstUsefulDataMs).toBe(420);
  });
});

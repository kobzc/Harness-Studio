import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type HarnessEvent, QuotaWindowSchema } from '@hs/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { CAPABILITY_SEED } from '../capabilities/seed.js';
import * as coreIndex from '../index.js';
import { migrate } from './migrate.js';
import { AttestationsRepo } from './repos/attestations.js';
import {
  CapabilitiesRepo,
  createRepositories,
  DraftsRepo,
  EventsRepo,
  PricingRepo,
  ProjectsRepo,
  QuotaRepo,
  RoutingPoliciesRepo,
  ScriptsRepo,
  SettingsRepo,
  TasksRepo,
  VerificationRepo,
} from './repos/index.js';
import { type DatabaseHandle, openDatabase } from './sqlite.js';

const tempDirs: string[] = [];
const openHandles: DatabaseHandle[] = [];

function setupDb() {
  const dir = mkdtempSync(join(tmpdir(), 'hs-repos-'));
  tempDirs.push(dir);
  const dbPath = join(dir, 'Relatórios de planejamento', 'ação.db');
  const handle = openDatabase(dbPath);
  openHandles.push(handle);
  migrate(handle);
  return { handle, repos: createRepositories(handle) };
}

afterEach(() => {
  while (openHandles.length > 0) {
    openHandles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('db repositories CRUD & invariants', () => {
  test('re-exports db utilities and repositories from @hs/core index', () => {
    expect(coreIndex.openDatabase).toBe(openDatabase);
    expect(coreIndex.migrate).toBe(migrate);
    expect(coreIndex.createRepositories).toBe(createRepositories);
    expect(coreIndex.ProjectsRepo).toBe(ProjectsRepo);
    expect(coreIndex.RoutingPoliciesRepo).toBe(RoutingPoliciesRepo);
    expect(coreIndex.QuotaRepo).toBe(QuotaRepo);
    expect(coreIndex.PricingRepo).toBe(PricingRepo);
    expect(coreIndex.VerificationRepo).toBe(VerificationRepo);
    expect(coreIndex.TasksRepo).toBe(TasksRepo);
    expect(coreIndex.SettingsRepo).toBe(SettingsRepo);
    expect(coreIndex.AttestationsRepo).toBe(AttestationsRepo);
    expect(coreIndex.EventsRepo).toBe(EventsRepo);
    expect(coreIndex.CapabilitiesRepo).toBe(CapabilitiesRepo);
    expect(coreIndex.DraftsRepo).toBe(DraftsRepo);
    expect(coreIndex.ScriptsRepo).toBe(ScriptsRepo);
  });

  test('projects and routing_policies: add, lookup, setAllowedProviders and versioned policies', () => {
    const { repos } = setupDb();
    const accentedPath = 'C:\\Users\\Dev\\Relatórios de planejamento\\ação-repo';

    const p1 = repos.projects.add({
      rootPath: accentedPath,
      name: 'Ação Repo',
      allowedProviders: ['codex', 'claude'],
    });
    expect(p1.rootPath).toBe(accentedPath);
    expect(p1.allowedProviders).toEqual(['codex', 'claude']);

    expect(repos.projects.getById(p1.id)).toEqual(p1);
    expect(repos.projects.getByRootPath(accentedPath)).toEqual(p1);
    expect(repos.projects.list()).toEqual([p1]);

    // Duplicate root_path violates UNIQUE
    expect(() => repos.projects.add({ rootPath: accentedPath })).toThrow(/UNIQUE/i);

    const updated = repos.projects.setAllowedProviders(p1.id, ['claude', 'antigravity', 'claude']);
    expect(updated.allowedProviders).toEqual(['claude', 'antigravity']);
    expect(repos.projects.getById(p1.id)?.allowedProviders).toEqual(['claude', 'antigravity']);

    expect(repos.projects.getLatestRoutingPolicy(p1.id)).toBeNull();
    const pol1 = repos.routingPolicies.append({
      projectId: p1.id,
      yaml: 'version: 1\n',
      yamlSha256: 'sha256:aaa',
    });
    const pol2 = repos.projects.appendRoutingPolicy({
      projectId: p1.id,
      yaml: 'version: 1\npreference: [claude]\n',
      yamlSha256: 'sha256:bbb',
    });
    expect(pol1.policyVersion).toBe(1);
    expect(pol2.policyVersion).toBe(2);
    expect(repos.projects.getLatestRoutingPolicy(p1.id)).toEqual(pol2);
    expect(repos.routingPolicies.getVersion(p1.id, 1)).toEqual(pol1);
    expect(repos.routingPolicies.listByProject(p1.id)).toEqual([pol1, pol2]);
  });

  test('quota: insertSnapshot, listLatest, lastValid across unavailable rows, and listLatestWindows', () => {
    const { repos } = setupDb();

    expect(repos.quota.lastValid('codex', 'codex', '5h')).toBeNull();

    const obs1 = repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 25,
      remainingFraction: 0.75,
      resetsAt: '2026-12-04T15:00:00Z',
      readAt: '2026-12-04T10:00:00Z',
      source: 'codex-appserver',
      rawRef: 'raw/1.ndjson#L1',
    });
    const obs2 = repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 40,
      remainingFraction: 0.6,
      resetsAt: '2026-12-04T15:00:00Z',
      readAt: '2026-12-04T11:00:00Z',
      source: 'codex-appserver',
      rawRef: 'raw/1.ndjson#L2',
    });
    const unavail = repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      readAt: '2026-12-04T12:00:00Z',
      reason: 'schema_drift',
      source: 'codex-appserver',
      rawRef: 'raw/1.ndjson#L3',
    });
    const claude7d = repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'claude',
      window: '7d',
      state: 'observed',
      usedPct: 12,
      remainingFraction: 0.88,
      resetsAt: '2026-12-10T00:00:00Z',
      readAt: '2026-12-04T12:05:00Z',
      source: 'rate_limit_event',
    });

    expect(obs1.id).toBeTruthy();
    expect(repos.quota.lastValid('codex', 'codex', '5h')).toEqual(obs2);
    expect(repos.quota.listLatest()).toEqual([claude7d, unavail]);
    expect(repos.quota.listLatest('codex')).toEqual([unavail]);
    const reset = Date.parse('2026-12-10T00:00:00Z');
    expect(repos.quota.listLatestWindows('claude', reset - 1)[0]).toMatchObject({
      state: 'observed',
      usedPct: 12,
      lastValid: null,
    });
    expect(repos.quota.listLatestWindows('claude', reset)[0]).toMatchObject({
      state: 'unavailable',
      reason: 'window_expired',
      usedPct: null,
      remainingFraction: null,
      lastValid: { usedPct: 12, remainingFraction: 0.88, readAt: '2026-12-04T12:05:00Z' },
    });
    expect(repos.quota.lastValid('claude', 'claude', '7d')).toEqual(claude7d);

    const windows = repos.quota.listLatestWindows('codex');
    expect(windows).toHaveLength(1);
    const parsedWindow = QuotaWindowSchema.parse(windows[0]);
    expect(parsedWindow).toEqual({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      readAt: '2026-12-04T12:00:00Z',
      reason: 'schema_drift',
      source: 'codex-appserver',
      lastValid: {
        usedPct: 40,
        remainingFraction: 0.6,
        resetsAt: '2026-12-04T15:00:00Z',
        readAt: '2026-12-04T11:00:00Z',
      },
      rawRef: 'raw/1.ndjson#L3',
    });

    // Invalid state checks still rejected
    expect(() =>
      repos.quota.insertSnapshot({
        providerId: 'codex',
        plan: 'codex:plus',
        bucket: 'codex',
        window: '5h',
        state: 'unavailable',
        usedPct: 0,
        reason: 'x',
        source: 'probe',
      }),
    ).toThrow(/CHECK/i);
  });

  test('pricing: upsertRates, findRate, and listByVersion', () => {
    const { repos } = setupDb();

    const count = repos.pricing.upsertRates([
      {
        provider: 'claude',
        nativeModelId: 'claude-haiku-5-5',
        effectiveFrom: '2026-12-01',
        effectiveTo: null,
        contextTier: 'le_100k',
        tierMaxTokens: 100_000,
        opType: 'cache_read',
        unit: 'usd_per_mtok',
        price: 0.01,
        priceTableVersion: '2026-12-01',
        sourceUrl: 'https://example.com/pricing',
      },
      {
        provider: 'claude',
        nativeModelId: 'claude-haiku-5-5',
        effectiveFrom: '2026-12-01',
        effectiveTo: null,
        contextTier: 'gt_100k',
        tierMaxTokens: null,
        opType: 'cache_read',
        unit: 'usd_per_mtok',
        price: 0.05,
        priceTableVersion: '2026-12-01',
        sourceUrl: 'https://example.com/pricing',
      },
    ]);
    expect(count).toBe(2);

    // Update existing key via upsert
    repos.pricing.upsertRates([
      {
        provider: 'claude',
        nativeModelId: 'claude-haiku-5-5',
        effectiveFrom: '2026-12-01',
        effectiveTo: null,
        contextTier: 'gt_100k',
        tierMaxTokens: null,
        opType: 'cache_read',
        unit: 'usd_per_mtok',
        price: 0.06,
        priceTableVersion: '2026-12-01',
        sourceUrl: 'https://example.com/pricing',
      },
    ]);

    const foundLe = repos.pricing.findRate({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      opType: 'cache_read',
      contextTier: 'le_100k',
      unit: 'usd_per_mtok',
      at: '2026-12-04T12:00:00Z',
    });
    expect(foundLe?.price).toBe(0.01);

    const foundGt = repos.pricing.findRate({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      opType: 'cache_read',
      contextTier: 'gt_100k',
    });
    expect(foundGt?.price).toBe(0.06);

    expect(repos.pricing.listByVersion('2026-12-01')).toHaveLength(2);
    expect(repos.pricing.listByVersion('2026-01-01')).toEqual([]);
  });

  test('tasks + task_transitions and verification_runs CRUD', () => {
    const { repos } = setupDb();
    const project = repos.projects.add({ rootPath: 'C:\\proj\\demo', name: 'demo' });

    const task = repos.tasks.create({
      projectId: project.id,
      title: 'Implement auth check',
      class: 'N2',
      specRef: 'AC-3',
      baseSha: 'deadbeef',
      baselineChanges: [
        {
          path: 'docs/ação.md',
          kind: 'modified',
          added: 2,
          removed: 1,
          lastAgent: null,
        },
      ],
    });
    expect(task.status).toBe('open');
    expect(task.baselineChanges).toHaveLength(1);
    expect(repos.tasks.getById(task.id)).toEqual(task);
    expect(repos.tasks.listByProject(project.id)).toEqual([task]);

    const initialTransitions = repos.tasks.listTransitions(task.id);
    expect(initialTransitions).toHaveLength(1);
    expect(initialTransitions[0]).toMatchObject({
      taskId: task.id,
      fromStatus: null,
      toStatus: 'open',
      actor: 'core',
    });

    const verifiedTask = repos.tasks.updateStatus({
      taskId: task.id,
      toStatus: 'verified',
      actor: 'user',
      evidenceRef: 'verif-1',
    });
    expect(verifiedTask.status).toBe('verified');

    const transitions = repos.tasks.listTransitions(task.id);
    expect(transitions).toHaveLength(2);
    expect(transitions[1]).toMatchObject({
      taskId: task.id,
      fromStatus: 'open',
      toStatus: 'verified',
      actor: 'user',
      evidenceRef: 'verif-1',
    });

    // Invalid actor rolls back status atomically via CHECK
    expect(() =>
      repos.tasks.updateStatus({
        taskId: task.id,
        toStatus: 'closed',
        actor: 'invalid' as 'user',
      }),
    ).toThrow(/CHECK/i);
    expect(repos.tasks.getById(task.id)?.status).toBe('verified');

    // Verification runs
    const vr1 = repos.verification.insert({
      projectId: project.id,
      taskId: task.id,
      worktreePath: 'C:\\proj\\demo',
      result: {
        headSha: 'head1',
        treeStateHash: 'hash1',
        treeStateHashAfter: 'hash1',
        status: 'failed',
        steps: [
          {
            id: 'unit',
            status: 'failed',
            exitCode: 1,
            ms: 120,
            tail: '1 failed',
            rawRef: 'raw/v1.log',
          },
        ],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-04T10:00:00Z',
        endedAt: '2026-12-04T10:00:05Z',
      },
    });
    const vr2 = repos.verification.insert({
      projectId: project.id,
      taskId: null,
      worktreePath: 'C:\\proj\\demo',
      result: {
        headSha: 'head2',
        treeStateHash: 'hash2',
        treeStateHashAfter: 'hash2',
        status: 'passed',
        steps: [],
        untracked: ['temp.txt'],
        skipped: [],
        startedAt: '2026-12-04T10:05:00Z',
        endedAt: '2026-12-04T10:05:02Z',
      },
    });

    expect(repos.verification.getById(vr1.id)).toEqual(vr1);
    expect(repos.verification.getLatestForProject(project.id)).toEqual(vr2);
    expect(repos.verification.getLatestForProject(project.id, task.id)).toEqual(vr1);
    expect(repos.verification.listByProject(project.id)).toEqual([vr2, vr1]);
  });

  test('settings and attestations CRUD', () => {
    const { repos } = setupDb();

    expect(repos.settings.get('missing')).toBeUndefined();
    repos.settings.set('nullable', null, '2026-12-04T10:00:00Z');
    expect(repos.settings.get('nullable')).toBeNull();

    repos.settings.set(
      'gemini_dock',
      { onUndock: 'minimize', autoFullscreenOnDispatch: true },
      '2026-12-04T10:01:00Z',
    );
    expect(repos.settings.get('gemini_dock')).toEqual({
      onUndock: 'minimize',
      autoFullscreenOnDispatch: true,
    });
    expect(repos.settings.list()).toHaveLength(2);
    expect(repos.settings.delete('nullable')).toBe(true);
    expect(repos.settings.delete('nullable')).toBe(false);

    expect(repos.attestations.get('antigravity', 'ai_credit_overages_never')).toBeNull();
    const a1 = repos.attestations.set(
      'antigravity',
      'ai_credit_overages_never',
      true,
      '2026-12-04T10:00:00Z',
    );
    expect(a1).toEqual({
      provider: 'antigravity',
      name: 'ai_credit_overages_never',
      value: true,
      attestedAt: '2026-12-04T10:00:00Z',
    });
    const a2 = repos.attestations.set('claude', 'usage_credits_off', false, '2026-12-04T10:02:00Z');
    expect(repos.attestations.get('antigravity', 'ai_credit_overages_never')).toEqual(a1);
    expect(repos.attestations.list()).toEqual([a1, a2]);
    expect(repos.attestations.list('claude')).toEqual([a2]);
  });

  test('events, capabilities, drafts, and script_runs quarantine', () => {
    const { repos } = setupDb();
    const project = repos.projects.add({ rootPath: 'C:\\proj\\ev', name: 'ev' });

    // Events validation + persistence
    const evt: HarnessEvent<{ step: string }> = {
      eventId: '01JEV000000000000000000001',
      ts: '2026-12-04T10:00:00Z',
      projectId: project.id,
      taskId: null,
      runId: 'run-1',
      turnId: 'turn-1',
      providerId: 'codex',
      origin: 'orchestrator',
      type: 'turn.completed',
      causationId: null,
      depth: 0,
      payload: { step: 'ok' },
      rawRef: 'raw/1.ndjson#L1',
    };
    expect(repos.events.append(evt)).toEqual(evt);
    expect(repos.events.listByProject(project.id)).toEqual([evt]);
    expect(repos.events.listRecent(10)).toEqual([evt]);

    expect(() =>
      repos.events.append({
        ...evt,
        eventId: '01JEV000000000000000000002',
        depth: -1,
      }),
    ).toThrow();

    // Capabilities upsertMany + list
    expect(repos.capabilities.upsertMany(CAPABILITY_SEED)).toBe(CAPABILITY_SEED.length);
    expect(repos.capabilities.list()).toHaveLength(72);
    expect(
      repos.capabilities.list({ providerId: 'antigravity', runtimeId: 'agy-acp' }),
    ).toHaveLength(18);
    expect(
      repos.capabilities.list({
        runtimeId: 'claude-streamjson',
        name: 'restrictedFlag',
      })[0]?.state,
    ).toBe('supported');

    // Drafts CRUD
    const draft = repos.drafts.create({
      projectId: project.id,
      origin: 'gemini_dock',
      providerId: 'claude',
      title: 'Auth refactor',
      body: 'Check session handling',
    });
    expect(draft.status).toBe('new');
    expect(repos.drafts.getById(draft.id)).toEqual(draft);
    expect(repos.drafts.list({ projectId: project.id, status: 'new' })).toEqual([draft]);
    const promoted = repos.drafts.updateStatus(draft.id, 'promoted');
    expect(promoted.status).toBe('promoted');

    // Script runs + quarantine
    expect(repos.scripts.isQuarantined('verify.bundle')).toBe(false);
    expect(repos.scripts.listQuarantined()).toEqual([]);

    const okRun = repos.scripts.recordRun({
      scriptId: 'verify.bundle',
      scriptVersion: '1.0.0',
      projectId: project.id,
      args: { fast: true },
      status: 'ok',
      wallMs: 250,
      startedAt: '2026-12-04T10:00:00Z',
    });
    expect(okRun.quarantined).toBe(false);
    expect(repos.scripts.isQuarantined('verify.bundle')).toBe(false);

    const qRun = repos.scripts.recordRun({
      scriptId: 'git.diff-summary',
      scriptVersion: '1.0.0',
      projectId: project.id,
      args: {},
      status: 'quarantined',
      quarantined: true,
      wallMs: 95,
      rawRef: 'raw/script-1.log',
      startedAt: '2026-12-04T10:01:00Z',
    });
    expect(repos.scripts.isQuarantined('git.diff-summary')).toBe(true);
    expect(repos.scripts.listByScript('git.diff-summary')).toEqual([qRun]);
    expect(repos.scripts.listQuarantined()).toEqual([qRun]);

    expect(repos.scripts.clearQuarantine('git.diff-summary')).toBe(1);
    expect(repos.scripts.isQuarantined('git.diff-summary')).toBe(false);
    expect(repos.scripts.listQuarantined()).toEqual([]);
  });

  test('rejects corrupt JSON in JSON columns with column context', () => {
    const { handle, repos } = setupDb();
    const project = repos.projects.add({ rootPath: 'C:\\proj\\corrupt', name: 'corrupt' });
    const task = repos.tasks.create({
      projectId: project.id,
      title: 'Corrupt check',
      baseSha: 'abc123',
    });
    const vr = repos.verification.insert({
      projectId: project.id,
      taskId: task.id,
      worktreePath: project.rootPath,
      result: {
        headSha: 'abc123',
        treeStateHash: 'h1',
        treeStateHashAfter: 'h1',
        status: 'passed',
        steps: [],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-04T10:00:00Z',
        endedAt: '2026-12-04T10:00:01Z',
      },
    });
    repos.scripts.recordRun({
      scriptId: 'verify.bundle',
      scriptVersion: '1.0.0',
      projectId: project.id,
      args: { fast: true },
      status: 'ok',
      wallMs: 10,
    });
    repos.settings.set('theme', 'dark');
    repos.events.append({
      eventId: '01JEV000000000000000000010',
      ts: '2026-12-04T10:00:00Z',
      projectId: project.id,
      taskId: null,
      runId: null,
      turnId: null,
      providerId: 'codex',
      origin: 'orchestrator',
      type: 'turn.completed',
      causationId: null,
      depth: 0,
      payload: { ok: true },
      rawRef: null,
    });

    handle.db
      .prepare('UPDATE tasks SET baseline_changes_json = ? WHERE id = ?')
      .run('{corrupt', task.id);
    expect(() => repos.tasks.getById(task.id)).toThrow(/baseline_changes_json/);

    handle.db
      .prepare('UPDATE verification_runs SET result_json = ? WHERE id = ?')
      .run('{corrupt', vr.id);
    expect(() => repos.verification.getById(vr.id)).toThrow(/result_json/);

    handle.db
      .prepare('UPDATE script_runs SET args_json = ? WHERE script_id = ?')
      .run('{corrupt', 'verify.bundle');
    expect(() => repos.scripts.listByScript('verify.bundle')).toThrow(/args_json/);

    handle.db
      .prepare('UPDATE settings SET value_json = ? WHERE setting_key = ?')
      .run('{corrupt', 'theme');
    expect(() => repos.settings.getEntry('theme')).toThrow(/value_json/);

    handle.db
      .prepare('UPDATE events SET payload_json = ? WHERE event_id = ?')
      .run('{corrupt', '01JEV000000000000000000010');
    expect(() => repos.events.listByProject(project.id)).toThrow(/payload_json/);

    handle.db
      .prepare('UPDATE projects SET allowed_providers_json = ? WHERE id = ?')
      .run('{corrupt', project.id);
    expect(() => repos.projects.getById(project.id)).toThrow(/allowed_providers_json/);
  });

  test('rejects invalid runtime shapes in baseline_changes_json, result_json, and args_json', () => {
    const { handle, repos } = setupDb();
    const project = repos.projects.add({ rootPath: 'C:\\proj\\shape', name: 'shape' });
    const task = repos.tasks.create({
      projectId: project.id,
      title: 'Shape check',
      baseSha: 'abc123',
    });
    const vr = repos.verification.insert({
      projectId: project.id,
      taskId: task.id,
      worktreePath: project.rootPath,
      result: {
        headSha: 'abc123',
        treeStateHash: 'h1',
        treeStateHashAfter: 'h1',
        status: 'passed',
        steps: [],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-04T10:00:00Z',
        endedAt: '2026-12-04T10:00:01Z',
      },
    });
    repos.scripts.recordRun({
      scriptId: 'verify.bundle',
      scriptVersion: '1.0.0',
      projectId: project.id,
      args: { fast: true },
      status: 'ok',
      wallMs: 10,
    });

    // baseline_changes_json: non-array, non-object element, invalid element shape
    for (const badBaseline of ['{}', 'null', '[123]', '[null]', '[{"path":"a.ts"}]']) {
      handle.db
        .prepare('UPDATE tasks SET baseline_changes_json = ? WHERE id = ?')
        .run(badBaseline, task.id);
      expect(() => repos.tasks.getById(task.id)).toThrow(/baseline_changes_json/);
    }

    // result_json: non-object, array, missing required fields
    for (const badResult of ['null', '123', '"bad"', '[]', '{}']) {
      handle.db
        .prepare('UPDATE verification_runs SET result_json = ? WHERE id = ?')
        .run(badResult, vr.id);
      expect(() => repos.verification.getById(vr.id)).toThrow(/result_json/);
    }

    // args_json: null, array, primitive
    for (const badArgs of ['null', '[]', '"str"', '42']) {
      handle.db
        .prepare('UPDATE script_runs SET args_json = ? WHERE script_id = ?')
        .run(badArgs, 'verify.bundle');
      expect(() => repos.scripts.listByScript('verify.bundle')).toThrow(/args_json/);
    }
  });

  test('rejects non-JSON-serializable values in SettingsRepo.set and EventsRepo.append', () => {
    const { repos } = setupDb();
    const project = repos.projects.add({ rootPath: 'C:\\proj\\ser', name: 'ser' });

    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const badValues: unknown[] = [() => {}, Symbol('bad'), undefined, circular];

    for (const bad of badValues) {
      expect(() => repos.settings.set('bad_key', bad)).toThrow(TypeError);
      expect(() => repos.settings.set('bad_key', bad)).toThrow(/value_json/);

      expect(() =>
        repos.events.append({
          eventId: '01JEV000000000000000000099',
          ts: '2026-12-04T10:00:00Z',
          projectId: project.id,
          taskId: null,
          runId: null,
          turnId: null,
          providerId: 'codex',
          origin: 'orchestrator',
          type: 'turn.completed',
          causationId: null,
          depth: 0,
          payload: bad,
          rawRef: null,
        }),
      ).toThrow(TypeError);
      expect(() =>
        repos.events.append({
          eventId: '01JEV000000000000000000099',
          ts: '2026-12-04T10:00:00Z',
          projectId: project.id,
          taskId: null,
          runId: null,
          turnId: null,
          providerId: 'codex',
          origin: 'orchestrator',
          type: 'turn.completed',
          causationId: null,
          depth: 0,
          payload: bad,
          rawRef: null,
        }),
      ).toThrow(/payload_json/);
    }
  });
});

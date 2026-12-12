import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DispatchTarget, Project } from '@hs/protocol';
import { ulid } from 'ulid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAcp } from '../adapters/operational/acp.js';
import {
  AGY_CREDITS_DECLARATION_NEEDED,
  AGY_CREDITS_SOURCE,
  AGY_DECLARED_CREDITS_VERSION,
  AGY_GOOGLE_ONE_SOURCE,
  antigravityCreditBalance,
} from '../adapters/operational/antigravity-observation.js';
import { observeCodex, runCodex } from '../adapters/operational/codex.js';
import {
  type CodexPeer,
  type NativeObservation,
  type OperationalAdapter,
  unchecked,
} from '../adapters/operational/contracts.js';
import {
  claudeAdapter,
  claudeCatalog,
  claudePlanTargetApproved,
  claudeStreamReceiver,
  claudeToolArgs,
} from '../adapters/operational/stream-adapters.js';
import { COVERAGE_CATALOG_VERSION } from '../billing/compose-coverage.js';
import { projectFileTools } from '../bridge/project-files.js';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { ProjectContextRepo } from '../db/repos/project-context.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import { createIsolatedWorktree } from '../git/isolated-worktree.js';
import { operationalBaseline } from '../git/project-workspace.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import type {
  JsonlPeerLike,
  NotificationHandler,
  ServerRequestHandler,
} from '../proc/jsonl-peer.js';
import { ManualTurns } from '../sessions/manual-turns.js';
import { activeCacheProfiles, calibrateProjectCache } from '../sessions/warm-cache.js';
import { StorageService } from '../storage/service.js';
import { TasksService } from '../tasks/service.js';
import { continuationPlan } from './continuation.js';
import { existingOperationalAdapters, OperationalService } from './operational.js';
import { OperationalStore } from './operational-store.js';
import { QuotaAutomation } from './quota-automation.js';
import { AssistedRewind } from './rewind.js';

const target = {
  provider: 'codex',
  model: 'gpt-6-luna',
  effort: 'low',
  speed: 'standard',
  serviceTier: 'standard',
} as const satisfies DispatchTarget;

const claudeTarget = { ...target, provider: 'claude', model: 'claude-sonnet-5-5' } as const;
it('uses the Claude SDK resolved models and model-specific efforts only for the verified account', () => {
  const model = {
    resolvedModel: 'claude-opus-5-5',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'high'],
  };
  const profile = {
    claude_code_version: '2.1.334',
    stored_login_organization_uuid: 'org',
    fast_mode_state: 'off',
    account: { apiProvider: 'firstParty' },
    models: [
      model,
      { ...model, value: 'default' },
      { ...model, resolvedModel: 'older', overflow: true },
      { value: 'unknown' },
    ],
  };
  const catalog = (value: unknown) => claudeCatalog(value, 'org', '2.1.334');
  expect(catalog(profile)).toEqual([
    { id: model.resolvedModel, efforts: ['low', 'high'], tier: null },
  ]);
  expect(catalog({ ...profile, fast_mode_state: 'on' })).toEqual([]);
  expect(catalog({ ...profile, stored_login_organization_uuid: 'another' })).toEqual([]);
});
const agyTarget = { ...target, provider: 'antigravity', model: 'gemini-4-hydrogen' } as const;

function nativeEvidence(
  project: Project,
  workspace = 'workspace-A',
  requested: typeof target | typeof claudeTarget | typeof agyTarget = target,
): NativeObservation {
  const provider = requested.provider;
  const plan =
    provider === 'codex' ? 'codex:plus' : provider === 'claude' ? 'claude:pro' : 'antigravity:pro';
  const runtime =
    provider === 'codex'
      ? 'codex-appserver'
      : provider === 'claude'
        ? 'claude-streamjson'
        : 'agy-acp';
  const at = Date.now() + 20;
  const proof = {
    action: 'read_only_session' as const,
    observedAt: at,
    expiresAt: at + 60_000,
    source: 'test-native',
    target: requested,
  };
  return {
    connection: {
      ...unchecked(provider, runtime),
      version: '0.173.0',
      state: 'connected',
      auth: 'subscription',
      ordinaryUsageAllowed: true,
      observedAt: new Date(at).toISOString(),
    },
    authorization: {
      identity: {
        nativeAccountId: 'account-A',
        nativeWorkspaceId: workspace,
        mode: 'subscription',
        planRaw: 'Plus',
        plan,
        source: 'test-native',
      },
      evidence: {
        capabilities: [{ ...proof, effectiveTarget: requested }],
        coverage: [
          {
            ...proof,
            projectId: project.id,
            projectRoot: project.rootPath,
            verdict: 'included',
            quotaWindows: [{ bucket: provider, window: '5h' }],
          },
        ],
        quota: [
          {
            providerId: provider,
            plan,
            state: 'observed',
            window: '5h',
            bucket: provider,
            usedPct: 3,
            remainingFraction: 0.97,
            resetsAt: new Date(at + 120_000).toISOString(),
            readAt: new Date(at).toISOString(),
            reason: null,
            source: 'test-native',
            rawRef: null,
            lastValid: null,
          },
        ],
        attestations:
          provider !== 'codex'
            ? [
                {
                  projectId: project.id,
                  projectRoot: project.rootPath,
                  action: 'read_only_session',
                  name: provider === 'claude' ? 'usage_credits_off' : 'ai_credit_overages_never',
                  value: true,
                  attestedAt: new Date(at).toISOString(),
                },
              ]
            : [],
      },
    },
  };
}

let folder: string;
let root: string;
let db: DatabaseHandle;
let store: OperationalStore;
let service: OperationalService | undefined;
const guard = () => ({ quotaFloor: 10, policyVersion: 1 });

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'hs-operations-'));
  root = join(folder, 'project');
  await mkdir(root);
  await writeFile(join(root, 'source.txt'), 'committed');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'ignore' });
  git('-c', 'init.templateDir=', 'init', '--quiet');
  git('add', '.');
  git(
    '-c',
    'user.name=QA',
    '-c',
    'user.email=qa@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-m',
    'Baseline',
  );
  db = openDatabase(join(folder, 'db.sqlite'));
  migrate(db);
  store = new OperationalStore(db, createRepositories(db));
});

afterEach(async () => {
  service?.close();
  db?.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
});

it('preapproves only the scoped MCP server for a Claude direct conversation with files', () => {
  const chat = { access: 'read_only', directChat: true } as const;
  const noFiles = claudeToolArgs(chat);
  expect(noFiles).not.toContain('--allowedTools');
  const withFiles = claudeToolArgs({
    ...chat,
    bridgeUrl: 'http://127.0.0.1:9999/mcp',
    projectToolNames: ['read_project_text'],
  });
  expect(withFiles.slice(-2)).toEqual(['--allowedTools', 'mcp__hs__read_project_text']);
  const commands = claudeToolArgs({
    ...chat,
    bridgeUrl: 'http://127.0.0.1:9999/mcp',
    commandAccess: true,
    projectToolNames: ['read_project_text', 'run_project_command'],
  });
  expect(commands[commands.indexOf('--permission-mode') + 1]).toBe('default');
  expect(commands.slice(-2)).toEqual([
    'mcp__hs__read_project_text',
    'mcp__hs__run_project_command',
  ]);
  expect(withFiles[withFiles.indexOf('--tools') + 1]).toBe('');
  expect(withFiles[withFiles.indexOf('--permission-mode') + 1]).toBe('plan');
  const editing = claudeToolArgs({
    ...chat,
    bridgeUrl: 'http://127.0.0.1:9999/mcp',
    editableBridge: true,
  });
  expect(editing[editing.indexOf('--permission-mode') + 1]).toBe('default');
  expect(editing[editing.indexOf('--tools') + 1]).toBe('');
});

it('admits only the homologated Claude plan model, effort and release', () => {
  const { supportsReadOnlyAdmission } = claudeAdapter;
  expect(supportsReadOnlyAdmission('2.1.334', claudeTarget)).toBe(true);
  expect(supportsReadOnlyAdmission('2.1.334', { ...claudeTarget, effort: 'medium' })).toBe(false);
  expect(supportsReadOnlyAdmission('2.1.334', { ...claudeTarget, model: 'claude-haiku-5-5' })).toBe(
    false,
  );
  expect(supportsReadOnlyAdmission('2.1.333', claudeTarget)).toBe(false);
});

it('requires a new same-account and zero-balance declaration for each Antigravity turn', async () => {
  const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['antigravity'] });
  const task = store.repos.tasks.create({
    projectId: project.id,
    title: 'Admit Antigravity pilot',
    baseSha: 'UNBORN',
  });
  const launched = vi.fn();
  service = new OperationalService(store, folder, () => {}, {
    ...existingOperationalAdapters,
    antigravity: {
      ...existingOperationalAdapters.antigravity,
      async open() {
        return {
          async probe(scope) {
            const data = nativeEvidence(project, 'personal-A', agyTarget);
            if (!data.authorization) throw new Error('Missing test evidence');
            const declared = scope?.antigravityCreditConfirmedAt !== undefined;
            data.connection.version = AGY_DECLARED_CREDITS_VERSION;
            data.authorization.identity.cliVersion = AGY_DECLARED_CREDITS_VERSION;
            const evidence = data.authorization.evidence;
            evidence.composition = {
              catalogVersion: COVERAGE_CATALOG_VERSION,
              identity: 'declared',
              observations: [
                {
                  source: declared ? AGY_GOOGLE_ONE_SOURCE : AGY_CREDITS_SOURCE,
                  value: declared ? 'zero_declared' : AGY_CREDITS_DECLARATION_NEEDED,
                  observedAt: Date.parse(data.connection.observedAt ?? ''),
                },
              ],
            };
            evidence.coverage = evidence.coverage.map((item) => ({
              ...item,
              verdict: declared ? 'included' : 'excluded',
            }));
            await new Promise((resolve) => setTimeout(resolve, 25));
            return data;
          },
          async run(request) {
            await request.beforeSend();
            launched();
            return { status: 'done', text: 'OK', effectsUnknown: false, sessionRef: 'test-agy' };
          },
          async close() {},
        };
      },
    },
  });
  const input = { projectId: project.id, taskId: task.id, target: agyTarget, prompt: 'Read only' };
  const preview = await service.prepare(input, project, task, guard);
  expect(preview).toMatchObject({
    authorization: 'requires_confirmation',
    requiresZeroCreditConfirmation: true,
  });
  await expect(
    service.confirm(project.id, preview.id, guard, { accountConfirmed: true }),
  ).rejects.toMatchObject({
    code: 'ACCOUNT_CONFIRMATION_REQUIRED',
  });
  expect(launched).not.toHaveBeenCalled();

  const confirmed = await service.prepare(input, project, task, guard);
  const run = await service.confirm(project.id, confirmed.id, guard, {
    accountConfirmed: true,
    zeroCreditConfirmed: true,
  });
  await vi.waitFor(() => expect(store.get(project.id, run.id)?.status).toBe('done'), {
    timeout: 7000,
  });
  expect(launched).toHaveBeenCalledTimes(1);
  const receipt = db.db
    .prepare('SELECT admission_json FROM operational_attempts WHERE run_id=?')
    .get(run.id);
  expect(JSON.parse(String(receipt?.admission_json))).toMatchObject({
    currentCreditConfirmation: { origin: 'declared', source: AGY_GOOGLE_ONE_SOURCE, amount: 0 },
  });
  const followup = await service.prepare({ ...input, previousRunId: run.id }, project, task, guard);
  expect(followup.requiresZeroCreditConfirmation).toBe(true);
});

it('retires only a clean and reconstructible managed worktree with a current review', async () => {
  const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
  const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const task = store.repos.tasks.create({
    projectId: project.id,
    title: 'Retire workspace',
    baseSha,
  });
  const worktree = join(folder, 'worktrees', 'retire-fixture');
  await createIsolatedWorktree(root, folder, worktree, baseSha);
  const runId = ulid();
  store.insert({
    id: runId,
    projectId: project.id,
    taskId: task.id,
    target,
    baseSha,
    worktree,
    runtime: 'codex-appserver',
    version: '0.173.0',
    policyVersion: 1,
    source: null,
  });
  const active = store.get(project.id, runId);
  if (!active) throw new Error('Expected managed attempt');
  store.turnStarted(active, null);
  store.rememberNativeSession(runId, 'session-before-exit');
  store.complete(active, {
    status: 'done',
    snapshot: await fixtureTreeSnapshot(worktree),
    checkpoint: false,
    sessionRef: null,
    text: 'Historical evidence',
    error: null,
  });
  expect(
    db.db.prepare('SELECT native_session_ref FROM runs WHERE id=?').get(runId)?.native_session_ref,
  ).toBe('session-before-exit');
  db.db.prepare("UPDATE tasks SET status='completed_verified' WHERE id=?").run(task.id);
  db.db.prepare('UPDATE runs SET ended_at=? WHERE id=?').run('2025-01-01T00:00:00.000Z', runId);
  const storage = new StorageService(store.repos, folder);
  const preview = await storage.worktrees.preview(project.id, runId);
  expect(preview.reasons).toEqual([]);
  const untracked = join(worktree, 'untracked.txt');
  await writeFile(untracked, 'do not delete');
  expect((await storage.worktrees.preview(project.id, runId)).reasons).toContain(
    'worktree_contains_changes',
  );
  await expect(
    storage.worktrees.remove(project.id, runId, preview.digest, () => undefined),
  ).rejects.toThrow('protected');
  expect(await readFile(untracked, 'utf8')).toBe('do not delete');
  await unlink(untracked);
  const endWork = storage.beginWork();
  expect((await storage.worktrees.preview(project.id, runId)).reasons).toContain('active_sessions');
  endWork();
  await storage.worktrees.remove(project.id, runId, preview.digest, () => undefined);
  expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('committed');
  expect(store.get(project.id, runId)).toMatchObject({
    worktree: null,
    result: 'Historical evidence',
  });
  expect(
    db.db.prepare('SELECT state FROM retained_worktrees WHERE path=?').get(worktree)?.state,
  ).toBe('removed');
}, 15_000);

it('records a recurring impasse and preserves produced files across a confirmed rewind', async () => {
  const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
  const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const task = store.repos.tasks.create({
    projectId: project.id,
    title: 'Inspect rewind',
    baseSha,
  });
  const worktree = join(folder, 'worktrees', 'test-rewind');
  await mkdir(join(folder, 'worktrees'));
  await createIsolatedWorktree(root, folder, worktree, baseSha);
  await writeFile(join(root, 'source.txt'), 'live project draft');
  await writeFile(join(worktree, 'source.txt'), 'isolated agent edit');
  await writeFile(join(worktree, 'new.txt'), 'isolated untracked output');
  const snapshot = await fixtureTreeSnapshot(worktree);
  let id = '';
  for (let counter = 1; counter <= 3; counter += 1) {
    id = ulid();
    store.insert({
      id,
      projectId: project.id,
      taskId: task.id,
      target,
      runtime: 'codex-appserver',
      version: '0.173.0',
      baseSha,
      worktree,
      policyVersion: 3,
      source: null,
      binding: {
        projectId: project.id,
        projectRoot: root,
        action: 'isolated_write_session',
        target,
        accountRef: 'fixture-account',
        workspaceRef: 'fixture-workspace',
        revision: 'fixture',
        generation: 1,
      },
    });
    const run = store.get(project.id, id);
    if (!run) throw new Error('Missing rewind fixture run.');
    store.complete(run, {
      status: 'failed',
      sessionRef: 'fixture-thread',
      text: null,
      snapshot,
      error: 'Fixture failure',
      checkpoint: false,
    });
    expect(store.recordFailure(run, 'fixture_failed')?.type).toBe(
      counter === 3 ? 'task.impasse' : undefined,
    );
  }
  expect(store.hasImpasse(project.id, task.id, target)).toBe(true);
  const rewind = new AssistedRewind(store, folder, () => undefined);
  const plan = await rewind.plan(project, id);
  expect(plan.paths).toEqual(['new.txt', 'source.txt']);
  await writeFile(join(worktree, 'new.txt'), 'changed since preview');
  await expect(rewind.apply(project, id, plan.digest, () => undefined)).rejects.toMatchObject({
    code: 'REWIND_CHANGED',
  });
  const approved = await rewind.plan(project, id);
  const outcome = await rewind.apply(project, id, approved.digest, () => undefined);
  expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('live project draft');
  expect(await readFile(join(worktree, 'new.txt'), 'utf8')).toBe('changed since preview');
  expect(await readFile(join(outcome.replacementPath, 'source.txt'), 'utf8')).toBe('committed');
  expect(store.get(project.id, id)?.capsule?.worktree).toBe(outcome.replacementPath);
  expect(rewind.history(project.id, id)).toEqual([
    expect.objectContaining({ previousPath: worktree }),
  ]);
  expect(store.hasImpasse(project.id, task.id, target)).toBe(false);
  const selection = { checkpointId: outcome.checkpointId, paths: ['new.txt'] };
  const restoredPlan = await rewind.recoveryPlan(
    project,
    id,
    selection.checkpointId,
    selection.paths,
  );
  expect(restoredPlan.selection).toEqual([{ path: 'new.txt', action: 'copy' }]);
  await expect(
    rewind.recoveryPlan(project, id, outcome.checkpointId, ['../source.txt']),
  ).rejects.toThrow();
  const restored = await rewind.apply(project, id, restoredPlan.digest, () => undefined, selection);
  expect(await readFile(join(restored.replacementPath, 'new.txt'), 'utf8')).toBe(
    'changed since preview',
  );
  expect(await readFile(join(restored.replacementPath, 'source.txt'), 'utf8')).toBe('committed');
  expect(store.get(project.id, id)?.checkpointId).toBe(restored.checkpointId);
  await expect(readFile(join(outcome.replacementPath, 'new.txt'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  expect(await readFile(join(worktree, 'source.txt'), 'utf8')).toBe('isolated agent edit');
}, 20_000);

it('binds a manually attributed turn to an actual interactive session and immutable Git evidence', async () => {
  const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['claude'] });
  const task = store.repos.tasks.create({
    projectId: project.id,
    title: 'Manual check',
    baseSha: 'UNBORN',
  });
  const { id: sessionId } = store.repos.sessions.create({
    projectId: project.id,
    provider: 'claude',
    requestedModel: 'interactive',
    role: 'interactive',
    worktree: root,
  });
  const turns = new ManualTurns(store.repos);
  const input = {
    projectId: project.id,
    sessionId,
    taskId: task.id,
    summary: 'APP_SECRET=my-sensitive-text\nExecuted manually.',
  };
  await expect(turns.record(project, input, () => undefined)).rejects.toMatchObject({
    code: 'MANUAL_TURN_UNAVAILABLE',
  });
  db.db
    .prepare('INSERT INTO interactive_sessions (session_id,statusline,started_at) VALUES (?,0,?)')
    .run(sessionId, new Date().toISOString());
  const turn = await turns.record(project, input, () => undefined);
  expect(turn.summary).toContain('APP_SECRET=[REDACTED]');
  expect(turn.verificationStatus).toBeNull();
  expect(await turns.assertTree(project, turn.id, task.id)).toEqual(turn);
  await expect(turns.assertTree(project, turn.id, 'different-task')).rejects.toThrow();
  await writeFile(join(root, 'source.txt'), 'after recorded turn');
  await expect(turns.assertTree(project, turn.id, task.id)).rejects.toMatchObject({
    code: 'MANUAL_TURN_CHANGED',
  });
}, 20_000);

it('cannot combine resumed cache measurements from different authenticated contexts', () => {
  const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
  const task = store.repos.tasks.create({
    projectId: project.id,
    title: 'Cache scope',
    baseSha: '0'.repeat(40),
  });
  const contexts = store.repos.providerContexts;
  function observe(workspace: string) {
    const auth = nativeEvidence(project, workspace).authorization;
    if (!auth) throw new Error('Missing fixture context.');
    const found = contexts.finishDiscovery(contexts.beginDiscovery('codex'), auth.identity);
    if (!found?.accountRef || !found.workspaceRef) throw new Error('Fixture context unavailable.');
    return { ...found, accountRef: found.accountRef, workspaceRef: found.workspaceRef };
  }
  const contextA = observe('workspace-A');
  const contextB = observe('workspace-B');
  function record(context: typeof contextA, resumed: boolean, parentSessionId?: string) {
    const id = ulid();
    const sessionId = store.insert({
      id,
      projectId: project.id,
      taskId: task.id,
      target,
      runtime: 'codex-appserver',
      version: '0.173.0',
      baseSha: task.baseSha,
      worktree: root,
      policyVersion: 1,
      source: null,
      parentSessionId,
      binding: {
        ...context,
        projectId: project.id,
        projectRoot: root,
        target,
        revision: 'fixture',
      },
    });
    const run = store.get(project.id, id);
    if (!run) throw new Error('Missing cache fixture run.');
    store.append(run, 'operation.started', { promptDigest: 'fixture', nativeResume: resumed });
    store.append(run, 'usage.turn', {
      model: target.model,
      input: resumed ? 30 : 90,
      cacheRead: resumed ? 70 : 10,
      cacheWrite: 0,
      isSubagent: false,
    });
    db.db
      .prepare(
        "UPDATE sessions SET state='done', effective_model=?, ended_at='2026-01-01T00:00:00.000Z' WHERE id=?",
      )
      .run(target.model, sessionId);
    db.db.prepare("UPDATE events SET ts='2026-01-01T00:00:20.000Z' WHERE run_id=?").run(id);
    return sessionId;
  }
  for (let index = 0; index < 10; index += 1) {
    const first = record(contextA, false);
    record(contextB, true, first);
  }
  expect(calibrateProjectCache(db, project.id)).toEqual([]);
  for (let index = 0; index < 10; index += 1) {
    const first = record(contextB, false);
    record(contextB, true, first);
  }
  const profiles = calibrateProjectCache(db, project.id);
  expect(profiles).toHaveLength(1);
  expect(profiles[0]?.result).toMatchObject({ passed: true, pairs: 10, ttlSec: 20 });
  store.repos.settings.set(`cache_calibration:${project.id}`, profiles);
  expect(activeCacheProfiles(store.repos, project.id)).toHaveLength(1);
  observe('workspace-A');
  expect(activeCacheProfiles(store.repos, project.id)).toEqual([]);
});

describe('native provider control boundary', () => {
  it.each(['plain folder', 'unborn repository'])(
    'preserves local documents and isolates approved edits in a %s',
    async (kind) => {
      const local = join(folder, kind);
      await mkdir(local);
      if (kind === 'unborn repository') execFileSync('git', ['init', local]);
      const project = store.repos.projects.add({ rootPath: local, allowedProviders: ['codex'] });
      await writeFile(join(local, 'PLANO_PORTFOLIO.md'), 'work in progress');
      await writeFile(join(local, '.gitignore'), 'cache/\n');
      const tasks = new TasksService({
        projectsRepo: store.repos.projects,
        tasksRepo: store.repos.tasks,
      });
      const task = await tasks.create({ projectId: project.id, title: 'Revisar plano local' });
      expect(task.baseSha).toBe('UNBORN');
      const { repository, head } = await operationalBaseline(project, folder);
      const worktreeParent = join(folder, 'worktrees');
      await mkdir(worktreeParent, { recursive: true });
      const isolated = join(worktreeParent, 'context-test');
      await createIsolatedWorktree(repository, folder, isolated, head);
      const approve = vi.fn(async () => true);
      const tools = projectFileTools(local, true, new AbortController().signal, async () => {}, {
        root: isolated,
        base: head,
        gitConfig: [],
        approve,
      });
      const call = (name: string, args: object) =>
        tools.find((tool) => tool.name === name)?.call(args);
      const name = 'PLANO_PORTFOLIO.md';
      expect(await call('list_project_files', { path: '' })).toMatchObject({
        entries: expect.arrayContaining(
          [{ name }, { name: '.gitignore' }].map(({ name }) => expect.objectContaining({ name })),
        ),
      });
      const read = (await call('read_project_text', { path: name })) as {
        content: string;
        sha256: string;
      };
      expect(read.content).toBe('work in progress');
      await call('save_project_text', {
        path: name,
        content: 'agent proposal',
        sha256: read.sha256,
      });
      await call('save_project_text', { path: 'specs/next.md', content: '# Next', sha256: null });
      expect(approve).toHaveBeenCalledTimes(2);
      expect(await call('read_project_text', { path: name })).toMatchObject({
        content: 'agent proposal',
        source: 'isolated',
      });
      expect(await call('read_project_text', { path: name, source: 'local' })).toMatchObject({
        content: 'work in progress',
        source: 'local',
      });
      expect(await readFile(join(isolated, 'specs', 'next.md'), 'utf8')).toBe('# Next');
      await expect(readFile(join(local, 'specs', 'next.md'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
    20_000,
  );
  it('uses a personal scope only if native identity explicitly declares it and keeps attestations scoped', () => {
    const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
    const repo = store.repos.providerContexts;
    const observation = {
      nativeAccountId: 'native-account',
      nativeWorkspaceId: null,
      mode: 'subscription' as const,
      plan: 'codex:plus' as const,
      planRaw: 'plus',
      source: 'native-test',
    };
    repo.finishDiscovery(repo.beginDiscovery('codex'), observation);
    expect(repo.current('codex')).toBeNull();
    const personal = repo.finishDiscovery(repo.beginDiscovery('codex'), {
      ...observation,
      accountKind: 'personal',
    });
    expect(personal?.workspaceRef).toMatch(/^[a-f0-9]{64}$/);
    expect(repo.attest(project.id, 'codex', 'test_billing_off', true)).toBe(true);
    expect(repo.current('codex')?.evidence.attestations).toEqual(
      expect.arrayContaining([expect.objectContaining({ projectId: project.id, value: true })]),
    );
    repo.finishDiscovery(repo.beginDiscovery('codex'), {
      ...observation,
      nativeWorkspaceId: 'team',
    });
    expect(repo.current('codex')?.evidence.attestations).toEqual([]);
  });
  it('reconciles the ACP options from the M0 recording before attempting a turn', async () => {
    const file = new URL(
      '../../../../fixtures/antigravity/1.5.23/interrupt/stream.ndjson',
      import.meta.url,
    );
    const frames = (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(JSON.parse(line).line));
    const initialize = frames[1]?.result;
    const session = frames[3]?.result;
    let options = session.configOptions as Array<{ id: string; currentValue: string }>;
    let incoming: NotificationHandler | undefined;
    let permission: ServerRequestHandler | undefined;
    let testWrite = false;
    let testDirectMcp = false;
    let emitAnswer = true;
    const transport = vi.fn(async (method: string, raw: unknown) => {
      const params = raw as { configId: string; value: string };
      if (method === 'initialize')
        return {
          ...initialize,
          agentCapabilities: { ...initialize.agentCapabilities, mcpCapabilities: { http: true } },
        };
      if (method === 'session/new') {
        options = testWrite
          ? session.configOptions.map((option: { id: string; currentValue: string }) =>
              option.id === 'mode' ? { ...option, currentValue: 'accept-edits' } : option,
            )
          : session.configOptions;
        return { ...session, configOptions: options };
      }
      if (method === 'session/set_config_option') {
        options = options.map((option) =>
          option.id === params.configId ? { ...option, currentValue: params.value } : option,
        );
        return { configOptions: options };
      }
      if (method !== 'session/prompt') throw new Error(method);
      if (testDirectMcp) {
        // Shape observed by replaying the failed 1.5.29 session. An MCP read
        // arrives as "execute"; the permission envelope may omit its input.
        const sessionId = session.sessionId;
        const toolCall = {
          toolCallId: 'read-qa',
          kind: 'execute',
          name: 'call_mcp_tool',
          rawInput: {
            ServerName: 'hs',
            ToolName: 'read_project_text',
            Arguments: { path: 'PLANO_PORTFOLIO.md' },
          },
        };
        incoming?.('session/update', {
          sessionId,
          update: { sessionUpdate: 'tool_call', ...toolCall },
        });
        const options = [
          { kind: 'allow_always', optionId: 'forever' },
          { kind: 'allow_once', optionId: 'once' },
          { kind: 'reject_once', optionId: 'no' },
        ];
        const ask = (call: object, choices = options) =>
          permission?.(
            'session/request_permission',
            { sessionId, toolCall: call, options: choices },
            5,
          );
        const blocked = { outcome: { outcome: 'selected', optionId: 'no' } };
        const minimal = { toolCallId: toolCall.toolCallId, kind: 'execute' };
        expect(await ask({ ...minimal, name: 'run_command' })).toEqual(blocked);
        expect(
          await ask({ ...toolCall, rawInput: { ...toolCall.rawInput, ServerName: 'external' } }),
        ).toEqual(blocked);
        expect(
          await ask({
            ...toolCall,
            rawInput: { ...toolCall.rawInput, ToolName: 'save_project_text' },
          }),
        ).toEqual(blocked);
        expect(
          await ask(
            toolCall,
            options.filter((row) => row.kind !== 'allow_once'),
          ),
        ).toEqual(blocked);
        expect(await ask(minimal)).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
        expect(await ask(minimal)).toEqual(blocked);
        incoming?.('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: toolCall.toolCallId,
            status: 'completed',
          },
        });
        expect(
          await ask({
            ...toolCall,
            toolCallId: 'cmd',
            rawInput: {
              ServerName: 'hs',
              ToolName: 'run_project_command',
              Arguments: { command: 'node --test' },
            },
          }),
        ).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
      }
      incoming?.('session/update', {
        sessionId: session.sessionId,
        update: { sessionUpdate: 'tool_call', toolCallId: 'mcp-1', kind: 'execute', content: [] },
      });
      incoming?.('session/update', {
        sessionId: session.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'mcp-1',
          status: 'completed',
          content: [{ type: 'content' }],
        },
      });
      expect(
        await permission?.(
          'session/request_permission',
          {
            sessionId: session.sessionId,
            toolCall: { toolCallId: 'command', kind: 'execute' },
            options: [{ kind: 'reject_once', optionId: 'no' }],
          },
          4,
        ),
      ).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
      expect(await permission?.('session/request_permission', {}, 1)).toEqual({
        outcome: { outcome: 'cancelled' },
      });
      if (!testWrite) {
        expect(
          await permission?.(
            'session/request_permission',
            {
              sessionId: session.sessionId,
              toolCall: { toolCallId: 'read', kind: 'read', locations: [{ path: 'source.txt' }] },
              options: [{ kind: 'allow_once', optionId: 'once' }],
            },
            2,
          ),
        ).toEqual({ outcome: { outcome: 'cancelled' } });
      }
      if (testWrite) {
        const patch = {
          sessionId: session.sessionId,
          toolCall: {
            toolCallId: 'edit-once',
            kind: 'edit',
            locations: [{ path: 'source.txt' }],
            content: [
              { type: 'diff', path: 'source.txt', oldText: 'committed', newText: 'edited' },
            ],
          },
          options: [
            { kind: 'allow_always', optionId: 'forever' },
            { kind: 'allow_once', optionId: 'once' },
          ],
        };
        const granted = await permission?.('session/request_permission', patch, 2);
        expect(granted).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
        expect(await permission?.('session/request_permission', patch, 3)).toEqual({
          outcome: { outcome: 'cancelled' },
        });
        expect(
          await permission?.(
            'session/request_permission',
            { ...patch, toolCall: { ...patch.toolCall, kind: 'execute' } },
            4,
          ),
        ).toEqual({ outcome: { outcome: 'cancelled' } });
      }
      if (emitAnswer)
        incoming?.('session/update', {
          sessionId: session.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'M0-compatible result' },
          },
        });
      return { stopReason: 'end_turn' };
    });
    const peer = {
      request: transport,
      onNotification: (fn: NotificationHandler) => {
        incoming = fn;
        return () => {};
      },
      onServerRequest: (fn: ServerRequestHandler) => {
        permission = fn;
        return () => {};
      },
    } as unknown as JsonlPeerLike;
    const request = {
      target: { ...target, provider: 'antigravity' as const, model: 'gemini-4-hydrogen' },
      prompt: 'Inspect the test fixture.',
      worktree: root,
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      beforeSend: vi.fn(async () => {
        throw new Error('coverage not proved');
      }),
    };
    await expect(runAcp(peer, request)).rejects.toThrow('coverage not proved');
    expect(transport.mock.calls.some(([method]) => method === 'session/prompt')).toBe(false);
    await expect(runAcp(peer, request, '1.5.29')).rejects.toThrow(
      'ACP version has not been validated',
    );
    const readApproval = vi.fn(async () => true);
    await expect(
      runAcp(peer, { ...request, approveTool: readApproval, beforeSend: async () => {} }),
    ).resolves.toMatchObject({
      status: 'done',
      effectsUnknown: false,
      text: 'M0-compatible result',
    });
    expect(readApproval).not.toHaveBeenCalled();
    expect(request.onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tool_finished', id: 'mcp-1' }),
    );
    testWrite = true;
    const approveTool = vi.fn(async () => true);
    const bridgeUrl = `http://127.0.0.1:5720/${'a'.repeat(64)}/mcp`;
    const waitForBridge = vi.fn(async () => {});
    await expect(
      runAcp(peer, {
        ...request,
        access: 'isolated_write',
        approveTool,
        bridgeUrl,
        waitForBridge,
        beforeSend: async () => {},
      }),
    ).resolves.toMatchObject({ status: 'done' });
    expect(approveTool).toHaveBeenCalledExactlyOnceWith(
      'isolated_patch',
      ['source.txt'],
      'source.txt\n- committed\n+ edited',
    );
    expect(transport).toHaveBeenCalledWith(
      'session/new',
      expect.objectContaining({
        mcpServers: [{ type: 'http', name: 'hs', url: bridgeUrl, headers: [] }],
      }),
    );
    expect(waitForBridge).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledWith(
      'session/set_config_option',
      expect.objectContaining({ value: 'default' }),
    );
    testWrite = false;
    testDirectMcp = true;
    await expect(
      runAcp(peer, {
        ...request,
        directChat: true,
        bridgeUrl,
        commandAccess: true,
        projectToolNames: ['read_project_text', 'run_project_command'],
        waitForBridge,
        beforeSend: async () => {},
      }),
    ).resolves.toMatchObject({ status: 'done', effectsUnknown: false });
    testDirectMcp = false;
    emitAnswer = false;
    await expect(
      runAcp(peer, { ...request, directChat: true, beforeSend: async () => {} }),
    ).resolves.toMatchObject({ status: 'failed', failureCode: 'provider_no_response', text: null });
  });
  it('does not turn Codex account, catalog and quota into exact coverage', async () => {
    const request = vi.fn(async (method: string) => {
      if (method === 'account/read')
        return {
          userId: 'uid',
          account: { type: 'chatgpt', planType: 'plus', workspaceName: 'Personal' },
        };
      if (method === 'model/list')
        return {
          data: [{ model: target.model, supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }],
        };
      return {
        ordinaryUsageAllowed: true,
        accountId: 'unbound-usage-id',
        rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 } },
      };
    });
    const data = await observeCodex({ request } as unknown as CodexPeer, '0.173.0');
    expect(data.connection).toMatchObject({
      auth: 'subscription',
      accountObserved: true,
      stableWorkspaceObserved: false,
      ordinaryUsageAllowed: true,
      models: [{ id: target.model }],
      coverage: 'unverified',
    });
    expect(data.authorization).toBeNull();
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      'account/read',
      'model/list',
      'account/rateLimits/read',
    ]);
  });

  it('requires the recorded credit command with zero API tokens and turns', async () => {
    const raw = JSON.parse(
      await readFile(
        new URL('../../../../fixtures/antigravity/1.5.23/credit-read/result.json', import.meta.url),
        'utf8',
      ),
    );
    expect(antigravityCreditBalance(raw)).toBe(0);
    expect(antigravityCreditBalance({ ...raw, num_turns: 1 })).toBeUndefined();
    expect(antigravityCreditBalance({ ...raw, usage: { total_tokens: 1 } })).toBeUndefined();
    expect(
      antigravityCreditBalance({ ...raw, command: { name: 'credits', data: {} } }),
    ).toBeUndefined();
    expect(
      antigravityCreditBalance({
        ...raw,
        command: { name: 'credits', data: { remaining_credits: 4 } },
      }),
    ).toBe(4);
  });

  it('composes Codex coverage from the M0 quota response and streams two operational turns on one native thread', {
    timeout: 20_000,
  }, async () => {
    const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Read the project',
      baseSha: 'fixture',
    });
    const recording = await readFile(
      new URL('../../../../fixtures/codex/0.173.0/quota-read/stream.ndjson', import.meta.url),
      'utf8',
    );
    const frames = recording
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line))
      .filter(({ dir }) => dir === 'in')
      .map(({ line }) => JSON.parse(line));
    const limits = frames.find(({ result }) => result?.ordinaryUsageAllowed === true).result;
    const liveUpdate = frames.find(({ method }) => method === 'account/rateLimits/updated').params;
    const methods: string[] = [];
    const seenThreads: string[] = [];
    let emitted = 0;
    let charged = false;
    let suppliedBalance: string | null | undefined = null;
    const adapter: OperationalAdapter = {
      provider: 'codex',
      runtime: 'codex-appserver',
      composesCoverage: true,
      supportsReadOnlyAdmission: (version) => version === '0.173.0',
      async open(cwd) {
        let onMessage: NotificationHandler | undefined;
        const peer = {
          request: async (method: string, params: { threadId?: string }) => {
            methods.push(method);
            switch (method) {
              case 'account/read':
                return { userId: 'qa-id', account: { type: 'chatgpt', planType: 'team' } };
              case 'model/list':
                return {
                  data: [
                    {
                      model: target.model,
                      supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
                    },
                  ],
                };
              case 'account/rateLimits/read': {
                const response = structuredClone(limits);
                for (const reading of [response.rateLimits, response.rateLimitsByLimitId.codex]) {
                  reading.primary.resetsAt = Math.floor(Date.now() / 1000) + 600;
                  reading.secondary.resetsAt = Math.floor(Date.now() / 1000) + 3600;
                  reading.credits.hasCredits = charged;
                  reading.credits.balance = suppliedBalance;
                }
                return response;
              }
              case 'thread/read':
                return { thread: { id: 'native-thread', cwd, status: { type: 'idle' } } };
              case 'thread/start':
              case 'thread/resume':
                return {
                  thread: { id: 'native-thread' },
                  cwd,
                  model: target.model,
                  modelProvider: 'openai',
                  serviceTier: 'default',
                  approvalPolicy: 'never',
                  sandbox: { type: 'readOnly', networkAccess: false },
                };
              case 'turn/start': {
                const turnId = `turn-${++emitted}`;
                seenThreads.push(params.threadId ?? '');
                setTimeout(
                  () =>
                    onMessage?.('item/agentMessage/delta', {
                      threadId: 'native-thread',
                      turnId,
                      delta: 'Working on the project.\nStill reading.',
                    }),
                  10,
                );
                setTimeout(() => onMessage?.('account/rateLimits/updated', liveUpdate), 25);
                setTimeout(
                  () =>
                    onMessage?.('turn/completed', {
                      threadId: 'native-thread',
                      turn: { id: turnId, status: 'completed' },
                    }),
                  350,
                );
                return { turn: { id: turnId } };
              }
            }
            throw new Error(method);
          },
          onNotification(listener: NotificationHandler) {
            onMessage = listener;
            return () => {
              onMessage = undefined;
            };
          },
          onServerRequest: () => () => undefined,
        } as unknown as CodexPeer;
        return {
          probe: (scope) => observeCodex(peer, '0.173.0', scope),
          run: (request) => runCodex(peer, request),
          close: async () => undefined,
        };
      },
    };
    service = new OperationalService(store, folder, () => undefined, {
      codex: adapter,
      claude: adapter,
      antigravity: adapter,
    });
    const input = { projectId: project.id, taskId: task.id, target, prompt: 'Read source.txt.' };
    const first = await service.prepare(input, project, task, guard);
    expect(first).toMatchObject({
      authorization: 'requires_confirmation',
      coverageBasis: { plan: 'codex:team', source: 'observed' },
    });
    const run = await service.confirm(project.id, first.id, guard);
    await vi.waitFor(
      () =>
        expect(store.get(project.id, run.id)).toMatchObject({
          status: 'running',
          result: 'Working on the project.',
        }),
      { interval: 10, timeout: 5000 },
    );
    await vi.waitFor(() => expect(store.get(project.id, run.id)?.status).toBe('done'), {
      timeout: 5000,
    });
    const next = await service.prepare(
      { ...input, prompt: 'Explain that line.', previousRunId: run.id },
      project,
      task,
      guard,
    );
    const follow = await service.confirm(project.id, next.id, guard);
    await vi.waitFor(
      () =>
        expect(store.get(project.id, follow.id)).toMatchObject({
          status: 'done',
          conversationId: run.conversationId,
          previousRunId: run.id,
          prompt: 'Explain that line.',
        }),
      { timeout: 5000 },
    );
    expect(seenThreads).toEqual(['native-thread', 'native-thread']);
    expect(methods).toContain('thread/resume');
    charged = true;
    const denied = await service.prepare(input, project, task, guard);
    expect(denied.authorization).toBe('awaiting_native_evidence');
    await expect(service.confirm(project.id, denied.id, guard)).rejects.toThrow(
      'Authenticated coverage',
    );
    charged = false;
    for (const balance of ['0.05', undefined]) {
      suppliedBalance = balance;
      expect((await service.prepare(input, project, task, guard)).authorization).toBe(
        'awaiting_native_evidence',
      );
    }
    expect(emitted).toBe(2);
  });

  it('replays the Claude M0 model mismatch and stops on an explicit exhausted window', async () => {
    const file = new URL(
      '../../../../fixtures/claude/2.1.334/single-turn/stream.ndjson',
      import.meta.url,
    );
    const onPolicyViolation = vi.fn();
    const stop = vi.fn();
    const request = {
      target: { ...claudeTarget, model: 'claude-haiku-5-5' },
      worktree: root,
      prompt: 'Fixture',
      signal: new AbortController().signal,
      beforeSend: async () => undefined,
      onEvent: vi.fn(),
      onPolicyViolation,
    };
    const replay = claudeStreamReceiver('2.1.334', request, stop);
    for (const line of (await readFile(file, 'utf8')).trim().split(/\r?\n/)) {
      const frame = JSON.parse(line);
      if (frame.dir === 'in') replay.receive(JSON.parse(frame.line));
    }
    expect(claudePlanTargetApproved(request.target.model)).toBe(false);
    expect(onPolicyViolation).toHaveBeenCalledWith('target');
    expect(replay.finish()).toMatchObject({ status: 'failed' });
    const quota = claudeStreamReceiver('2.1.334', request, stop);
    quota.receive({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'rejected',
        resetsAt: 1796431200,
        overageStatus: 'rejected',
        isUsingOverage: false,
      },
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(quota.finish()).toMatchObject({
      status: 'waiting_quota',
      retryAt: new Date(1796431200 * 1000).toISOString(),
    });
  });

  it('does not send turn/start until exact sandbox, target and admission agree', async () => {
    let notify: NotificationHandler | undefined;
    const transport = vi.fn(async (method: string) => {
      if (method === 'thread/start')
        return {
          thread: { id: 'thread' },
          model: target.model,
          cwd: root,
          modelProvider: 'openai',
          serviceTier: 'default',
          reasoningEffort: 'low',
          approvalPolicy: 'never',
          sandbox: { type: 'readOnly', networkAccess: false },
        };
      notify?.('item/agentMessage/delta', {
        threadId: 'thread',
        turnId: 'turn',
        delta: 'verified response',
      });
      notify?.('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
      return { turn: { id: 'turn' } };
    });
    const peer = {
      request: transport,
      onNotification(handler: NotificationHandler) {
        notify = handler;
        return () => {
          notify = undefined;
        };
      },
      onServerRequest: () => () => {},
    } as unknown as CodexPeer;
    const turn = {
      worktree: root,
      target,
      prompt: 'Fixture task',
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      beforeSend: async () => {
        throw new Error('Denied by revalidation');
      },
    };
    await expect(runCodex(peer, turn)).rejects.toThrow('Denied by revalidation');
    expect(transport.mock.calls.map(([method]) => method)).toEqual(['thread/start']);
    const result = await runCodex(peer, { ...turn, async beforeSend() {} });
    expect(result).toMatchObject({
      status: 'done',
      text: 'verified response',
      effectsUnknown: false,
    });
  });

  it('uses the coordinator bridge to queue one scoped peer and admits it as a new session exactly once', async () => {
    const project = store.repos.projects.add({
      rootPath: root,
      allowedProviders: ['codex', 'claude'],
    });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Scoped peer review',
      baseSha: '0'.repeat(40),
    });
    await writeFile(join(root, 'PLANO_PORTFOLIO.md'), 'draft before delegation');
    const call = async (bridge: string, method: string, params: object = {}, origin?: string) =>
      fetch(bridge, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(origin ? { Origin: origin } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
    const readPlan = async (bridge: string) => {
      const result = await (
        await call(bridge, 'tools/call', {
          name: 'read_project_text',
          arguments: { path: 'PLANO_PORTFOLIO.md' },
        })
      ).json();
      return JSON.parse(result.result.content[0].text);
    };
    const proofs = async (provider: 'codex' | 'claude') => {
      const proof = nativeEvidence(
        project,
        'workspace-A',
        provider === 'codex' ? target : claudeTarget,
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      return proof;
    };
    let observedBridge = '';
    const codex: OperationalAdapter = {
      provider: 'codex',
      runtime: 'codex-appserver',
      supportsReadOnlyAdmission: () => true,
      async open() {
        return {
          probe: async () => proofs('codex'),
          async run(request) {
            await request.beforeSend();
            const bridge = request.bridgeUrl ?? '';
            observedBridge = bridge;
            expect((await call(bridge, 'initialize', {}, 'http://localhost')).status).toBe(404);
            expect(
              (await call(bridge, 'initialize', { protocolVersion: '2025-06-18' })).status,
            ).toBe(200);
            const list = await (await call(bridge, 'tools/list')).json();
            expect(list.result.tools.map((tool: { name: string }) => tool.name)).toContain(
              'hs_delegate_peer',
            );
            expect(await readPlan(bridge)).toMatchObject({
              content: 'draft before delegation',
              source: 'local',
            });
            const args = { role: 'review', target: claudeTarget, prompt: 'Review scoped changes.' };
            const requestPeer = async (arguments_: object) =>
              (
                await call(bridge, 'tools/call', {
                  name: 'hs_delegate_peer',
                  arguments: arguments_,
                })
              ).json();
            expect((await requestPeer({ ...args, target })).result.isError).toBe(true);
            expect((await requestPeer({ ...args, access: 'isolated_write' })).result.isError).toBe(
              true,
            );
            expect((await requestPeer(args)).result.isError).toBeUndefined();
            expect((await requestPeer(args)).result.isError).toBe(true);
            expect(
              (await requestPeer({ ...args, role: 'implementation', access: 'isolated_write' }))
                .result.isError,
            ).toBeUndefined();
            return {
              status: 'done',
              effectsUnknown: false,
              sessionRef: 'coordinator-native',
              text: 'Queued a review.',
            };
          },
          async close() {},
        };
      },
    };
    const claude: OperationalAdapter = {
      provider: 'claude',
      runtime: 'claude-streamjson',
      supportsReadOnlyAdmission: () => true,
      async open() {
        return {
          probe: async () => proofs('claude'),
          async run(request) {
            await request.beforeSend();
            const bridge = request.bridgeUrl ?? '';
            await call(bridge, 'initialize', { protocolVersion: '2025-06-18' });
            expect(await readPlan(bridge)).toMatchObject({
              content: 'updated after delegation',
              source: 'local',
            });
            const args = {
              name: 'hs_submit_review',
              arguments: { verdict: 'pass', summary: 'Reviewed scoped files.' },
            };
            const first = await (await call(bridge, 'tools/call', args)).json();
            expect(first.result.isError).toBeUndefined();
            const duplicate = await (await call(bridge, 'tools/call', args)).json();
            expect(duplicate.result.isError).toBe(true);
            expect(request.resumeSession).toBeUndefined();
            return {
              status: 'done',
              effectsUnknown: false,
              sessionRef: 'peer-native',
              text: 'Reviewed.',
            };
          },
          async close() {},
        };
      },
    };
    const route = () => ({
      ...guard(),
      coordinator: {
        provider: 'codex' as const,
        model: target.model,
        mode: 'semi_autonomous' as const,
        budget: 2,
        depth: 2,
      },
    });
    service = new OperationalService(store, folder, () => undefined, {
      codex,
      claude,
      antigravity: codex,
    });
    await service.probe('codex');
    await service.probe('claude');
    const proposal = await service.prepare(
      {
        projectId: project.id,
        taskId: task.id,
        target,
        prompt: 'Coordinate the review.',
        coordinator: 'semi_autonomous',
      },
      project,
      task,
      route,
    );
    const parent = await service.confirm(project.id, proposal.id, route);
    await vi.waitFor(() => expect(store.get(project.id, parent.id)?.status).toBe('done'), {
      timeout: 5000,
    });
    await expect(call(observedBridge, 'tools/list')).rejects.toThrow();
    const next = service.delegations.findAutomatic(project.id);
    expect(next).toBeDefined();
    if (!next) throw new Error('Missing delegation');
    expect(next.access).toBe('read_only');
    const write = service.delegations
      .list(project.id)
      .find((ticket) => ticket.access === 'isolated_write');
    if (!write) throw new Error('Missing isolated write ticket');
    const pendingWrite = await service.prepareDelegation(project, write.id, route);
    expect(pendingWrite.authorization).toBe('awaiting_native_evidence');
    const approved = await service.prepareDelegation(project, next.id, route);
    const duplicate = await service.prepareDelegation(project, next.id, route);
    await writeFile(join(root, 'PLANO_PORTFOLIO.md'), 'updated after delegation');
    const peer = await service.confirm(project.id, approved.id, route);
    await vi.waitFor(() => expect(store.get(project.id, peer.id)?.status).toBe('done'), {
      timeout: 5000,
    });
    await expect(service.confirm(project.id, duplicate.id, route)).rejects.toThrow(
      /already resolved/i,
    );
    expect(
      store.repos.sessions.list(project.id).find(({ id }) => id === peer.sessionId)
        ?.parentSessionId,
    ).toBe(parent.sessionId);
    expect(service.delegations.get(project.id, next.id).childRunId).toBe(peer.id);
  }, 20_000);

  it.each([
    [claudeTarget, false],
    [agyTarget, false],
    [claudeTarget, true],
  ] as const)(
    'enforces MCP delegation scope for %j (individual %s)',
    async (destination, individual) => {
      const project = store.repos.projects.add({
        rootPath: root,
        allowedProviders: [destination.provider, 'codex'],
      });
      const task = store.repos.tasks.create({
        projectId: project.id,
        title: 'Cross-provider coordinator',
        baseSha: 'UNBORN',
      });
      const discover = async () => {
        const observation = nativeEvidence(project, 'workspace-A', destination);
        await new Promise((resolve) => setTimeout(resolve, 30));
        return observation;
      };
      const adapter: OperationalAdapter = {
        provider: destination.provider,
        runtime: destination.provider === 'claude' ? 'claude-streamjson' : 'agy-acp',
        supportsReadOnlyAdmission: () => true,
        async open() {
          return {
            probe: discover,
            async run(request) {
              await request.beforeSend();
              const call = async (method: string, params: object) => {
                const response = await fetch(request.bridgeUrl ?? '', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
                });
                expect(response.status).toBe(200);
                return response.json();
              };
              await call('initialize', { protocolVersion: '2025-06-18' });
              const read = await call('tools/call', { name: 'hs_task_context', arguments: {} });
              expect(JSON.parse(read.result.content[0].text).taskId).toBe(task.id);
              const foreign = await call('tools/call', {
                name: 'hs_artifact_fetch',
                arguments: {
                  taskId: 'another-task',
                  checkpointId: 'ignored',
                  artifactId: 'a'.repeat(64),
                  byteRange: { start: 0, length: 10 },
                },
              });
              expect(foreign.result.isError).toBe(true);
              const queued = await call('tools/call', {
                name: 'hs_delegate_peer',
                arguments: { target, role: 'review', prompt: 'Review the local change.' },
              });
              expect(queued.result.isError).toBe(individual ? true : undefined);
              return {
                status: 'done',
                effectsUnknown: false,
                sessionRef: 'native-coordinator-fixture',
                text: 'Queued.',
              };
            },
            async close() {},
          };
        },
      };
      service = new OperationalService(store, folder, () => undefined, {
        codex: adapter,
        claude: adapter,
        antigravity: adapter,
      });
      const request = {
        projectId: project.id,
        taskId: task.id,
        target: destination,
        prompt: 'Coordinate.',
        coordinator: 'copilot' as const,
      };
      const route = () => ({
        ...guard(),
        coordinator: {
          individual,
          provider: destination.provider,
          model: destination.model,
          mode: 'copilot' as const,
          budget: 2,
          depth: 2,
        },
      });
      const blocked = await service.prepare(request, project, task, route);
      expect(blocked.authorization).toBe('awaiting_native_evidence');
      await service.probe(destination.provider);
      const proposal = await service.prepare(request, project, task, route);
      const run = await service.confirm(project.id, proposal.id, route);
      await vi.waitFor(() => expect(store.get(project.id, run.id)?.status).toBe('done'), {
        timeout: 5000,
      });
      expect(service.delegations.list(project.id)).toEqual(
        individual
          ? []
          : [expect.objectContaining({ parentRunId: run.id, role: 'review', mode: 'copilot' })],
      );
      expect(service.delegations.findAutomatic(project.id)).toBeUndefined();
    },
    20_000,
  );

  it('persists an isolated worktree, a quota checkpoint, and recovers ambiguous attempts without relaunching', async () => {
    const project = store.repos.projects.add({
      rootPath: root,
      allowedProviders: ['codex', 'claude', 'antigravity'],
    });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Check workspace',
      specRef: 'AC-OPS',
      baseSha: 'UNBORN',
    });
    let localDraft = 'local user draft';
    await writeFile(join(root, 'source.txt'), localDraft);
    let workspace = 'workspace-A';
    let next: 'waiting_quota' | 'done' = 'waiting_quota';
    const launched = vi.fn();
    const discover = async () => {
      const observation = nativeEvidence(project, workspace);
      await new Promise((resolve) => setTimeout(resolve, 25));
      return observation;
    };
    const codex: OperationalAdapter = {
      provider: 'codex',
      runtime: 'codex-appserver',
      supportsReadOnlyAdmission: () => true,
      async open() {
        return {
          probe: discover,
          async run(request) {
            await request.beforeSend();
            launched(request.prompt);
            expect(await readFile(join(request.worktree, 'source.txt'), 'utf8')).toBe('committed');
            const call = async (method: string, params: object) =>
              (
                await fetch(request.bridgeUrl ?? '', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
                })
              ).json();
            await call('initialize', {});
            const local = await call('tools/call', {
              name: 'read_project_text',
              arguments: { path: 'source.txt' },
            });
            expect(JSON.parse(local.result.content[0].text)).toMatchObject({
              content: localDraft,
              source: 'local',
            });
            request.onEvent({ type: 'message', text: 'A streamed fragment' });
            return {
              status: next,
              effectsUnknown: false,
              text: 'Recorded result',
              sessionRef: 'native-thread',
            };
          },
          async close() {},
        };
      },
    };
    const providerMap = {
      codex,
      claude: {
        ...codex,
        provider: 'claude' as const,
        runtime: 'claude-streamjson' as const,
        async open(cwd: string) {
          const transport = await codex.open(cwd);
          return {
            ...transport,
            async probe() {
              const data = nativeEvidence(project, 'claude-workspace', claudeTarget);
              await new Promise((resolve) => setTimeout(resolve, 25));
              return data;
            },
          };
        },
      },
      antigravity: {
        ...codex,
        provider: 'antigravity' as const,
        runtime: 'agy-acp' as const,
        composesCoverage: true,
        async open(cwd: string) {
          const transport = await codex.open(cwd);
          return {
            ...transport,
            async probe() {
              const data = nativeEvidence(project, 'agy-personal', agyTarget);
              await new Promise((resolve) => setTimeout(resolve, 25));
              return data;
            },
          };
        },
      },
    };
    let operations = new OperationalService(store, folder, () => {}, providerMap);
    service = operations;
    const stepId = randomUUID();
    store.repos.taskPlans.save(project.id, task.id, 0, [
      {
        id: stepId,
        title: 'Review workspace',
        body: 'Retain root checkout as evidence.',
        state: 'pending',
        dependencies: [],
        evidence: [],
      },
    ]);
    const input = { projectId: project.id, taskId: task.id, target, prompt: 'Review only', stepId };
    const blocked = await operations.prepare(input, project, task, guard);
    expect(blocked.authorization).toBe('awaiting_native_evidence');
    await expect(operations.confirm(project.id, blocked.id, guard)).rejects.toMatchObject({
      code: 'OPERATION_EVIDENCE_UNAVAILABLE',
    });

    await operations.probe('codex');
    const first = await operations.prepare(input, project, task, guard);
    const admitted = await operations.confirm(project.id, first.id, guard);
    await vi.waitFor(
      () => expect(store.get(project.id, admitted.id)?.status).toBe('waiting_quota'),
      { timeout: 7000 },
    );
    const waiting = store.get(project.id, admitted.id);
    if (!waiting?.checkpointId) throw new Error('Expected quota checkpoint');
    expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('local user draft');
    expect(waiting).toMatchObject({ result: 'Recorded result', queue: { state: 'waiting' } });
    expect(launched).toHaveBeenCalledTimes(1);

    expect(waiting.capsule).toMatchObject({ specRef: 'AC-OPS', sourceRunId: admitted.id });
    const memory = store.repos.projectContext;
    const original = memory.add({
      projectId: project.id,
      taskId: task.id,
      sessionId: waiting.sessionId,
      kind: 'decision',
      body: 'Original decision.',
    });
    memory.add({
      projectId: project.id,
      taskId: task.id,
      sessionId: waiting.sessionId,
      kind: 'decision',
      body: 'Keep the API contract stable.',
      supersedes: original.id,
    });
    const plan = continuationPlan(waiting, [], memory, Date.now());
    expect(plan?.state).toBe('waiting_window');
    expect(plan?.context).toContain('Keep the API contract stable.');
    expect(plan?.context).not.toContain('Original decision.');
    expect(
      continuationPlan(waiting, [], memory, Date.parse(waiting.queue?.nextCheckAt ?? ''))?.state,
    ).toBe('needs_observation');
    const premature = await operations.prepare(
      { ...input, checkpointId: waiting.checkpointId },
      project,
      task,
      guard,
    );
    expect(premature.authorization).toBe('awaiting_native_evidence');
    next = 'done';
    localDraft = 'edited after checkpoint';
    await writeFile(join(root, 'source.txt'), localDraft);
    await operations.probe('claude');
    const codexBefore = store.repos.providerContexts.current('codex');
    const claudeBefore = store.repos.providerContexts.current('claude');
    let automation = new QuotaAutomation(operations);
    const authorization = {
      projectId: project.id,
      runId: waiting.id,
      target: claudeTarget,
      mode: 'transfer' as const,
    };
    const approval = automation.describe(authorization, project, guard);
    expect(() => automation.grant(authorization, '0'.repeat(64), project, guard)).toThrow(
      'Continuation changed',
    );
    automation.grant(authorization, approval.digest, project, guard);
    operations.close();
    db.close();
    db = openDatabase(join(folder, 'db.sqlite'));
    store = new OperationalStore(db, createRepositories(db));
    operations = new OperationalService(store, folder, () => {}, providerMap);
    service = operations;
    automation = new QuotaAutomation(operations);
    await operations.probe('codex');
    await operations.probe('claude');
    const codexAfter = store.repos.providerContexts.current('codex');
    const claudeAfter = store.repos.providerContexts.current('claude');
    expect(codexAfter?.generation).not.toBe(codexBefore?.generation);
    expect(claudeAfter?.generation).not.toBe(claudeBefore?.generation);
    expect(codexAfter?.identityEpoch).toBe(codexBefore?.identityEpoch);
    expect(claudeAfter?.identityEpoch).toBe(claudeBefore?.identityEpoch);
    if (!codexAfter?.accountRef || !codexAfter.workspaceRef)
      throw new Error('Expected identified Codex account');
    expect(
      store.nativeResume(
        waiting,
        {
          projectId: project.id,
          projectRoot: project.rootPath,
          target,
          accountRef: codexAfter.accountRef,
          workspaceRef: codexAfter.workspaceRef,
          identityEpoch: codexAfter.identityEpoch,
          generation: codexAfter.generation,
          revision: codexAfter.revision,
        },
        waiting.runtime,
      ),
    ).toBe('native-thread');
    expect(automation.describe(authorization, project, guard).digest).toBe(approval.digest);
    await automation.sweep(project, guard, () => task);
    await vi.waitFor(
      () => expect(store.get(project.id, waiting.id)?.continuedByRunId).toBeTruthy(),
      { timeout: 7000 },
    );
    const successor = store.get(
      project.id,
      store.get(project.id, waiting.id)?.continuedByRunId ?? '',
    );
    if (!successor) throw new Error('Expected automatic successor');
    expect(successor.worktree).toBe(waiting.worktree);
    expect(successor.provider).toBe('claude');
    await vi.waitFor(() => expect(store.get(project.id, successor.id)?.status).toBe('done'), {
      timeout: 7000,
    });
    expect(store.get(project.id, admitted.id)?.queue?.state).toBe('continued');
    expect(store.get(project.id, admitted.id)?.queue?.auto).toBe('consumed');
    await automation.sweep(project, guard, () => task);
    expect(launched).toHaveBeenCalledTimes(2);
    expect(launched.mock.calls[1]?.[0]).toContain('Spec: AC-OPS');
    expect(launched.mock.calls[1]?.[0]).toContain('Keep the API contract stable.');
    expect(launched.mock.calls[1]?.[0]).toContain('Retain root checkout as evidence.');
    const recorded = store.repos.taskPlans.get(project.id, task.id);
    expect(recorded.steps[0]?.evidence).toEqual([{ kind: 'event', id: expect.any(String) }]);
    expect(() => store.repos.taskPlans.save(project.id, task.id, 1, recorded.steps)).toThrow(
      'plan changed',
    );
    const plans = store.repos.taskPlans;
    const [firstStep] = recorded.steps;
    if (!firstStep) throw new Error('Expected plan step');
    const dependent = {
      id: randomUUID(),
      title: 'Verify',
      body: '',
      dependencies: [stepId],
      state: 'pending' as const,
      evidence: [],
    };
    expect(() =>
      plans.save(project.id, task.id, recorded.revision, [dependent, firstStep]),
    ).toThrow('preceding steps');
    const unrelated = store.repos.tasks.create({
      projectId: project.id,
      title: 'Another task',
      baseSha: 'UNBORN',
    });
    expect(() => plans.save(project.id, unrelated.id, 0, [firstStep])).toThrow('does not belong');
    expect(
      plans.save(project.id, task.id, recorded.revision, [
        { ...firstStep, state: 'done' },
        dependent,
      ]).steps,
    ).toHaveLength(2);

    const unsafe = await operations.prepare({ ...input, stepId: undefined }, project, task, guard);
    workspace = 'workspace-B';
    const rejected = await operations.confirm(project.id, unsafe.id, guard);
    await vi.waitFor(() => expect(store.get(project.id, rejected.id)?.status).toBe('failed'), {
      timeout: 7000,
    });
    expect(launched).toHaveBeenCalledTimes(2);

    next = 'waiting_quota';
    await operations.probe('claude');
    const resume = await operations.prepare(
      {
        ...input,
        target: claudeTarget,
        stepId: dependent.id,
        previousRunId: successor.id,
        resume: 'native',
      },
      project,
      task,
      guard,
    );
    const claudeRun = await operations.confirm(project.id, resume.id, guard);
    await vi.waitFor(
      () => expect(store.get(project.id, claudeRun.id)?.status).toBe('waiting_quota'),
      { timeout: 7000 },
    );
    const claudeCheckpoint = store.get(project.id, claudeRun.id);
    if (!claudeCheckpoint?.checkpointId) throw new Error('Expected a Claude checkpoint');
    const agyApproval = {
      projectId: project.id,
      runId: claudeRun.id,
      target: agyTarget,
      mode: 'transfer' as const,
    };
    await operations.probeTarget(project, agyTarget);
    const declared = automation.describe(agyApproval, project, guard);
    expect(declared.prompt).toContain('Keep the API contract stable.');
    automation.grant(agyApproval, declared.digest, project, guard);
    next = 'done';
    await automation.sweep(project, guard, () => task);
    expect(launched).toHaveBeenCalledTimes(3);
    const agyProposal = await operations.prepare(
      {
        ...input,
        stepId: dependent.id,
        target: agyTarget,
        checkpointId: claudeCheckpoint.checkpointId,
        resume: 'capsule',
      },
      project,
      task,
      guard,
    );
    expect(agyProposal.requiresAccountConfirmation).toBe(true);
    await expect(operations.confirm(project.id, agyProposal.id, guard)).rejects.toMatchObject({
      code: 'ACCOUNT_CONFIRMATION_REQUIRED',
    });
    const confirmed = await operations.prepare(
      {
        ...input,
        stepId: dependent.id,
        target: agyTarget,
        checkpointId: claudeCheckpoint.checkpointId,
        resume: 'capsule',
      },
      project,
      task,
      guard,
    );
    const agyRun = await operations.confirm(project.id, confirmed.id, guard, {
      accountConfirmed: true,
      consumeFuture: () => automation.consume(agyApproval, project, guard, declared.digest),
    });
    await vi.waitFor(() => expect(store.get(project.id, agyRun.id)?.status).toBe('done'), {
      timeout: 7000,
    });
    expect(store.get(project.id, agyRun.id)?.worktree).toBe(waiting.worktree);
    expect(launched).toHaveBeenCalledTimes(4);

    store.db.transaction(() => {
      store.insert({
        id: 'op_test_recovery',
        projectId: project.id,
        taskId: task.id,
        runtime: 'codex-appserver',
        version: '0.173.0',
        target,
        baseSha: waiting.baseSha,
        worktree: waiting.worktree ?? root,
        policyVersion: 1,
        source: null,
      });
    });
    await store.recover();
    expect(store.get(project.id, 'op_test_recovery')).toMatchObject({
      status: 'reconciliation_required',
      checkpointId: null,
    });
    expect(launched).toHaveBeenCalledTimes(4);
  }, 35_000);

  it('keeps write evidence separate and attributes feedback only to a completed effective target', async () => {
    const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
    await writeFile(join(root, 'source.txt'), 'local before writing');
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Write fixture',
      baseSha: 'UNBORN',
    });
    let writePermitted = false;
    const adapter: OperationalAdapter = {
      provider: 'codex',
      runtime: 'codex-appserver',
      supportsReadOnlyAdmission: () => true,
      supportsWriteAdmission: () => true,
      async open() {
        return {
          async probe() {
            const observation = nativeEvidence(project);
            const evidence = observation.authorization?.evidence;
            if (writePermitted && evidence) {
              for (const proof of [...evidence.capabilities, ...evidence.coverage])
                proof.action = 'isolated_write_session';
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
            return observation;
          },
          async run(request) {
            expect(request.access).toBe('isolated_write');
            await request.beforeSend();
            const rpc = async (method: string, params: object) =>
              (
                await fetch(request.bridgeUrl ?? '', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
                })
              ).json();
            await rpc('initialize', {});
            const result = await rpc('tools/call', {
              name: 'read_project_text',
              arguments: { path: 'source.txt' },
            });
            const file = JSON.parse(result.result.content[0].text);
            expect(file.content).toBe('local before writing');
            const saved = await rpc('tools/call', {
              name: 'save_project_text',
              arguments: {
                path: 'source.txt',
                content: 'isolated result',
                sha256: file.sha256,
              },
            });
            expect(saved.result.isError).toBeUndefined();
            return {
              status: 'done',
              sessionRef: 'write-session',
              text: 'Done',
              effectsUnknown: false,
              effectiveTarget: target,
              usage: [
                {
                  provider: 'codex',
                  cliVersion: '0.173.0',
                  sessionId: 'write-session',
                  turnId: '1',
                  model: target.model,
                  isSubagent: false,
                  arithmetic: 'codex-0.173.0:total-delta',
                  sourceEvent: 'thread/tokenUsage/updated',
                  verified: true,
                  input: 8,
                  cacheRead: 2,
                  cacheWrite: 0,
                  output: 1,
                  reasoning: null,
                },
              ],
            };
          },
          async close() {},
        };
      },
    };
    const operations = new OperationalService(store, folder, () => {}, {
      codex: adapter,
      claude: adapter,
      antigravity: adapter,
    });
    service = operations;
    const input = {
      projectId: project.id,
      taskId: task.id,
      target,
      prompt: 'Write only the fixture.',
      access: 'isolated_write' as const,
    };
    await operations.probe('codex');
    const denied = await operations.prepare(input, project, task, guard);
    expect(denied.authorization).toBe('awaiting_native_evidence');
    writePermitted = true;
    await operations.probe('codex');
    const proposal = await operations.prepare(input, project, task, guard);
    expect(proposal.authorization).toBe('requires_confirmation');
    const run = await operations.confirm(project.id, proposal.id, guard);
    const approval = await vi.waitFor(
      () => {
        const pending = operations.approvals.list(project.id, run.id)[0];
        if (!pending) throw new Error('Missing write approval.');
        return pending;
      },
      { timeout: 15000 },
    );
    await operations.approvals.resolve(project.id, run.id, approval.id, true);
    await vi.waitFor(() => expect(store.get(project.id, run.id)?.status).toBe('done'), {
      timeout: 7000,
    });
    expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('local before writing');
    expect(await readFile(join(run.worktree ?? '', 'source.txt'), 'utf8')).toBe('isolated result');
    const draft = operations.adoptWriteRun(project, run.id);
    expect(draft).toMatchObject({ worktree: run.worktree, taskId: task.id, baseSha: run.baseSha });
    expect(operations.adoptWriteRun(project, run.id)).toEqual(draft);
    const feedback = store.repos.productRecords;
    expect(feedback.cacheCounters()).toMatchObject({ input: 8, cacheRead: 2, cacheWrite: 0 });
    expect(store.repos.sessions.list(project.id)[0]?.warmth).toMatchObject({
      state: 'unknown',
      hitRatio: 0.2,
    });
    const vote = {
      projectId: project.id,
      taskId: task.id,
      runId: run.id,
      nature: 'localized_change' as const,
      vote: 1 as const,
      revision: 0,
    };
    expect(feedback.vote(vote).revision).toBe(1);
    expect(feedback.vote(vote).revision).toBe(1);
    expect(feedback.signals(target, vote.nature, 'project', project.id).adjustment).toBeGreaterThan(
      0,
    );
    expect(feedback.signals(target, 'review', 'project', project.id).positive).toBe(0);
    feedback.reset(project.id);
    expect(() => feedback.vote(vote)).toThrow('Feedback revision changed');
    expect(feedback.signals(target, vote.nature, 'project', project.id).adjustment).toBe(0);
  }, 20_000);

  it('archives only eligible notes and restores the exact stored text with scope and continuity intact', async () => {
    const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Archive review',
      baseSha: 'UNBORN',
    });
    const text = 'Keep the test evidence accessible. '.repeat(20);
    let now = Date.now();
    const memory = new ProjectContextRepo(db, () => now);
    const note = memory.add({ projectId: project.id, taskId: task.id, kind: 'note', body: text });
    const evidence = memory.add({
      projectId: project.id,
      taskId: task.id,
      kind: 'evidence',
      body: 'Verify run 001',
    });
    memory.setRetention(project.id, 2);
    now += 3 * 86_400_000;
    expect((await memory.inventory(project.id)).retentionPreview.eligible).toBe(0);
    expect(() => memory.archive(project.id, note.id, false)).toThrow('protected');
    db.db.prepare("UPDATE tasks SET status = 'completed_verified' WHERE id = ?").run(task.id);
    expect((await memory.inventory(project.id)).retentionPreview).toMatchObject({
      eligible: 1,
      originalBytes: note.bytes,
      limited: false,
    });
    expect(() => memory.archive(project.id, evidence.id, false)).toThrow('protected');
    expect(() => memory.archive('other-project', note.id, false)).toThrow('not found');
    memory.archive(project.id, note.id, false);
    expect(
      memory.page({ projectId: project.id }).rows.find((row) => row.id === note.id),
    ).toMatchObject({ id: note.id, body: null, archived: true });
    expect((await memory.inventory(project.id)).projectArchiveBytes).toBeLessThan(note.bytes);
    memory.archive(project.id, note.id, true);
    expect(
      memory.page({ projectId: project.id }).rows.find((row) => row.id === note.id),
    ).toMatchObject({ body: text, archived: false });
  });

  it('creates an isolated draft and publishes only the reviewed immutable commit to its own ref', async () => {
    const project = store.repos.projects.add({ rootPath: root, allowedProviders: ['codex'] });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Review a draft',
      baseSha: 'UNBORN',
    });
    const operations = new OperationalService(store, folder, () => {});
    service = operations;
    await writeFile(join(root, 'source.txt'), 'original working copy');
    const draft = await operations.createWriteDraft(project, task.id, () => {});
    expect(await operations.createWriteDraft(project, task.id, () => {})).toEqual(draft);
    expect(await readFile(join(draft.worktree, 'source.txt'), 'utf8')).toBe('committed');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', ...args], {
        cwd,
        windowsHide: true,
        encoding: 'utf8',
      }).trim();
    await writeFile(join(draft.worktree, 'source.txt'), 'candidate result');
    await expect(operations.reviewWriteDraft(project, draft.id)).rejects.toMatchObject({
      code: 'REVIEW_UNAVAILABLE',
    });
    git(draft.worktree, 'add', '--', 'source.txt');
    git(draft.worktree, 'commit', '--no-gpg-sign', '-m', 'Candidate');
    const review = await operations.reviewWriteDraft(project, draft.id);
    expect(review.diff).toContain('+candidate result');
    await expect(
      operations.publishWriteDraft(project, draft.id, '0'.repeat(64), () => {}),
    ).rejects.toMatchObject({ code: 'REVIEW_CHANGED' });
    await expect(
      operations.publishWriteDraft(project, draft.id, review.digest, () => {}),
    ).resolves.toMatchObject({ published: true });
    expect(git(root, 'rev-parse', review.branch)).toBe(review.headSha);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(draft.baseSha);
    expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('original working copy');
  }, 20_000);
});

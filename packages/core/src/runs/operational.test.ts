import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DispatchTarget, Project } from '@hs/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeCodex, runCodex } from '../adapters/operational/codex.js';
import {
  type CodexPeer,
  type NativeObservation,
  type OperationalAdapter,
  unchecked,
} from '../adapters/operational/contracts.js';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import type { NotificationHandler } from '../proc/jsonl-peer.js';
import { OperationalService } from './operational.js';
import { OperationalStore } from './operational-store.js';

const target = {
  provider: 'codex',
  model: 'gpt-6-luna',
  effort: 'low',
  speed: 'standard',
  serviceTier: 'standard',
} as const satisfies DispatchTarget;

const claudeTarget = { ...target, provider: 'claude', model: 'claude-sonnet-5-5' } as const;

function nativeEvidence(
  project: Project,
  workspace = 'workspace-A',
  requested: typeof target | typeof claudeTarget = target,
): NativeObservation {
  const provider = requested.provider;
  const plan = provider === 'codex' ? 'codex:plus' : 'claude:pro';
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
      ...unchecked(provider, provider === 'codex' ? 'codex-appserver' : 'claude-streamjson'),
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
          provider === 'claude'
            ? [
                {
                  projectId: project.id,
                  projectRoot: project.rootPath,
                  action: 'read_only_session',
                  name: 'usage_credits_off',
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
  await rm(folder, { recursive: true, force: true });
});

describe('native provider control boundary', () => {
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

  it('persists an isolated worktree, a quota checkpoint, and recovers ambiguous attempts without relaunching', async () => {
    const project = store.repos.projects.add({
      rootPath: root,
      allowedProviders: ['codex', 'claude'],
    });
    const task = store.repos.tasks.create({
      projectId: project.id,
      title: 'Check workspace',
      specRef: 'AC-OPS',
      baseSha: 'UNBORN',
    });
    await writeFile(join(root, 'source.txt'), 'local user draft');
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
      antigravity: { ...codex, provider: 'antigravity' as const },
    };
    const operations = new OperationalService(store, folder, () => {}, providerMap);
    service = operations;
    const input = { projectId: project.id, taskId: task.id, target, prompt: 'Review only' };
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
    next = 'done';
    await operations.probe('claude');
    const continuation = await operations.prepare(
      { ...input, target: claudeTarget, checkpointId: waiting.checkpointId },
      project,
      task,
      guard,
    );
    const successor = await operations.confirm(project.id, continuation.id, guard);
    expect(successor.worktree).toBe(waiting.worktree);
    expect(successor.provider).toBe('claude');
    await vi.waitFor(() => expect(store.get(project.id, successor.id)?.status).toBe('done'), {
      timeout: 7000,
    });
    expect(store.get(project.id, admitted.id)?.queue?.state).toBe('continued');
    expect(launched).toHaveBeenCalledTimes(2);
    expect(launched.mock.calls[1]?.[0]).toContain('Spec: AC-OPS');

    const unsafe = await operations.prepare(input, project, task, guard);
    workspace = 'workspace-B';
    const rejected = await operations.confirm(project.id, unsafe.id, guard);
    await vi.waitFor(() => expect(store.get(project.id, rejected.id)?.status).toBe('failed'), {
      timeout: 7000,
    });
    expect(launched).toHaveBeenCalledTimes(2);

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
    store.recover();
    expect(store.get(project.id, 'op_test_recovery')).toMatchObject({
      status: 'reconciliation_required',
      checkpointId: null,
    });
    expect(launched).toHaveBeenCalledTimes(2);
  }, 25_000);
});

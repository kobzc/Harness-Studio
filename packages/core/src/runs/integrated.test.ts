import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RpcMethodName, RpcMethodParams, RpcMethodResult } from '@hs/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RpcServerHandle, startServer } from '../rpc/server.js';
import { fixtureAdapters } from './fixture-adapter.js';

let directory: string;
let repo: string;
let core: RpcServerHandle;
const open = () =>
  startServer({
    dataDir: join(directory, 'data'),
    pipePath:
      process.platform === 'win32'
        ? `\\\\.\\pipe\\hs-runs-test-${randomUUID()}`
        : join(directory, 'core.sock'),
  });

async function call<M extends RpcMethodName>(
  method: M,
  params: RpcMethodParams<M>,
  supervised = false,
) {
  const registered = core.registry.get(method);
  if (!registered) throw new Error(`Missing RPC method ${method}`);
  return (await registered.handler(registered.paramsSchema.parse(params), {
    client: 'fixture-integration',
    supervised,
  })) as RpcMethodResult<M>;
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hs-integrated-runs-'));
  repo = join(directory, 'repo');
  await mkdir(repo);
  execFileSync('git', ['-c', 'init.templateDir=', 'init', '--quiet'], { cwd: repo });
  await writeFile(join(repo, 'SPEC.md'), '- [x] AC-1 - Fixture result\n');
  await mkdir(join(repo, '.harness-studio'));
  await writeFile(
    join(repo, '.harness-studio', 'verify.yaml'),
    `version: 1
steps:
  - id: local_fixture
    run: [${JSON.stringify(process.execPath)}, "-e", "process.exit(0)"]
    timeout_s: 10
`,
  );
  core = await open();
});

afterEach(async () => {
  await core?.close();
  await rm(directory, { force: true, recursive: true });
});

describe('fixture execution through core entry points', () => {
  it('recovers an interrupted task, rejects changed checkout and consumes the capsule exactly once', async () => {
    const project = await core.projects.add(repo);
    const other = core.repos.projects.add({ rootPath: join(directory, 'other') });
    const task = await call('tasks.create', {
      projectId: project.id,
      title: 'Fixture continuity',
      specRef: 'AC-1',
    });
    const input = {
      projectId: project.id,
      taskId: task.id,
      requestId: randomUUID(),
      provider: 'antigravity',
      scenario: 'extended',
    } as const;
    await expect(call('dispatch.runFixture', input, true)).rejects.toMatchObject({
      data: { code: 'E_DESKTOP_NOT_AUTHORIZED' },
    });
    core.projects.open(project.id);
    const [first, duplicate] = await Promise.all([
      call('dispatch.runFixture', input, true),
      call('dispatch.runFixture', input, true),
    ]);
    expect(duplicate.id).toBe(first.id);
    expect(first).toMatchObject({ mode: 'fixture', specRef: 'AC-1', runtimeId: 'agy-headless' });
    await expect(
      startServer({
        dataDir: join(directory, 'data'),
        tokenPath: join(directory, 'second.token'),
        pipePath:
          process.platform === 'win32'
            ? `\\\\.\\pipe\\hs-runs-test-${randomUUID()}`
            : join(directory, 'second.sock'),
      }),
    ).rejects.toMatchObject({
      code: 'EADDRINUSE',
      message: 'Core database already has an active owner',
    });
    await expect(
      call('dispatch.runFixture', { ...input, requestId: randomUUID() }),
    ).rejects.toMatchObject({ data: { code: 'TASK_RUN_ACTIVE' } });
    await vi.waitFor(
      async () =>
        expect(
          (await call('runs.get', { projectId: project.id, runId: first.id })).progress.completed,
        ).toBe(2),
      { timeout: 4000 },
    );
    const page = await call('runs.events', { projectId: project.id, runId: first.id, limit: 1 });
    expect(page.events.map((event) => event.type)).toEqual(['run.started']);
    expect(page.nextCursor).not.toBeNull();
    const rest = await call('runs.events', {
      projectId: project.id,
      runId: first.id,
      after: page.nextCursor ?? '',
    });
    expect(rest.events.map((event) => event.type)).toEqual(['run.progress', 'run.progress']);
    await expect(
      call('runs.events', { projectId: project.id, runId: first.id, after: first.id }),
    ).rejects.toMatchObject({ data: { code: 'RUN_CURSOR_INVALID' } });
    await expect(call('runs.get', { projectId: other.id, runId: first.id })).rejects.toMatchObject({
      data: { code: 'RUN_NOT_FOUND' },
    });

    await core.close();
    core = await open();
    const recovered = await call('runs.get', { projectId: project.id, runId: first.id });
    expect(recovered).toMatchObject({
      status: 'interrupted',
      stopReason: 'core_restart',
      checkpoint: { capsule: { version: 2, completed: 2, taskId: task.id, specRef: 'AC-1' } },
    });
    expect(core.repos.tasks.getById(task.id)?.status).toBe('paused_recovered');
    const checkpointId = recovered.checkpoint?.id;
    if (!checkpointId) throw new Error('Missing recovered checkpoint');
    const continuation = {
      projectId: project.id,
      taskId: task.id,
      checkpointId,
      requestId: randomUUID(),
      provider: 'claude',
    } as const;
    await writeFile(join(repo, 'new.txt'), 'changed checkout');
    await expect(call('dispatch.runFixture', continuation)).rejects.toMatchObject({
      data: { code: 'CHECKPOINT_TREE_CHANGED' },
    });
    await rm(join(repo, 'new.txt'));
    const successor = await call('dispatch.runFixture', continuation);
    expect(successor).toMatchObject({
      provider: 'claude',
      sourceCheckpointId: checkpointId,
      progress: { completed: 2 },
    });
    await vi.waitFor(
      async () =>
        expect(
          (await call('runs.get', { projectId: project.id, runId: successor.id })).status,
        ).toBe('done'),
      { timeout: 4000 },
    );
    await expect(
      call('dispatch.runFixture', { ...continuation, requestId: randomUUID() }),
    ).rejects.toMatchObject({ data: { code: 'CHECKPOINT_UNAVAILABLE' } });
    const sessions = await call('sessions.list', { projectId: project.id });
    expect(sessions.find((item) => item.id === successor.sessionId)?.parentSessionId).toBe(
      first.sessionId,
    );
    const verify = await call('verify.run', { projectId: project.id, taskId: task.id });
    expect(verify.status).toBe('passed');
    expect(core.repos.tasks.getById(task.id)?.status).toBe('completed_verified');
    expect(await call('verify.latest', { projectId: project.id, taskId: task.id })).toEqual(verify);
    const report = await call('report.build', { projectId: project.id, taskId: task.id });
    expect(report.markdown).toContain(checkpointId);
    expect(report.json.fixtureRuns).toMatchObject([
      {
        id: successor.id,
        verificationEvents: [
          { runId: successor.id, type: 'verify.finished', payload: { status: 'passed' } },
        ],
      },
      { id: first.id },
    ]);
    const answer = await call('chat.ask', {
      projectId: project.id,
      text: 'Última tarefa',
      locale: 'pt-BR',
    });
    expect(answer.sources).toContain('runs.list');
    expect(core.db.db.prepare('SELECT COUNT(*) AS count FROM token_ledger').get()?.count).toBe(0);
    expect(core.registry.has('dispatch.send')).toBe(false);
  }, 20_000);

  it('keeps cancellation terminal and makes simulated adapter failure visible to Zero-Cota', async () => {
    const project = await core.projects.add(repo);
    const task = await call('tasks.create', { projectId: project.id, title: 'Fixture failure' });
    const input = { projectId: project.id, taskId: task.id, provider: 'codex' } as const;
    const cancelled = await call('dispatch.runFixture', {
      ...input,
      requestId: randomUUID(),
      scenario: 'extended',
    });
    const selected = { projectId: project.id, runId: cancelled.id };
    expect(await call('runs.stop', { ...selected, action: 'cancel' })).toMatchObject({
      status: 'interrupted',
      stopReason: 'user_cancel',
      checkpoint: null,
    });
    expect(await call('runs.stop', { ...selected, action: 'pause' })).toMatchObject({
      checkpoint: null,
    });
    const failed = await call('dispatch.runFixture', {
      ...input,
      requestId: randomUUID(),
      scenario: 'failure',
    });
    await vi.waitFor(
      async () =>
        expect(await call('runs.get', { projectId: project.id, runId: failed.id })).toMatchObject({
          status: 'failed',
          error: expect.stringContaining('simulated adapter failure'),
        }),
      { timeout: 4000 },
    );
    expect(await call('chat.ask', { projectId: project.id, text: 'Erros recentes' })).toMatchObject(
      { sources: expect.arrayContaining(['events:run.failed']) },
    );
    for (const adapter of Object.values(fixtureAdapters)) {
      expect(adapter.normalize({ type: 'tool_use', command: 'unexpected' })).toBeNull();
      expect(adapter.replay(null, false).map((entry) => entry.kind)).toEqual([
        'progress',
        'result',
      ]);
    }
  }, 10_000);
});

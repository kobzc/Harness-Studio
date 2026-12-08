import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RPC_ERROR_CODES, type SpecItemStatus, type Task } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { openDatabase } from '../db/sqlite.js';
import { getHeadSha } from '../git/git.js';
import { treeStateHash } from '../git/tree-hash.js';
import { RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';
import { TasksService, TasksServiceError } from './service.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-tasks-rpc-test-${id}`;
  }
  return join(tmpdir(), `hs-tasks-rpc-test-${id}.sock`);
}

interface TestRpcClient {
  call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

async function connectTestClient(pipePath: string, token: string): Promise<TestRpcClient> {
  const socket = await new Promise<Socket>((resolve, reject) => {
    const sock = connect(pipePath);
    sock.once('error', reject);
    sock.once('connect', () => resolve(sock));
  });

  const pending = new Map<number, (msg: Record<string, unknown>) => void>();
  let nextId = 1;
  let buffer = '';

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line.trim().length > 0) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = msg.id;
        if (typeof id === 'number') {
          const resolve = pending.get(id);
          if (resolve) {
            pending.delete(id);
            resolve(msg);
          }
        }
      }
      idx = buffer.indexOf('\n');
    }
  });

  const call = (
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC call ${method} timed out`));
      }, 10_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  const hello = await call('core.hello', { token, client: 'tasks-rpc-test', protocolVersion: 1 });
  expect(hello.error).toBeUndefined();

  return {
    call,
    close(): Promise<void> {
      return new Promise((resolve) => {
        if (socket.destroyed) {
          resolve();
          return;
        }
        socket.once('close', () => resolve());
        socket.destroy();
      });
    },
  };
}

function initGitRepo(repoDir: string, commitInitial = true): void {
  mkdirSync(repoDir, { recursive: true });
  gitSync(repoDir, ['init', '--quiet', '-b', 'main']);
  gitSync(repoDir, ['config', 'user.email', 'test@harness.local']);
  gitSync(repoDir, ['config', 'user.name', 'Harness Test']);
  gitSync(repoDir, ['config', 'core.autocrlf', 'false']);
  if (commitInitial) {
    mkdirSync(join(repoDir, 'docs'), { recursive: true });
    writeFileSync(join(repoDir, 'docs', 'ação.md'), 'linha 1\n', 'utf8');
    gitSync(repoDir, ['add', '-A']);
    gitSync(repoDir, ['commit', '--quiet', '-m', 'init']);
  }
}

describe('tasks/service', () => {
  const tempDirs: string[] = [];
  const servers: RpcServerHandle[] = [];
  const clients: TestRpcClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
    while (servers.length > 0) {
      await servers.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('createTask records HEAD baseSha and dirty working-tree files into baseline_changes_json', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-tasks-svc-'));
    tempDirs.push(sandbox);

    const repoDir = join(sandbox, 'Repo Tarefas');
    initGitRepo(repoDir, true);

    // Dirty the working tree before creating the task
    writeFileSync(join(repoDir, 'docs', 'ação.md'), 'linha 1\nlinha 2\n', 'utf8');
    writeFileSync(join(repoDir, 'rascunho.txt'), 'novo arquivo\n', 'utf8');

    const expectedSha = await getHeadSha(repoDir);
    expect(expectedSha).toBeTruthy();

    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const repos = createRepositories(db);
      const project = repos.projects.add({ rootPath: repoDir, name: 'Repo Tarefas' });
      const service = new TasksService({
        tasksRepo: repos.tasks,
        projectsRepo: repos.projects,
      });

      const created = await service.create({
        projectId: project.id,
        title: 'Implementar parser da spec',
        specRef: 'REQ-01',
        class: 'N2',
      });

      expect(created.projectId).toBe(project.id);
      expect(created.title).toBe('Implementar parser da spec');
      expect(created.specRef).toBe('REQ-01');
      expect(created.class).toBe('N2');
      expect(created.status).toBe('open');
      expect(created.baseSha).toBe(expectedSha);
      expect(created.baselineChanges).toEqual([
        {
          path: 'docs/ação.md',
          kind: 'modified',
          added: 1,
          removed: 0,
          lastAgent: null,
        },
        {
          path: 'rascunho.txt',
          kind: 'untracked',
          added: 1,
          removed: 0,
          lastAgent: null,
        },
      ]);

      // Verify persisted raw column baseline_changes_json directly in SQLite
      const rawRow = db.db
        .prepare('SELECT base_sha, baseline_changes_json FROM tasks WHERE id = ?')
        .get(created.id) as { base_sha: string; baseline_changes_json: string };
      expect(rawRow.base_sha).toBe(expectedSha);
      expect(JSON.parse(rawRow.baseline_changes_json)).toEqual(created.baselineChanges);

      // list & get
      expect(service.get(created.id)).toEqual(created);
      expect(service.list(project.id)).toEqual([created]);
    } finally {
      db.close();
    }
  });

  it('handles unborn repositories cleanly and rejects unknown projectId', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-tasks-unborn-'));
    tempDirs.push(sandbox);

    const repoDir = join(sandbox, 'Unborn Repo');
    initGitRepo(repoDir, false);
    writeFileSync(join(repoDir, 'README.md'), '# Novo\n', 'utf8');

    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const repos = createRepositories(db);
      const project = repos.projects.add({ rootPath: repoDir });
      const service = new TasksService({
        tasksRepo: repos.tasks,
        projectsRepo: repos.projects,
      });

      const task = await service.create({
        projectId: project.id,
        title: 'Primeiro commit',
      });
      expect(task.baseSha).toBe('UNBORN');
      expect(task.baselineChanges).toEqual([
        {
          path: 'README.md',
          kind: 'untracked',
          added: 1,
          removed: 0,
          lastAgent: null,
        },
      ]);

      await expect(
        service.create({ projectId: 'missing-project', title: 'Nope' }),
      ).rejects.toBeInstanceOf(TasksServiceError);
      await expect(
        service.create({ projectId: 'missing-project', title: 'Nope' }),
      ).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });

      expect(() => service.list('missing-project')).toThrow(TasksServiceError);
    } finally {
      db.close();
    }
  });

  it('wires spec.status, tasks.create, and tasks.list over JSON-RPC named pipe', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-tasks-rpc-'));
    tempDirs.push(sandbox);

    const dataDir = join(sandbox, 'data');
    const repoDir = join(sandbox, 'Projeto RPC');
    initGitRepo(repoDir, true);

    mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
    writeFileSync(
      join(repoDir, '.harness-studio', 'project.yaml'),
      'version: 1\nspec: [docs/SPEC.md]\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'docs', 'SPEC.md'),
      ['- [x] [AC-1] Checklist verificado', '- [ ] [AC-2] Pendência'].join('\n'),
      'utf8',
    );
    gitSync(repoDir, ['add', '-A']);
    gitSync(repoDir, ['commit', '--quiet', '-m', 'add spec']);

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectTestClient(server.pipePath, server.token);
    clients.push(client);

    const addRes = await client.call('projects.add', { rootPath: repoDir });
    const project = addRes.result as { id: string; rootPath: string };

    // tasks.create with dirty file -> persists baselineChanges
    writeFileSync(join(repoDir, 'dirty.txt'), 'sujo\n', 'utf8');
    const createRes = await client.call('tasks.create', {
      projectId: project.id,
      title: 'Validar AC-1',
      specRef: 'AC-1',
      class: 'N2+',
    });
    const createdTask = createRes.result as Task;
    expect(createdTask.title).toBe('Validar AC-1');
    expect(createdTask.specRef).toBe('AC-1');
    expect(createdTask.class).toBe('N2+');
    expect(createdTask.baselineChanges).toEqual([
      {
        path: 'dirty.txt',
        kind: 'untracked',
        added: 1,
        removed: 0,
        lastAgent: null,
      },
    ]);

    // tasks.list returns the task
    const listRes = await client.call('tasks.list', { projectId: project.id });
    expect(listRes.result).toEqual([createdTask]);

    // spec.status before verification -> AC-1 is done_unverified, AC-2 is pending
    const specBeforeRes = await client.call('spec.status', { projectId: project.id });
    const specBefore = specBeforeRes.result as SpecItemStatus[];
    expect(specBefore).toHaveLength(2);
    expect(specBefore[0]).toMatchObject({ id: 'AC-1', status: 'done_unverified' });
    expect(specBefore[1]).toMatchObject({ id: 'AC-2', status: 'pending' });

    // Insert passed verification run for createdTask at current treeStateHash -> AC-1 becomes done_verified
    const headSha = (await getHeadSha(repoDir)) ?? 'UNBORN';
    const currentHash = await treeStateHash(repoDir);
    const run = server.repos.verification.insert({
      projectId: project.id,
      taskId: createdTask.id,
      worktreePath: repoDir,
      result: {
        headSha,
        treeStateHash: currentHash,
        treeStateHashAfter: currentHash,
        status: 'passed',
        steps: [],
        untracked: ['dirty.txt'],
        skipped: [],
        startedAt: '2026-12-06T12:20:00.000Z',
        endedAt: '2026-12-06T12:20:05.000Z',
      },
    });

    const specAfterRes = await client.call('spec.status', { projectId: project.id });
    const specAfter = specAfterRes.result as SpecItemStatus[];
    expect(specAfter[0]).toMatchObject({
      id: 'AC-1',
      status: 'done_verified',
      evidence: {
        runId: run.id,
        headSha,
        at: '2026-12-06T12:20:05.000Z',
      },
    });

    // Validation & domain error boundaries
    const badClassRes = await client.call('tasks.create', {
      projectId: project.id,
      title: 'Bad class',
      class: 'INVALID_CLASS',
    });
    expect(badClassRes.error).toMatchObject({ code: RPC_ERROR_CODES.INVALID_PARAMS });

    for (const [method, params] of [
      ['spec.status', { projectId: 'missing-id' }],
      ['tasks.list', { projectId: 'missing-id' }],
      ['tasks.create', { projectId: 'missing-id', title: 'X' }],
    ] as const) {
      const errRes = await client.call(method, { ...params });
      expect(errRes.error).toMatchObject({
        code: RPC_DOMAIN_ERROR_CODE,
        data: { code: 'PROJECT_NOT_FOUND' },
      });
    }
  }, 15_000); // A sequence of RPC calls starts real Git processes for the fixture.
});

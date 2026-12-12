import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';

interface TestRpcClient {
  call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-git-rpc-test-${id}`;
  }
  return join(tmpdir(), `hs-git-rpc-test-${id}.sock`);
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

  const hello = await call('core.hello', { token, client: 'git-rpc-test', protocolVersion: 1 });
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

describe('git RPC methods over named pipe', () => {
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
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  });

  // The outer deadline covers Git/worktree setup and the 10 s RPC timeout.
  it('serves git.status, git.fileVersions, and git.worktrees and enforces project/path boundaries', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-git-rpc-'));
    tempDirs.push(sandbox);

    const dataDir = join(sandbox, 'data');
    const repoDir = join(sandbox, 'Projeto Ação');
    const linkedWtDir = join(sandbox, 'Worktree Extra');
    const foreignDir = join(sandbox, 'Other Repo');

    mkdirSync(repoDir, { recursive: true });
    gitSync(repoDir, ['init', '--quiet', '-b', 'main']);
    gitSync(repoDir, ['config', 'user.email', 'test@harness.local']);
    gitSync(repoDir, ['config', 'user.name', 'Harness Test']);
    gitSync(repoDir, ['config', 'core.autocrlf', 'false']);

    mkdirSync(join(repoDir, 'docs'), { recursive: true });
    writeFileSync(join(repoDir, 'docs', 'ação.md'), 'original\n', 'utf8');
    gitSync(repoDir, ['add', '-A']);
    gitSync(repoDir, ['commit', '--quiet', '-m', 'init']);

    gitSync(repoDir, ['worktree', 'add', '--quiet', '-b', 'feat/extra', linkedWtDir]);
    writeFileSync(join(repoDir, 'docs', 'ação.md'), 'editado\n', 'utf8');
    writeFileSync(join(linkedWtDir, 'wt-only.txt'), 'wt line\n', 'utf8');

    mkdirSync(foreignDir, { recursive: true });
    gitSync(foreignDir, ['init', '--quiet']);

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectTestClient(server.pipePath, server.token);
    clients.push(client);

    // Register project
    const addRes = await client.call('projects.add', { rootPath: repoDir });
    const project = addRes.result as { id: string; rootPath: string };
    expect(project.id).toBeTruthy();

    // git.status on project root
    const statusRes = await client.call('git.status', { projectId: project.id });
    expect(statusRes.result).toEqual([
      {
        path: 'docs/ação.md',
        kind: 'modified',
        added: 1,
        removed: 1,
        lastAgent: null,
      },
    ]);

    // git.status on valid linked worktree
    const wtStatusRes = await client.call('git.status', {
      projectId: project.id,
      worktreePath: linkedWtDir,
    });
    expect(wtStatusRes.result).toEqual([
      {
        path: 'wt-only.txt',
        kind: 'untracked',
        added: 1,
        removed: 0,
        lastAgent: null,
      },
    ]);

    // git.status rejects arbitrary worktree outside project
    const badWtRes = await client.call('git.status', {
      projectId: project.id,
      worktreePath: foreignDir,
    });
    expect(badWtRes.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'INVALID_WORKTREE' },
    });

    // git.fileVersions on valid accented file
    const versionsRes = await client.call('git.fileVersions', {
      projectId: project.id,
      path: 'docs/ação.md',
    });
    expect(versionsRes.result).toEqual({
      head: 'original\n',
      working: 'editado\n',
    });

    // git.fileVersions rejects path escape with PATH_ESCAPES
    const escapeRes = await client.call('git.fileVersions', {
      projectId: project.id,
      path: '../outside.txt',
    });
    expect(escapeRes.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'PATH_ESCAPES' },
    });

    // git.worktrees returns main + linked worktree
    const wtRes = await client.call('git.worktrees', { projectId: project.id });
    const worktrees = wtRes.result as Array<{ isMain: boolean; branch: string | null }>;
    expect(worktrees).toHaveLength(2);
    expect(worktrees[0]?.isMain).toBe(true);
    expect(worktrees[0]?.branch).toBe('main');
    expect(worktrees[1]?.isMain).toBe(false);
    expect(worktrees[1]?.branch).toBe('feat/extra');

    // Unknown projectId -> PROJECT_NOT_FOUND across all git.* RPCs
    for (const [method, params] of [
      ['git.status', { projectId: 'missing-id' }],
      ['git.fileVersions', { projectId: 'missing-id', path: 'README.md' }],
      ['git.worktrees', { projectId: 'missing-id' }],
    ] as const) {
      const missingRes = await client.call(method, { ...params });
      expect(missingRes.error).toMatchObject({
        code: RPC_DOMAIN_ERROR_CODE,
        data: { code: 'PROJECT_NOT_FOUND' },
      });
    }
  }, 20_000);
});

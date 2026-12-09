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
  notifications: Record<string, unknown>[];
  close(): Promise<void>;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-projects-rpc-test-${id}`;
  }
  return join(tmpdir(), `hs-projects-rpc-test-${id}.sock`);
}

async function connectTestClient(pipePath: string, token?: string): Promise<TestRpcClient> {
  const socket = await new Promise<Socket>((resolve, reject) => {
    const sock = connect(pipePath);
    sock.once('error', reject);
    sock.once('connect', () => resolve(sock));
  });

  const pending = new Map<number, (msg: Record<string, unknown>) => void>();
  const notifications: Record<string, unknown>[] = [];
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
        } else if (typeof msg.method === 'string') {
          notifications.push(msg);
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

  if (token) {
    const hello = await call('core.hello', {
      token,
      client: 'projects-rpc-test',
      protocolVersion: 1,
    });
    expect(hello.error).toBeUndefined();
  }

  return {
    call,
    notifications,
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

describe('projects lifecycle RPC methods', () => {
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
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        } catch {
          // Best-effort temp cleanup: a lingering git child can briefly hold the cwd on Windows.
        }
      }
    }
  });

  async function setup(): Promise<{
    client: TestRpcClient;
    sandbox: string;
    server: RpcServerHandle;
  }> {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-projects-rpc-'));
    tempDirs.push(sandbox);
    const server = await startServer({
      dataDir: join(sandbox, 'data'),
      pipePath: createUniquePipePath(),
    });
    servers.push(server);
    const client = await connectTestClient(server.pipePath, server.token);
    clients.push(client);
    return { client, sandbox, server };
  }

  function errorOf(res: Record<string, unknown>): { code: number; data: Record<string, unknown> } {
    return res.error as { code: number; data: Record<string, unknown> };
  }

  it('adds non-git folders and maps typed errors with data.path', async () => {
    const { client, sandbox } = await setup();
    const plain = join(sandbox, 'Área de Trabalho', 'projeto ç');
    mkdirSync(plain, { recursive: true });
    const file = join(sandbox, 'file.txt');
    writeFileSync(file, 'x');

    const ok = await client.call('projects.add', { rootPath: plain });
    expect(ok.error).toBeUndefined();
    const project = ok.result as { id: string; lastOpenedAt: string };
    expect(project.lastOpenedAt).toEqual(expect.any(String));

    const missing = errorOf(await client.call('projects.add', { rootPath: join(sandbox, 'nope') }));
    expect(missing.code).toBe(RPC_DOMAIN_ERROR_CODE);
    expect(missing.data).toMatchObject({ code: 'E_PATH_NOT_FOUND', path: join(sandbox, 'nope') });

    const notDir = errorOf(await client.call('projects.add', { rootPath: file }));
    expect(notDir.data).toMatchObject({ code: 'E_NOT_A_DIRECTORY', path: file });

    const dup = errorOf(await client.call('projects.add', { rootPath: plain }));
    expect(dup.data).toMatchObject({ code: 'E_ALREADY_REGISTERED', project: { id: project.id } });
    expect(dup.data.path).toEqual(expect.any(String));
  });

  it('answers git.status on a non-git project with E_NOT_A_GIT_REPO', async () => {
    const { client, sandbox } = await setup();
    const plain = join(sandbox, 'plain');
    mkdirSync(plain, { recursive: true });
    const project = (await client.call('projects.add', { rootPath: plain })).result as {
      id: string;
    };

    const res = errorOf(await client.call('git.status', { projectId: project.id }));
    expect(res.code).toBe(RPC_DOMAIN_ERROR_CODE);
    expect(res.data.code).toBe('E_NOT_A_GIT_REPO');
  });

  it('open/recent/remove lifecycle', async () => {
    const { client, sandbox } = await setup();
    const a = join(sandbox, 'a');
    const b = join(sandbox, 'b');
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    const pa = (await client.call('projects.add', { rootPath: a })).result as { id: string };
    const pb = (await client.call('projects.add', { rootPath: b })).result as { id: string };

    await new Promise((r) => setTimeout(r, 5));
    const opened = (await client.call('projects.open', { id: pa.id })).result as {
      id: string;
      lastOpenedAt: string;
    };
    expect(opened.id).toBe(pa.id);

    const recent = (await client.call('projects.recent', { limit: 5 })).result as Array<{
      id: string;
    }>;
    expect(recent.map((p) => p.id)).toEqual([pa.id, pb.id]);

    const removed = await client.call('projects.remove', { id: pa.id });
    expect(removed.error).toBeUndefined();
    const list = (await client.call('projects.list', {})).result as Array<{ id: string }>;
    expect(list.map((p) => p.id)).toEqual([pb.id]);

    const gone = errorOf(await client.call('projects.open', { id: pa.id }));
    expect(gone.data.code).toBe('PROJECT_NOT_FOUND');
  });

  it('projects.clearRecent removes from recent without deleting the project', async () => {
    const { client, sandbox } = await setup();
    const a = join(sandbox, 'a');
    mkdirSync(a, { recursive: true });
    const pa = (await client.call('projects.add', { rootPath: a })).result as { id: string };
    await client.call('projects.open', { id: pa.id });

    const cleared = await client.call('projects.clearRecent', { id: pa.id });
    expect(cleared.error).toBeUndefined();
    expect(cleared.result).toEqual({});
    const recent = (await client.call('projects.recent', {})).result as unknown[];
    expect(recent).toHaveLength(0);
    const list = (await client.call('projects.list', {})).result as Array<{ id: string }>;
    expect(list.map((p) => p.id)).toEqual([pa.id]);

    const missing = errorOf(await client.call('projects.clearRecent', { id: 'nope' }));
    expect(missing.data.code).toBe('PROJECT_NOT_FOUND');
  });

  it('announces only committed registry removals to authenticated peers', async () => {
    const { client, sandbox, server } = await setup();
    const observer = await connectTestClient(server.pipePath, server.token);
    const guest = await connectTestClient(server.pipePath);
    clients.push(observer, guest);
    const root = join(sandbox, 'projeto removido');
    mkdirSync(root);
    const { id, rootPath } = (await client.call('projects.add', { rootPath: root })).result as {
      id: string;
      rootPath: string;
    };

    expect((await client.call('projects.clearRecent', { id })).error).toBeUndefined();
    expect((await client.call('projects.remove', { id: 'missing' })).error).toBeDefined();
    expect(client.notifications).toEqual([]);
    expect((await client.call('projects.remove', { id })).error).toBeUndefined();
    await observer.call('projects.list', {});
    await guest.call('core.hello', { token: server.token, client: 'late', protocolVersion: 1 });
    const expected = [{ jsonrpc: '2.0', method: 'projects.removed', params: { id, rootPath } }];
    expect(client.notifications).toEqual(expected);
    expect(observer.notifications).toEqual(expected);
    expect(guest.notifications).toEqual([]);
  });
});

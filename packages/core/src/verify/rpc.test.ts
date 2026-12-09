import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project, ScriptRunResult, SpecItemStatus, VerifyResult } from '@hs/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runGit } from '../git/git.js';
import { RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';

// Spawns real child processes: slow on loaded Windows hosts, so this file (only) gets 30 s.
vi.setConfig({ testTimeout: 30_000 });

interface RpcMessage {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface TestRpcClient {
  notifications: Array<{ method: string; params: Record<string, unknown> }>;
  call<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<RpcMessage & { result?: T }>;
  close(): Promise<void>;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-verify-rpc-${id}`;
  }
  return join(tmpdir(), `hs-verify-rpc-${id}.sock`);
}

async function connectRpcClient(pipePath: string, token: string): Promise<TestRpcClient> {
  const socket = await new Promise<Socket>((resolve, reject) => {
    const sock = connect(pipePath);
    const onError = (err: Error): void => {
      sock.off('connect', onConnect);
      reject(err);
    };
    const onConnect = (): void => {
      sock.off('error', onError);
      resolve(sock);
    };
    sock.once('error', onError);
    sock.once('connect', onConnect);
  });

  const notifications: Array<{ method: string; params: Record<string, unknown> }> = [];
  const pending = new Map<string | number, (msg: RpcMessage) => void>();
  let nextId = 1;
  let buffer = '';

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line.trim().length > 0) {
        const msg = JSON.parse(line) as RpcMessage;
        if (msg.id !== undefined && msg.id !== null) {
          const resolver = pending.get(msg.id);
          if (resolver) {
            pending.delete(msg.id);
            resolver(msg);
          }
        } else if (msg.method) {
          notifications.push({ method: msg.method, params: msg.params ?? {} });
        }
      }
      nl = buffer.indexOf('\n');
    }
  });

  const call = async <T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<RpcMessage & { result?: T }> => {
    const id = nextId;
    nextId += 1;
    const responsePromise = new Promise<RpcMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC call ${method} timed out`));
      }, 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });

    socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return (await responsePromise) as RpcMessage & { result?: T };
  };

  const hello = await call('core.hello', { token, client: 'verify-rpc-test', protocolVersion: 1 });
  if (hello.error) {
    throw new Error(`core.hello failed: ${hello.error.message}`);
  }

  return {
    notifications,
    call,
    async close() {
      socket.destroy();
    },
  };
}

async function initTempGitRepo(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  await runGit(dir, ['init']);
  await runGit(dir, ['config', 'user.email', 'verify-rpc@harness.local']);
  await runGit(dir, ['config', 'user.name', 'Harness Verify RPC']);
  writeFileSync(join(dir, '.gitignore'), '.harness-studio/out/\n', 'utf8');
  mkdirSync(join(dir, '.harness-studio'), { recursive: true });
  writeFileSync(
    join(dir, '.harness-studio', 'project.yaml'),
    'version: 1\nspec:\n  - SPEC.md\n',
    'utf8',
  );
  writeFileSync(join(dir, 'SPEC.md'), '- [x] Implement verify-bundle <!-- id: AC-1 -->\n', 'utf8');
  await runGit(dir, ['add', '.gitignore', '.harness-studio/project.yaml', 'SPEC.md']);
  await runGit(dir, ['commit', '-m', 'init']);
  return dir;
}

describe('verify.run JSON-RPC & spec.status integration', () => {
  const tempDirs: string[] = [];
  const servers: RpcServerHandle[] = [];
  const clients: TestRpcClient[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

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

  it('runs verify.run, broadcasts verify.progress, persists to VerificationRepo, and updates spec.status to done_verified', async () => {
    const dataDir = makeTempDir('hs-verify-rpc-data-');
    const repoDir = await initTempGitRepo(makeTempDir('hs-verify-rpc-repo-'));

    const nodePath = JSON.stringify(process.execPath);
    writeFileSync(
      join(repoDir, '.harness-studio', 'verify.yaml'),
      `version: 1
fail_fast: false
steps:
  - id: lint
    run: [${nodePath}, "-e", "console.log('lint ok')"]
    timeout_s: 30
  - id: unit
    run: [${nodePath}, "-e", "console.log('unit ok')"]
    timeout_s: 30
`,
      'utf8',
    );
    await runGit(repoDir, ['add', '.harness-studio/verify.yaml']);
    await runGit(repoDir, ['commit', '-m', 'add verify config']);

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectRpcClient(server.pipePath, server.token);
    clients.push(client);

    const added = await client.call<Project>('projects.add', { rootPath: repoDir });
    expect(added.error).toBeUndefined();
    const projectId = added.result?.id ?? '';
    expect(projectId).not.toBe('');

    // Before verification: checked item is done_unverified
    const beforeSpec = await client.call<SpecItemStatus[]>('spec.status', { projectId });
    expect(beforeSpec.error).toBeUndefined();
    expect(beforeSpec.result).toHaveLength(1);
    expect(beforeSpec.result?.[0]).toMatchObject({
      id: 'AC-1',
      status: 'done_unverified',
    });

    const inactive = await client.call<VerifyResult>('verify.run', {
      projectId,
      requireActiveProject: true,
    });
    expect(inactive.error?.data).toMatchObject({ code: 'E_DESKTOP_NOT_AUTHORIZED' });
    expect(server.repos.verification.listByProject(projectId)).toEqual([]);
    await client.call('projects.open', { id: projectId });
    const plan = await client.call<{ digest: string }>('verify.describe', { id: projectId });
    expect(plan.result?.digest).toMatch(/^[a-f0-9]{64}$/);
    const changed = await client.call<VerifyResult>('verify.run', {
      projectId,
      requireActiveProject: true,
      expectedConfigDigest: '0'.repeat(64),
    });
    expect(changed.error?.data).toMatchObject({ code: 'VERIFY_CONFIG_CHANGED' });
    expect(server.repos.verification.listByProject(projectId)).toEqual([]);
    const verifyResp = await client.call<VerifyResult>('verify.run', {
      projectId,
      requireActiveProject: true,
      expectedConfigDigest: plan.result?.digest,
    });
    expect(verifyResp.error).toBeUndefined();
    expect(verifyResp.result?.status).toBe('passed');
    expect(verifyResp.result?.steps.map((s) => ({ id: s.id, status: s.status }))).toEqual([
      { id: 'lint', status: 'passed' },
      { id: 'unit', status: 'passed' },
    ]);

    // verify.progress notifications broadcasted in order
    const progressEvents = client.notifications.filter((n) => n.method === 'verify.progress');
    expect(progressEvents.map((n) => n.params)).toEqual([
      { projectId, stepId: 'lint', status: 'running' },
      { projectId, stepId: 'lint', status: 'passed' },
      { projectId, stepId: 'unit', status: 'running' },
      { projectId, stepId: 'unit', status: 'passed' },
    ]);

    // Persisted into VerificationRepo
    const persisted = server.repos.verification.listByProject(projectId);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.status).toBe('passed');
    expect(persisted[0]?.headSha).toBe(verifyResp.result?.headSha);
    expect(persisted[0]?.treeStateHash).toBe(verifyResp.result?.treeStateHash);

    // After verification: spec.status immediately reports done_verified with evidence
    const afterSpec = await client.call<SpecItemStatus[]>('spec.status', { projectId });
    expect(afterSpec.error).toBeUndefined();
    expect(afterSpec.result?.[0]).toMatchObject({
      id: 'AC-1',
      status: 'done_verified',
      evidence: {
        runId: persisted[0]?.id,
        headSha: verifyResp.result?.headSha,
      },
    });

    // Built-in script `verify.bundle` is wired and executable via scripts.run
    const scriptRun = await client.call<ScriptRunResult<VerifyResult>>('scripts.run', {
      id: 'verify.bundle',
      args: { projectId },
    });
    expect(scriptRun.error).toBeUndefined();
    expect(scriptRun.result?.status).toBe('ok');
    expect(scriptRun.result?.output?.status).toBe('passed');
  });

  it('returns VERIFY_CONFIG_MISSING domain error when verify.yaml is absent and validates taskId/worktreePath', async () => {
    const dataDir = makeTempDir('hs-verify-rpc-err-data-');
    const repoDir = await initTempGitRepo(makeTempDir('hs-verify-rpc-err-repo-'));
    const outsideDir = makeTempDir('hs-verify-rpc-outside-');

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectRpcClient(server.pipePath, server.token);
    clients.push(client);

    const added = await client.call<Project>('projects.add', { rootPath: repoDir });
    const projectId = added.result?.id ?? '';

    const missingResp = await client.call('verify.run', { projectId });
    expect(missingResp.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'VERIFY_CONFIG_MISSING' },
    });

    const badTaskResp = await client.call('verify.run', {
      projectId,
      taskId: 'nonexistent-task',
    });
    expect(badTaskResp.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'TASK_NOT_FOUND' },
    });

    const badWorktreeResp = await client.call('verify.run', {
      projectId,
      worktreePath: outsideDir,
    });
    expect(badWorktreeResp.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'INVALID_WORKTREE' },
    });
  });
});

import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project, ScriptRunResult, Task, VerifyResult } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runGit } from '../git/git.js';
import { RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';

interface RpcMessage {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface TestRpcClient {
  call<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<RpcMessage & { result?: T }>;
  close(): Promise<void>;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-report-rpc-${id}`;
  }
  return join(tmpdir(), `hs-report-rpc-${id}.sock`);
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

  const hello = await call('core.hello', { token, client: 'report-rpc-test', protocolVersion: 1 });
  if (hello.error) {
    throw new Error(`core.hello failed: ${hello.error.message}`);
  }

  return {
    call,
    async close() {
      socket.destroy();
    },
  };
}

async function initTempGitRepo(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  await runGit(dir, ['init']);
  await runGit(dir, ['config', 'user.email', 'report-rpc@harness.local']);
  await runGit(dir, ['config', 'user.name', 'Harness Report RPC']);
  mkdirSync(join(dir, '.harness-studio'), { recursive: true });
  writeFileSync(
    join(dir, '.harness-studio', 'project.yaml'),
    'version: 1\nspec:\n  - SPEC.md\n',
    'utf8',
  );
  const nodePath = JSON.stringify(process.execPath);
  writeFileSync(
    join(dir, '.harness-studio', 'verify.yaml'),
    `version: 1
fail_fast: false
steps:
  - id: unit
    run: [${nodePath}, "-e", "console.log('unit passed')"]
    timeout_s: 30
`,
    'utf8',
  );
  writeFileSync(join(dir, 'SPEC.md'), '- [x] Deliver report.build <!-- id: R-1 -->\n', 'utf8');
  writeFileSync(join(dir, 'baseline.ts'), 'export const base = 1;\n', 'utf8');
  await runGit(dir, ['add', '.']);
  await runGit(dir, ['commit', '-m', 'init']);
  return dir;
}

describe('report.build JSON-RPC & scripts.run integration', () => {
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
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }
  });

  it('builds deterministic report via report.build RPC and scripts.run, separating baseline, untracked, symbols, and stale verification', async () => {
    const dataDir = makeTempDir('hs-report-rpc-data-');
    const repoDir = await initTempGitRepo(makeTempDir('hs-report-rpc-repo-'));

    // Pre-existing dirty file before task creation (baseline)
    writeFileSync(join(repoDir, 'baseline.ts'), 'export const base = 2;\n', 'utf8');

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectRpcClient(server.pipePath, server.token);
    clients.push(client);

    const added = await client.call<Project>('projects.add', { rootPath: repoDir });
    const projectId = added.result?.id ?? '';
    expect(projectId).not.toBe('');

    // Create task capturing baseline.ts
    const taskResp = await client.call<Task>('tasks.create', {
      projectId,
      title: 'Tarefa de Relatório',
      specRef: 'R-1',
      class: 'N1',
    });
    expect(taskResp.error).toBeUndefined();
    const taskId = taskResp.result?.id ?? '';

    // Make task-specific edits + untracked file
    writeFileSync(
      join(repoDir, 'feature.ts'),
      'export function computeReportSummary() {\n  return "ok";\n}\n',
      'utf8',
    );
    await runGit(repoDir, ['add', 'feature.ts']);
    writeFileSync(join(repoDir, 'scratch-untracked.txt'), 'temp\n', 'utf8');

    // Run verification
    const verifyResp = await client.call<VerifyResult>('verify.run', { projectId, taskId });
    expect(verifyResp.error).toBeUndefined();
    expect(verifyResp.result?.status).toBe('passed');

    // Build report immediately (fresh verification)
    const freshResp = await client.call<{ markdown: string; json: Record<string, unknown> }>(
      'report.build',
      {
        projectId,
        taskId,
        summary: 'Resumo conciso da tarefa.',
      },
    );
    expect(freshResp.error).toBeUndefined();
    expect(freshResp.result?.markdown).toContain('Tarefa de Relatório');
    expect(freshResp.result?.markdown).toContain('computeReportSummary');
    expect(freshResp.result?.markdown).toContain('heurístico regex');
    expect(freshResp.result?.markdown).toContain('scratch-untracked.txt');
    // Untouched baseline.ts must NOT leak into task changes section (including symbols)
    const freshTaskSection =
      freshResp.result?.markdown
        .split('## Alterações da tarefa')[1]
        ?.split('## Alterações do baseline pré-existente')[0] ?? '';
    expect(freshTaskSection).toContain('feature.ts');
    expect(freshTaskSection).not.toContain('baseline.ts');
    expect(freshResp.result?.json).toMatchObject({
      verificationStale: false,
      verificationEffectiveStatus: 'passed',
      summaryOverTarget: false,
    });

    // Mutate tree AFTER verification -> report must flag verification stale!
    writeFileSync(join(repoDir, 'scratch-untracked.txt'), 'mutated after verify\n', 'utf8');

    const staleResp = await client.call<{ markdown: string; json: Record<string, unknown> }>(
      'report.build',
      {
        projectId,
        taskId,
        base: 'HEAD',
      },
    );
    expect(staleResp.error).toBeUndefined();
    expect(staleResp.result?.json).toMatchObject({
      verificationStale: true,
      verificationEffectiveStatus: 'stale',
    });
    expect(staleResp.result?.markdown).toContain('AVISO: verificação stale');

    // Also callable via scripts.run('report.build')
    const scriptRun = await client.call<
      ScriptRunResult<{ markdown: string; json: Record<string, unknown> }>
    >('scripts.run', {
      id: 'report.build',
      args: { projectId, taskId, summary: 'Via scripts.run' },
    });
    expect(scriptRun.error).toBeUndefined();
    expect(scriptRun.result?.status).toBe('ok');
    expect(scriptRun.result?.output?.markdown).toContain('Via scripts.run');

    // Rejects invalid git ref in `base` and unknown `taskId`
    const badRef = await client.call('report.build', {
      projectId,
      base: '--exec=evil',
    });
    expect(badRef.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'INVALID_REF' },
    });

    const badTask = await client.call('report.build', {
      projectId,
      taskId: 'unknown-task-id',
    });
    expect(badTask.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'TASK_NOT_FOUND' },
    });
  }, 15_000);

  it('merges committed changes since task.baseSha with cumulative deltas, handles UNBORN baseSha, and rejects cross-project taskId', async () => {
    const dataDir = makeTempDir('hs-report-base-data-');
    const repoA = await initTempGitRepo(makeTempDir('hs-report-base-a-'));
    const repoUnborn = makeTempDir('hs-report-unborn-');
    await runGit(repoUnborn, ['init']);

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const client = await connectRpcClient(server.pipePath, server.token);
    clients.push(client);

    const addA = await client.call<Project>('projects.add', { rootPath: repoA });
    const projectAId = addA.result?.id ?? '';

    const addUnborn = await client.call<Project>('projects.add', { rootPath: repoUnborn });
    const projectUnbornId = addUnborn.result?.id ?? '';

    // Task created at Commit A
    const taskA = await client.call<Task>('tasks.create', {
      projectId: projectAId,
      title: 'Multi-commit task',
    });
    const taskAId = taskA.result?.id ?? '';

    // Commit B adds committed-only.ts (3 lines) and cumulative.ts (2 lines)
    writeFileSync(
      join(repoA, 'committed-only.ts'),
      'export function committedHelper() {\n  return 1;\n}\n',
      'utf8',
    );
    writeFileSync(
      join(repoA, 'cumulative.ts'),
      'export const a = 1;\nexport const b = 2;\n',
      'utf8',
    );
    await runGit(repoA, ['add', 'committed-only.ts', 'cumulative.ts']);
    await runGit(repoA, ['commit', '-m', 'commit B']);

    // Further working-tree edit to cumulative.ts (+2 more lines -> 4 lines total since baseSha)
    writeFileSync(
      join(repoA, 'cumulative.ts'),
      'export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\n',
      'utf8',
    );

    // Call report.build WITHOUT explicit `base` -> must use task.baseSha automatically
    const resp = await client.call<{
      markdown: string;
      json: {
        taskChanges: Array<{
          path: string;
          kind: string;
          added: number | null;
          removed: number | null;
        }>;
      };
    }>('report.build', {
      projectId: projectAId,
      taskId: taskAId,
    });
    expect(resp.error).toBeUndefined();
    const changesByPath = new Map((resp.result?.json.taskChanges ?? []).map((c) => [c.path, c]));
    expect(changesByPath.get('committed-only.ts')).toMatchObject({
      path: 'committed-only.ts',
      added: 3,
      removed: 0,
    });
    expect(changesByPath.get('cumulative.ts')).toMatchObject({
      path: 'cumulative.ts',
      kind: 'modified',
      added: 4,
      removed: 0,
    });
    expect(resp.result?.markdown).toContain('committedHelper');

    // Task on UNBORN repository (baseSha === 'UNBORN') must not crash report.build
    const unbornTask = await client.call<Task>('tasks.create', {
      projectId: projectUnbornId,
      title: 'Unborn task',
    });
    expect(unbornTask.result?.baseSha).toBe('UNBORN');
    writeFileSync(join(repoUnborn, 'first.ts'), 'export const first = true;\n', 'utf8');

    const unbornReport = await client.call<{ markdown: string; json: Record<string, unknown> }>(
      'report.build',
      {
        projectId: projectUnbornId,
        taskId: unbornTask.result?.id,
      },
    );
    expect(unbornReport.error).toBeUndefined();
    expect(unbornReport.result?.markdown).toContain('Unborn task');

    // Cross-project taskId must be rejected with TASK_NOT_FOUND
    const crossProjectResp = await client.call('report.build', {
      projectId: projectAId,
      taskId: unbornTask.result?.id,
    });
    expect(crossProjectResp.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: { code: 'TASK_NOT_FOUND' },
    });
  }, 15_000);
});

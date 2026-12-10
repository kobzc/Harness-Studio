import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RpcServerHandle, startServer } from '@hs/core';
import { DEFAULT_POLICY_YAML } from '@hs/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CoreRpcClient } from './client.js';
import { runCli } from './hs.js';

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-cli-test-${id}`;
  }
  return join(tmpdir(), `hs-cli-test-${id}.sock`);
}

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '--quiet'], { cwd: dir, windowsHide: true });
}

async function execCli(
  argv: string[],
  env: Record<string, string | undefined> = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    stdout(chunk) {
      stdout += chunk;
    },
    stderr(chunk) {
      stderr += chunk;
    },
    env,
    connect: CoreRpcClient.connectUnsupervisedForTest,
  });
  return { exitCode, stdout, stderr };
}

describe('hs CLI', () => {
  const tempDirs: string[] = [];
  const servers: RpcServerHandle[] = [];

  async function startTestServer(): Promise<{
    server: RpcServerHandle;
    dataDir: string;
    pipeArgs: string[];
  }> {
    const dataDir = mkdtempSync(join(tmpdir(), 'hs-cli-data-'));
    tempDirs.push(dataDir);
    const pipePath = createUniquePipePath();
    const server = await startServer({ dataDir, pipePath });
    servers.push(server);
    return {
      server,
      dataDir,
      pipeArgs: ['--pipe', server.pipePath, '--token-file', server.tokenPath],
    };
  }

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('runs hs status --json against a live named-pipe server', async () => {
    const { server, pipeArgs } = await startTestServer();

    const res = await execCli(['status', '--json', ...pipeArgs]);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe('');

    const payload = JSON.parse(res.stdout) as Record<string, unknown>;
    expect(payload).toMatchObject({
      ok: true,
      connected: true,
      coreVersion: server.coreVersion,
      schemaVersion: server.schemaVersion,
      pipePath: server.pipePath,
      projectCount: 0,
      quotaWindowCount: 0,
    });
  });

  it.skipIf(process.platform !== 'win32')(
    'rejects nonlocal Windows IPC before reading the token',
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'hs-cli-data-'));
      tempDirs.push(dataDir);
      const res = await execCli([
        'status',
        '--json',
        '--pipe',
        String.raw`\\qa.invalid\pipe\harness-studio`,
        '--token-file',
        join(dataDir, 'absent.token'),
      ]);
      expect(res.exitCode).toBe(1);
      expect(JSON.parse(res.stderr).error.code).toBe('INVALID_ENDPOINT');
    },
  );

  it('does not send a malformed tool token and rejects the token from an older core after restart', async () => {
    const { server, dataDir, pipeArgs } = await startTestServer();
    const alternateToken = join(dataDir, 'old.token');
    const alternateArgs = ['--pipe', server.pipePath, '--token-file', alternateToken];
    const missing = await execCli(['status', '--json', ...alternateArgs]);
    expect(JSON.parse(missing.stderr).error.code).toBe('TOKEN_MISSING');

    writeFileSync(alternateToken, 'not a generated credential');
    const malformed = await execCli(['status', '--json', ...alternateArgs]);
    expect(JSON.parse(malformed.stderr).error.code).toBe('INVALID_TOKEN_FILE');

    writeFileSync(alternateToken, server.token);
    await server.close();
    servers.pop();
    servers.push(await startServer({ dataDir, pipePath: server.pipePath }));
    const stale = await execCli(['status', '--json', ...alternateArgs]);
    expect(stale.exitCode).toBe(1);
    expect(JSON.parse(stale.stderr).error.message).toMatch(/invalid token/i);
    expect((await execCli(['status', '--json', ...pipeArgs])).exitCode).toBe(0);
  });

  it('rejects an unexpected handshake result before starting a CLI command', async () => {
    const { pipeArgs } = await startTestServer();
    const connection = vi.spyOn(CoreRpcClient.prototype, 'call').mockResolvedValueOnce({});
    try {
      const res = await execCli(['status', '--json', ...pipeArgs]);
      expect(res.exitCode).toBe(1);
      expect(JSON.parse(res.stderr).error.code).toBe('INVALID_HANDSHAKE');
      expect(connection).toHaveBeenCalledTimes(1);
    } finally {
      connection.mockRestore();
    }
  });

  it('runs hs projects add/list/active --json and accepts non-git folders and rejects missing paths cleanly', async () => {
    const { pipeArgs } = await startTestServer();
    const workspace = mkdtempSync(join(tmpdir(), 'hs-cli-ws-'));
    tempDirs.push(workspace);

    const gitRepo = join(workspace, 'Projeto Ação CLI');
    initGitRepo(gitRepo);

    const addRes = await execCli(['projects', 'add', gitRepo, '--json', ...pipeArgs]);
    expect(addRes.exitCode).toBe(0);
    const added = JSON.parse(addRes.stdout) as {
      ok: boolean;
      project: { id: string; name: string; rootPath: string };
    };
    expect(added.ok).toBe(true);
    expect(added.project.name).toBe('Projeto Ação CLI');
    expect(added.project.rootPath).toContain('Projeto Ação CLI');

    // Set active
    const activeRes = await execCli([
      'projects',
      'active',
      added.project.id,
      '--json',
      ...pipeArgs,
    ]);
    expect(activeRes.exitCode).toBe(0);
    expect(JSON.parse(activeRes.stdout)).toEqual({
      ok: true,
      activeProjectId: added.project.id,
    });

    // List projects
    const listRes = await execCli(['projects', 'list', '--json', ...pipeArgs]);
    expect(listRes.exitCode).toBe(0);
    const listed = JSON.parse(listRes.stdout) as { ok: boolean; projects: Array<{ id: string }> };
    expect(listed.projects.map((p) => p.id)).toEqual([added.project.id]);

    // Non-git folder is accepted (D-02)
    const nonGit = join(workspace, 'not-a-repo');
    mkdirSync(nonGit, { recursive: true });
    const plainRes = await execCli(['projects', 'add', nonGit, '--json', ...pipeArgs]);
    expect(plainRes.exitCode).toBe(0);

    // Missing path -> non-zero exit + JSON error with E_PATH_NOT_FOUND
    const badRes = await execCli([
      'projects',
      'add',
      join(workspace, 'missing'),
      '--json',
      ...pipeArgs,
    ]);
    expect(badRes.exitCode).not.toBe(0);
    const badErr = JSON.parse(badRes.stderr) as {
      ok: boolean;
      error: { message: string; data?: { code?: string } };
    };
    expect(badErr.ok).toBe(false);
    expect(badErr.error.data?.code).toBe('E_PATH_NOT_FOUND');
  });

  it('runs hs quota --json and returns persisted quota windows', async () => {
    const { server, pipeArgs } = await startTestServer();
    server.repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'five_hour',
      window: '5h',
      state: 'observed',
      usedPct: 42,
      remainingFraction: 0.58,
      source: 'claude-usage',
    });

    const res = await execCli(['quota', '--provider', 'claude', '--json', ...pipeArgs]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout) as {
      ok: boolean;
      windows: Array<{ providerId: string; usedPct: number }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.windows).toHaveLength(1);
    expect(payload.windows[0]).toMatchObject({ providerId: 'claude', usedPct: 42 });
  });

  it('supports hs verify, hs report, and hs routing apply against registered RPC methods', async () => {
    const { server, pipeArgs } = await startTestServer();
    const workspace = mkdtempSync(join(tmpdir(), 'hs-cli-routes-'));
    tempDirs.push(workspace);
    const gitRepo = join(workspace, 'repo-rpc');
    initGitRepo(gitRepo);

    const project = await server.projects.add(gitRepo);
    server.projects.setActive(project.id);

    server.registry.register('verify.run', {
      paramsSchema: z.object({
        projectId: z.string(),
        worktreePath: z.string().optional(),
        taskId: z.string().optional(),
      }),
      handler: (params) => ({ status: 'passed', echo: params }),
    });
    server.registry.register('report.build', {
      paramsSchema: z.object({
        projectId: z.string(),
        taskId: z.string().optional(),
        base: z.string().optional(),
        summary: z.string().optional(),
      }),
      handler: () => ({ markdown: '# Report\nOK', json: { ok: true } }),
    });
    server.registry.register('routing.apply', {
      paramsSchema: z.object({
        projectId: z.string(),
        policy: z.unknown(),
      }),
      handler: () => ({ policyVersion: 2, activeRoutingMd: '# Active Routing v2' }),
    });

    const verifyRes = await execCli(['verify', '--task', 'task-1', '--json', ...pipeArgs]);
    expect(verifyRes.exitCode).toBe(0);
    expect(JSON.parse(verifyRes.stdout)).toMatchObject({
      ok: true,
      result: { status: 'passed', echo: { projectId: project.id, taskId: 'task-1' } },
    });

    const reportRes = await execCli([
      'report',
      '--base',
      'main',
      '--summary',
      'done',
      '--json',
      ...pipeArgs,
    ]);
    expect(reportRes.exitCode).toBe(0);
    expect(JSON.parse(reportRes.stdout)).toMatchObject({
      ok: true,
      result: { markdown: '# Report\nOK', json: { ok: true } },
    });

    const policyFile = join(workspace, 'routing.yaml');
    writeFileSync(policyFile, 'version: 1\nallowed_providers:\n  - codex\n', 'utf8');
    const routingRes = await execCli([
      'routing',
      'apply',
      '--file',
      policyFile,
      '--json',
      ...pipeArgs,
    ]);
    expect(routingRes.exitCode).toBe(0);
    expect(JSON.parse(routingRes.stdout)).toMatchObject({
      ok: true,
      result: { policyVersion: 2, activeRoutingMd: '# Active Routing v2' },
    });
  });

  it('returns non-zero exit and structured JSON error when core is unreachable or args are invalid', async () => {
    const missingDir = mkdtempSync(join(tmpdir(), 'hs-cli-missing-'));
    tempDirs.push(missingDir);
    const tokenPath = join(missingDir, 'core.token');
    writeFileSync(tokenPath, 'a'.repeat(64), 'utf8');

    const unreachable = await execCli([
      'status',
      '--json',
      '--pipe',
      createUniquePipePath(),
      '--token-file',
      tokenPath,
    ]);
    expect(unreachable.exitCode).not.toBe(0);
    const unreachableErr = JSON.parse(unreachable.stderr) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(unreachableErr.ok).toBe(false);
    expect(unreachableErr.error.code).toBe('CORE_UNREACHABLE');

    const invalidArgs = await execCli(['unknown-command', '--json']);
    expect(invalidArgs.exitCode).not.toBe(0);
    const argErr = JSON.parse(invalidArgs.stderr) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(argErr.ok).toBe(false);
    expect(argErr.error.code).toBe('INVALID_ARGS');

    // Domain RPC errors (verify.run on unknown project) and invalid routing policy params surface JSON-RPC codes cleanly
    const { server, pipeArgs } = await startTestServer();
    const verifyDomainErr = await execCli(['verify', '--project', 'proj-1', '--json', ...pipeArgs]);
    expect(verifyDomainErr.exitCode).not.toBe(0);
    expect(JSON.parse(verifyDomainErr.stderr)).toMatchObject({
      ok: false,
      error: { code: -32002 },
    });

    // Incomplete policy YAML -> JSON-RPC INVALID_PARAMS (-32602)
    const badPolicyFile = join(missingDir, 'bad-routing.yaml');
    writeFileSync(badPolicyFile, 'version: 1\nallowed_providers:\n  - codex\n', 'utf8');
    const invalidParams = await execCli([
      'routing',
      'apply',
      '--project',
      'proj-1',
      '--file',
      badPolicyFile,
      '--json',
      ...pipeArgs,
    ]);
    expect(invalidParams.exitCode).not.toBe(0);
    expect(JSON.parse(invalidParams.stderr)).toMatchObject({
      ok: false,
      error: { code: -32602 },
    });

    // Valid policy YAML against real project -> succeeds with v1, and fable on claude:pro -> -32002 (fable_on_pro)
    const gitRepo = join(missingDir, 'real-routing-repo');
    initGitRepo(gitRepo);
    const project = await server.projects.add(gitRepo);

    const validPolicyFile = join(missingDir, 'valid-routing.yaml');
    writeFileSync(validPolicyFile, DEFAULT_POLICY_YAML, 'utf8');
    const validApply = await execCli([
      'routing',
      'apply',
      '--project',
      project.id,
      '--file',
      validPolicyFile,
      '--json',
      ...pipeArgs,
    ]);
    expect(validApply.exitCode).toBe(0);
    expect(JSON.parse(validApply.stdout)).toMatchObject({
      ok: true,
      result: { policyVersion: 1 },
    });

    const fablePolicyFile = join(missingDir, 'fable-routing.yaml');
    writeFileSync(
      fablePolicyFile,
      DEFAULT_POLICY_YAML.replace('claude-opus-5-5', 'claude-fable-5-2'),
      'utf8',
    );
    const fableApply = await execCli([
      'routing',
      'apply',
      '--project',
      project.id,
      '--file',
      fablePolicyFile,
      '--json',
      ...pipeArgs,
    ]);
    expect(fableApply.exitCode).not.toBe(0);
    expect(JSON.parse(fableApply.stderr)).toMatchObject({
      ok: false,
      error: {
        code: -32002,
        data: expect.objectContaining({ code: 'fable_on_pro' }),
      },
    });
  });
});

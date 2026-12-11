import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_POLICY_YAML,
  type DispatchSetupProfile,
  migrateRoutingPolicy,
  type RoutingPolicy,
  RoutingPolicyV2Schema,
  type ScriptRunResult,
} from '@hs/protocol';
import { parseRoutingYaml } from '@hs/scripts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../db/sqlite.js';
import { runGit } from '../git/git.js';
import { initializeCoreDatabase, RPC_DOMAIN_ERROR_CODE } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';
import { decideRoute } from './decision.js';
import { addChatProfiles } from './dispatch-setup.js';
import { RoutingService, RoutingServiceError } from './service.js';

async function initTempGitRepo(rootDir: string): Promise<string> {
  mkdirSync(rootDir, { recursive: true });
  await runGit(rootDir, ['init']);
  await runGit(rootDir, ['config', 'user.email', 'routing@harness.local']);
  await runGit(rootDir, ['config', 'user.name', 'Harness Routing']);
  writeFileSync(join(rootDir, 'README.md'), '# Routing Test Repo\n', 'utf8');
  await runGit(rootDir, ['add', 'README.md']);
  await runGit(rootDir, ['commit', '-m', 'init']);
  return rootDir;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-routing-test-${id}`;
  }
  return join(tmpdir(), `hs-routing-test-${id}.sock`);
}

function listTmpFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).filter((name) => name.endsWith('.tmp'));
}

function createRpcClient(socket: Socket) {
  const messages: Record<string, unknown>[] = [];
  const notifications: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  let buf = '';

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buf += chunk;
    let idx = buf.indexOf('\n');
    while (idx !== -1) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.trim().length > 0) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (!Object.hasOwn(parsed, 'id') && typeof parsed.method === 'string') {
          notifications.push(parsed);
        } else {
          const waiter = waiters.shift();
          if (waiter) {
            waiter(parsed);
          } else {
            messages.push(parsed);
          }
        }
      }
      idx = buf.indexOf('\n');
    }
  });

  return {
    notifications,
    async request(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
      socket.write(`${JSON.stringify(payload)}\n`);
      const queued = messages.shift();
      if (queued) {
        return queued;
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('RPC timeout')), 5000);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
  };
}

describe('packages/core/routing/service', () => {
  const tempDirs: string[] = [];
  const dbs: Array<ReturnType<typeof openDatabase>> = [];
  const servers: RpcServerHandle[] = [];
  const sockets: Socket[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.destroy();
    }
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects fable on claude:pro and writes zero files even with a legacy billing opt-in', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-routing-fable-'));
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    repos.settings.set('allow_additional_billing', true);
    const project = repos.projects.add({ rootPath: repoDir, name: 'fable-check' });

    const updatedEvents: Array<{ projectId: string; policyVersion: number }> = [];
    const service = new RoutingService({
      projectsRepo: repos.projects,
      routingPoliciesRepo: repos.routingPolicies,
      settingsRepo: repos.settings,
      onPolicyUpdated: (evt) => updatedEvents.push(evt),
    });

    const basePolicy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const badPolicy: RoutingPolicy = {
      ...basePolicy,
      plans: { ...basePolicy.plans, claude: 'claude:pro' },
      classes: {
        ...basePolicy.classes,
        EXC: {
          ...basePolicy.classes.EXC,
          claude: { model: 'claude-fable-5-2', effort: 'high' },
        },
      },
    };

    await expect(service.apply(project.id, badPolicy)).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof RoutingServiceError)) {
        return false;
      }
      expect(err.code).toBe('fable_on_pro');
      expect(err.reason).toBe('fable_on_pro');
      expect(err.violations[0]).toMatchObject({
        reason: 'fable_on_pro',
        taskClass: 'EXC',
        provider: 'claude',
        model: 'claude-fable-5-2',
      });
      return true;
    });

    // Zero files written, zero version increments, zero notifications
    const hsDir = join(repoDir, '.harness-studio');
    expect(existsSync(join(hsDir, 'routing.yaml'))).toBe(false);
    expect(existsSync(join(hsDir, 'active-routing.md'))).toBe(false);
    expect(listTmpFiles(hsDir)).toEqual([]);
    expect(updatedEvents).toEqual([]);

    const current = await service.get(project.id);
    expect(current.policyVersion).toBe(0);
    expect(current.activeRoutingMd).toBeNull();
  });

  it('migrates an active v1 once, preserves its bytes and uses the role matrix for local decisions', async () => {
    const projectRoot = makeTempDir('hs-routing-v2-');
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const project = repos.projects.add({ rootPath: projectRoot });
    const service = new RoutingService({ projectsRepo: repos.projects });
    await service.apply(project.id, parseRoutingYaml(DEFAULT_POLICY_YAML));
    const policyPath = join(projectRoot, '.harness-studio', 'routing.yaml');
    const backupPath = join(projectRoot, '.harness-studio', 'routing.v1.bak.yaml');
    const original = readFileSync(policyPath);

    const pair = await Promise.all([service.getStudio(project.id), service.getStudio(project.id)]);
    const [studio] = pair;
    expect(pair[0]).toEqual(pair[1]);
    expect(studio.policyVersion).toBe(2);
    expect(readFileSync(backupPath)).toEqual(original);
    expect(service.history(project.id).map((entry) => entry.policyVersion)).toEqual([1, 2]);
    expect(service.version(project.id, 1)?.yaml).toBe(original.toString('utf8'));
    expect(studio.policy.roles.planning['N2+']?.prefer?.target).toHaveProperty('cross_module');
    expect(studio.policy.roles.implementation['N3+']?.prefer?.target).toHaveProperty(
      'requires_justification',
      true,
    );
    expect(
      RoutingPolicyV2Schema.safeParse({
        ...studio.policy,
        writes: { ...studio.policy.writes, single_writer_per_worktree: false },
      }).success,
    ).toBe(false);

    const next = structuredClone(studio.policy);
    const review = next.roles.review.N1;
    if (!review) throw new Error('Migrated review row missing');
    const codex = review.prefer;
    const claude = review.alternatives.find((choice) => choice.provider === 'claude');
    if (!codex || !claude) throw new Error('Migrated candidates missing');
    next.roles.review.N1 = { prefer: claude, alternatives: [codex] };
    await expect(service.applyStudio(project.id, next, 1)).rejects.toMatchObject({
      code: 'ROUTING_VERSION_CHANGED',
    });
    await expect(service.applyStudio(project.id, next, 2)).resolves.toMatchObject({
      policyVersion: 3,
    });
    await expect(
      service.apply(project.id, parseRoutingYaml(DEFAULT_POLICY_YAML)),
    ).rejects.toMatchObject({ code: 'ROUTING_VERSION_CHANGED' });
    expect(readFileSync(backupPath)).toEqual(original);
    const configured = repos.projects.getById(project.id);
    if (!configured) throw new Error('Project missing');
    const context = {
      project: configured,
      policy: service.readPolicy(project.id),
      capabilities: [],
      quota: [],
    };
    const request = { taskClass: 'N1', access: 'read_only', scope: 'localized' } as const;
    expect(decideRoute(context, { ...request, role: 'review' })).toMatchObject({
      accepted: false,
      target: { target: { provider: 'claude' } },
      alternatives: [{ target: { provider: 'codex' } }],
    });
    expect(decideRoute(context, { ...request, role: 'implementation' })).toMatchObject({
      target: { target: { provider: 'codex' } },
    });
    const externalYaml = `# changed elsewhere\n${readFileSync(policyPath, 'utf8')}`;
    writeFileSync(policyPath, externalYaml, 'utf8');
    await expect(service.applyStudio(project.id, next, 3)).rejects.toMatchObject({
      code: 'WRITE_FAILED',
    });
    expect(readFileSync(policyPath, 'utf8')).toBe(externalYaml);
    expect(service.history(project.id).at(-1)?.policyVersion).toBe(3);
  });

  it('refuses to import an unsafe policy found on disk when opening the Studio', async () => {
    const projectRoot = makeTempDir('hs-routing-unsafe-');
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const project = repos.projects.add({ rootPath: projectRoot });
    const hsDir = join(projectRoot, '.harness-studio');
    mkdirSync(hsDir);
    const original = DEFAULT_POLICY_YAML.replaceAll('claude-opus-5-5', 'claude-fable-5-2');
    writeFileSync(join(hsDir, 'routing.yaml'), original);
    const service = new RoutingService({ projectsRepo: repos.projects });
    await expect(service.getStudio(project.id)).rejects.toMatchObject({ code: 'fable_on_pro' });
    expect(service.history(project.id)).toEqual([]);
    expect(existsSync(join(hsDir, 'routing.v1.bak.yaml'))).toBe(false);
    expect(readFileSync(join(hsDir, 'routing.yaml'), 'utf8')).toBe(original);
  });

  it('imports a prior policy explicitly and adds a chat profile while preserving its budget and routes', async () => {
    const rootPath = makeTempDir('hs-dispatch-import-');
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const project = repos.projects.add({ rootPath });
    const service = new RoutingService({ projectsRepo: repos.projects });
    const saved = migrateRoutingPolicy(parseRoutingYaml(DEFAULT_POLICY_YAML));
    saved.budget.quota_floor_pct = 27;
    saved.roles.implementation.N1 = {
      prefer: { provider: 'codex', target: { model: 'gpt-6.1-terra', effort: 'low' } },
      alternatives: [],
    };
    const configRoot = join(rootPath, '.harness-studio');
    mkdirSync(configRoot);
    const file = join(configRoot, 'routing.yaml');
    const original = JSON.stringify(saved);
    writeFileSync(file, original);
    expect(await service.setupState(project.id)).toEqual({ source: 'file', policyVersion: 0 });
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(service.history(project.id)).toEqual([]);
    await expect(service.applyStudio(project.id, saved, 0)).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe(original);
    await service.importStudio(project.id);
    const previous = service.readPolicy(project.id);
    const profile: Pick<DispatchSetupProfile, 'target' | 'plan'> = {
      target: {
        provider: 'codex',
        model: 'gpt-6-luna',
        effort: 'low',
        speed: 'standard',
        serviceTier: 'standard',
      },
      plan: 'codex:team',
    };
    await service.applyStudio(project.id, addChatProfiles(previous, [profile], false), 1);
    const current = service.readPolicy(project.id);
    expect(current.budget).toEqual(previous.budget);
    expect(current.roles.review).toEqual(previous.roles.review);
    expect(current.roles.implementation.N1?.prefer).toEqual(
      previous.roles.implementation.N1?.prefer,
    );
    expect(current.roles.implementation.N1?.alternatives).toEqual([
      { provider: 'codex', target: { model: 'gpt-6-luna', effort: 'low', speed: 'standard' } },
    ]);
    expect(service.history(project.id)).toHaveLength(2);
  });

  it('restores both routing files when a v2 metadata transaction fails', async () => {
    const projectRoot = makeTempDir('hs-routing-transaction-');
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const project = repos.projects.add({ rootPath: projectRoot });
    const service = new RoutingService({ projectsRepo: repos.projects });
    const { policy, policyVersion } = await service.getStudio(project.id);
    vi.spyOn(repos.projects, 'setAllowedProviders').mockImplementationOnce(() => {
      throw new Error('simulated metadata write failure');
    });
    await expect(service.applyStudio(project.id, policy, policyVersion)).rejects.toThrow(
      'simulated metadata write failure',
    );
    expect(service.history(project.id)).toEqual([]);
    const hsDir = join(projectRoot, '.harness-studio');
    expect(readdirSync(hsDir)).toEqual([]);
    await expect(service.applyStudio(project.id, policy, policyVersion)).resolves.toMatchObject({
      policyVersion: 1,
    });
  });

  it('serializes two concurrent apply() calls on the same project into versions 1 and 2 with zero .tmp leftovers', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-routing-concurrent-'));
    const db = openDatabase(':memory:');
    dbs.push(db);
    const { repos } = initializeCoreDatabase(db);
    const project = repos.projects.add({ rootPath: repoDir, name: 'concurrent-project' });

    const notifiedVersions: number[] = [];
    const service = new RoutingService({
      projectsRepo: repos.projects,
      routingPoliciesRepo: repos.routingPolicies,
      settingsRepo: repos.settings,
      onPolicyUpdated: (evt) => notifiedVersions.push(evt.policyVersion),
    });

    const policy1 = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const policy2: RoutingPolicy = {
      ...policy1,
      classes: {
        ...policy1.classes,
        N1: {
          ...policy1.classes.N1,
          codex: { model: 'gpt-6-luna', effort: 'low' },
        },
      },
    };

    const [res1, res2] = await Promise.all([
      service.apply(project.id, policy1),
      service.apply(project.id, policy2),
    ]);

    expect([res1.policyVersion, res2.policyVersion]).toEqual([1, 2]);
    expect(res1.activeRoutingMd).toContain('v1');
    expect(res1.activeRoutingMd.length).toBeLessThanOrEqual(1200);
    expect(res2.activeRoutingMd).toContain('v2');
    expect(res2.activeRoutingMd).toContain('gpt-6-luna');
    expect(res2.activeRoutingMd.length).toBeLessThanOrEqual(1200);
    expect(notifiedVersions).toEqual([1, 2]);

    const hsDir = join(repoDir, '.harness-studio');
    expect(listTmpFiles(hsDir)).toEqual([]);
    expect(readFileSync(join(hsDir, 'active-routing.md'), 'utf8')).toContain('v2');

    const latest = await service.get(project.id);
    expect(latest.policyVersion).toBe(2);
    expect(latest.policy).toMatchObject({ classes: { N1: { codex: { model: 'gpt-6-luna' } } } });
  });

  it('exposes routing.get, routing.apply (broadcasting policy.updated), and scripts.run routing.apply over JSON-RPC', async () => {
    const dataDir = makeTempDir('hs-rpc-routing-data-');
    const repoDir = await initTempGitRepo(makeTempDir('hs-rpc-routing-repo-'));

    const server = await startServer({
      dataDir,
      pipePath: createUniquePipePath(),
    });
    servers.push(server);

    const socket = await new Promise<Socket>((resolve, reject) => {
      const sock = connect(server.pipePath);
      sock.once('error', reject);
      sock.once('connect', () => resolve(sock));
    });
    sockets.push(socket);

    const rpc = createRpcClient(socket);

    await rpc.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });

    const addResp = await rpc.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'projects.add',
      params: { rootPath: repoDir },
    });
    const project = addResp.result as { id: string };

    // Initial routing.get returns version 0 + default policy + null activeRoutingMd
    const initialResp = await rpc.request({
      jsonrpc: '2.0',
      id: 3,
      method: 'routing.get',
      params: { projectId: project.id },
    });
    expect(initialResp.result).toMatchObject({
      policyVersion: 0,
      activeRoutingMd: null,
    });

    // Apply v1 via routing.apply -> returns v1 & broadcasts policy.updated
    const policy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const applyResp = await rpc.request({
      jsonrpc: '2.0',
      id: 4,
      method: 'routing.apply',
      params: { projectId: project.id, policy },
    });
    const applyResult = applyResp.result as { policyVersion: number; activeRoutingMd: string };
    expect(applyResult.policyVersion).toBe(1);
    expect(applyResult.activeRoutingMd).toContain('v1');
    expect(applyResult.activeRoutingMd.length).toBeLessThanOrEqual(1200);

    // Wait a tick for notification delivery
    await new Promise((r) => setTimeout(r, 25));
    expect(rpc.notifications).toContainEqual({
      jsonrpc: '2.0',
      method: 'policy.updated',
      params: { projectId: project.id, policyVersion: 1 },
    });

    // Invalid coverage via RPC -> domain error with fable_on_pro
    const fablePolicy: RoutingPolicy = {
      ...policy,
      classes: {
        ...policy.classes,
        N3: {
          ...policy.classes.N3,
          claude: { model: 'claude-fable-5-2', effort: 'high' },
        },
      },
    };
    const fableResp = await rpc.request({
      jsonrpc: '2.0',
      id: 5,
      method: 'routing.apply',
      params: { projectId: project.id, policy: fablePolicy },
    });
    expect(fableResp.error).toMatchObject({
      code: RPC_DOMAIN_ERROR_CODE,
      data: expect.objectContaining({
        code: 'fable_on_pro',
      }),
    });

    // Execute routing.apply through scripts.run -> increments cleanly to v2
    const scriptRunResp = await rpc.request({
      jsonrpc: '2.0',
      id: 6,
      method: 'scripts.run',
      params: {
        id: 'routing.apply',
        args: {
          projectId: project.id,
          policy,
        },
      },
    });
    const scriptResult = scriptRunResp.result as ScriptRunResult<{
      policyVersion: number;
      activeRoutingMd: string;
    }>;
    expect(scriptResult.status).toBe('ok');
    expect(scriptResult.output?.policyVersion).toBe(2);
    expect(scriptResult.output?.activeRoutingMd).toContain('v2');
  });

  it('scans .claude/agents/*.md when Claude is targeted and persists versions across SQLite reopen', async () => {
    const repoDir = await initTempGitRepo(makeTempDir('hs-routing-agents-'));
    const dbDir = makeTempDir('hs-routing-db-');
    const dbPath = join(dbDir, 'harness.db');

    // Place a Claude subagent configured with fable while plan is claude:pro
    const agentsDir = join(repoDir, '.claude', 'agents');
    mkdirSync(agentsDir, { recursive: true });
    writeFileSync(
      join(agentsDir, 'architect.md'),
      '---\nname: architect\nmodel: claude-fable-5-2\n---\nReview architecture.\n',
      'utf8',
    );

    const db1 = openDatabase(dbPath);
    const { repos: repos1 } = initializeCoreDatabase(db1);
    const project = repos1.projects.add({ rootPath: repoDir, name: 'agents-check' });
    const service1 = new RoutingService({
      projectsRepo: repos1.projects,
      routingPoliciesRepo: repos1.routingPolicies,
      settingsRepo: repos1.settings,
    });

    const policy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    await expect(service1.apply(project.id, policy)).rejects.toMatchObject({
      code: 'fable_on_pro',
      reason: 'fable_on_pro',
    });
    expect(existsSync(join(repoDir, '.harness-studio', 'routing.yaml'))).toBe(false);

    // Fix subagent to sonnet -> apply v1 succeeds
    writeFileSync(
      join(agentsDir, 'architect.md'),
      '---\nname: architect\nmodel: claude-sonnet-5-5\n---\nReview architecture.\n',
      'utf8',
    );
    const v1 = await service1.apply(project.id, policy);
    expect(v1.policyVersion).toBe(1);
    db1.close();

    // Reopen SQLite (simulated daemon restart) -> version persists and next apply produces v2
    const db2 = openDatabase(dbPath);
    dbs.push(db2);
    const { repos: repos2 } = initializeCoreDatabase(db2);
    const service2 = new RoutingService({
      projectsRepo: repos2.projects,
      routingPoliciesRepo: repos2.routingPolicies,
      settingsRepo: repos2.settings,
    });

    const loaded = await service2.get(project.id);
    expect(loaded.policyVersion).toBe(1);
    expect(loaded.activeRoutingMd).toContain('v1');

    const v2 = await service2.apply(project.id, policy);
    expect(v2.policyVersion).toBe(2);
    expect(v2.activeRoutingMd).toContain('v2');
  });
});

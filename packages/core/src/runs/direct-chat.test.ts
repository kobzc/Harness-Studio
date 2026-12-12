import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DirectSend, PlanId, ProviderConnection, QuotaWindow } from '@hs/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AGY_CREDITS_DECLARATION_NEEDED,
  AGY_CREDITS_SOURCE,
} from '../adapters/operational/antigravity-observation.js';
import type { OperationalAdapter, TurnRequest } from '../adapters/operational/contracts.js';
import { composeCoverage } from '../billing/compose-coverage.js';
import { projectFileTools } from '../bridge/project-files.js';
import { migrate } from '../db/migrate.js';
import { createRepositories, type Repositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import { ACTIVE_PROJECT_SETTING_KEY } from '../projects/service.js';
import { readOnlySetupTargets } from '../routing/dispatch-setup.js';
import { DirectChatService } from './direct-chat.js';
import { OperationalService } from './operational.js';
import { OperationalStore } from './operational-store.js';

let db: DatabaseHandle;
let repos: Repositories;
let dir: string;
let ops: OperationalService;
let service: DirectChatService;
let nativeId: string;
let remaining: number;
let runTurn: ReturnType<typeof vi.fn<(request: TurnRequest) => Promise<void>>>;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'hs-direct-chat-')));
  db = openDatabase(':memory:');
  migrate(db);
  repos = createRepositories(db);
  nativeId = 'seat';
  remaining = 70;
  runTurn = vi.fn(async () => {});
  const adapters = Object.fromEntries(
    readOnlySetupTargets.map((target) => {
      const provider = target.provider;
      const antigravity = provider === 'antigravity';
      const cliVersion = antigravity ? '1.5.29' : provider === 'codex' ? '0.173.0' : '2.1.334';
      const plan: PlanId = antigravity
        ? 'antigravity:pro'
        : provider === 'codex'
          ? 'codex:team'
          : 'claude:pro';
      const runtime = antigravity
        ? 'agy-acp'
        : provider === 'codex'
          ? 'codex-appserver'
          : 'claude-streamjson';
      const adapter: OperationalAdapter = {
        provider,
        runtime,
        supportsReadOnlyAdmission: (version) => version === cliVersion,
        async open() {
          return {
            async probe(scope) {
              const now = Date.now();
              const quota: QuotaWindow[] = (['5h', '7d'] as const).map((window) => ({
                providerId: provider,
                plan,
                state: 'observed',
                bucket: antigravity ? 'gemini' : provider,
                window,
                readAt: new Date(now).toISOString(),
                resetsAt: new Date(now + 3600_000).toISOString(),
                usedPct: 100 - remaining,
                remainingFraction: remaining / 100,
                reason: null,
                source: 'fixture',
                rawRef: null,
                lastValid: null,
              }));
              const allowed = !antigravity || scope?.antigravityCreditConfirmedAt !== undefined;
              const connection: ProviderConnection = {
                provider,
                runtime,
                version: cliVersion,
                state: 'connected',
                auth: 'subscription',
                accountObserved: true,
                stableWorkspaceObserved: true,
                workspaceName: null,
                plan,
                models: [
                  { id: target.model, efforts: ['low', 'medium'], tier: null },
                  { id: 'not-covered', efforts: ['high'], tier: null },
                  { id: 'gpt-6.1-terra', efforts: ['high'], tier: 'priority' },
                ],
                quota,
                ordinaryUsageAllowed: allowed,
                coverage: 'unverified',
                observedAt: new Date(now).toISOString(),
              };
              const identity = {
                nativeAccountId: nativeId,
                nativeWorkspaceId: 'workspace',
                mode: 'subscription' as const,
                planRaw: plan,
                plan,
                source: 'fixture',
                cliVersion,
              };
              return {
                connection,
                authorization: {
                  identity,
                  evidence: composeCoverage(connection, identity, scope, {
                    allowed,
                    source: antigravity ? AGY_CREDITS_SOURCE : 'fixture',
                    value: allowed ? 'zero' : AGY_CREDITS_DECLARATION_NEEDED,
                  }),
                },
              };
            },
            async close() {},
            async run(request) {
              await request.beforeSend();
              await runTurn(request);
              request.onSession?.('native-session');
              request.onEvent({ type: 'message', text: 'From the agent' });
              return {
                status: 'done',
                text: 'From the agent',
                sessionRef: 'native-session',
                effectsUnknown: false,
                effectiveTarget: request.target,
              };
            },
          };
        },
      };
      return [provider, adapter];
    }),
  ) as Record<DirectSend['target']['provider'], OperationalAdapter>;
  ops = new OperationalService(new OperationalStore(db, repos), dir, () => {}, adapters);
  service = new DirectChatService(ops, dir);
});

afterEach(async () => {
  service.close();
  ops.close();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

const requestFor = (provider: DirectSend['target']['provider']): DirectSend => {
  const target = readOnlySetupTargets.find((item) => item.provider === provider);
  if (!target) throw new Error(`Missing fixture target for ${provider}`);
  return {
    projectId: null,
    target,
    files: 'none',
    prompt: 'Hello',
  };
};

it('sends and resumes without a project, routing policy, task, or native confirmation', async () => {
  const request = requestFor('codex');
  const first = await service.send(request);
  expect(first.kind).toBe('started');
  if (first.kind !== 'started') throw new Error(first.kind);
  await vi.waitFor(() => expect(service.history(null).turns[0]?.status).toBe('done'));
  service.close();
  service = new DirectChatService(ops, dir);
  expect(
    await service.send({ ...request, conversationId: first.conversationId, prompt: 'Again' }),
  ).toMatchObject({ kind: 'started' });
  await vi.waitFor(() => expect(service.history(null).turns[1]?.status).toBe('done'));
  expect(runTurn.mock.calls[1]?.[0].resumeSession).toBe('native-session');
  expect(repos.projects.list()).toEqual([]);
  expect(db.db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count).toBe(0);
  remaining = 10;
  repos.settings.set('direct_quota_floor', 15);
  expect(await service.send(request)).toEqual({ kind: 'blocked', reason: 'quota_floor' });
  expect(runTurn).toHaveBeenCalledTimes(2);
  repos.settings.set('direct_quota_floor', 0);
  expect(await service.send(request)).toMatchObject({ kind: 'started' });
  await vi.waitFor(() => expect(runTurn).toHaveBeenCalledTimes(3));
  await vi.waitFor(() =>
    expect(service.history(null).turns.every((t) => t.status === 'done')).toBe(true),
  );
  remaining = 0;
  expect(await service.send(request)).toEqual({ kind: 'blocked', reason: 'quota_exhausted' });
});

it('reuses the Claude billing attestation for the same identity and needs a fresh Antigravity zero declaration each turn', async () => {
  for (const provider of ['claude', 'antigravity'] as const) {
    const request = requestFor(provider);
    const first = await service.send(request);
    if (first.kind !== 'confirmation') throw new Error(first.kind);
    expect(first.billing).toBe(true);
    expect(first.zeroCredits).toBe(provider === 'antigravity');
    const started = await service.send(request, first.ticket);
    if (started.kind !== 'started') throw new Error(started.kind);
    await vi.waitFor(() =>
      expect(service.history(null).turns.find(({ id }) => id === started.turnId)?.status).toBe(
        'done',
      ),
    );
    const followup = { ...request, conversationId: started.conversationId, prompt: 'Continue' };
    const next = await service.send(followup);
    if (provider === 'claude') {
      if (next.kind !== 'started') throw new Error(next.kind);
      await vi.waitFor(() =>
        expect(service.history(null).turns.find(({ id }) => id === next.turnId)?.status).toBe(
          'done',
        ),
      );
      nativeId = 'different seat';
      expect(await service.send(followup)).toEqual({ kind: 'blocked', reason: 'account_changed' });
    } else {
      expect(next).toMatchObject({ kind: 'confirmation', billing: false, zeroCredits: true });
      expect(await service.send(followup, first.ticket)).toEqual({
        kind: 'blocked',
        reason: 'coverage_unverified',
      });
    }
  }
});

it('writes the selected non-Git folder through the approved tool without authorizing the project for routing', async () => {
  const folder = join(dir, 'existing folder');
  await mkdir(folder);
  await writeFile(join(folder, 'hello.txt'), 'before');
  const project = repos.projects.add({ rootPath: folder });
  repos.settings.set(ACTIVE_PROJECT_SETTING_KEY, project.id);
  const request = { ...requestFor('codex'), projectId: project.id, files: 'write' as const };
  const approval = await service.send(request);
  if (approval.kind !== 'confirmation') throw new Error(approval.kind);
  expect(approval.folder).toBe(folder);
  expect(runTurn).not.toHaveBeenCalled();
  runTurn.mockImplementationOnce(async ({ bridgeUrl }) => {
    if (!bridgeUrl) throw new Error('Expected the approved folder bridge');
    const rpc = async (method: string, params?: unknown) =>
      (
        await fetch(bridgeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        })
      ).json();
    await rpc('initialize');
    const call = (name: string, arguments_: object) =>
      rpc('tools/call', { name, arguments: arguments_ });
    const read = await call('read_project_text', { path: 'hello.txt' });
    const { content, sha256 } = JSON.parse(read.result.content[0].text);
    expect(content).toBe('before');
    const saved = await call('save_project_text', { path: 'hello.txt', content: 'after', sha256 });
    expect(saved.result.isError).toBeUndefined();
    expect((await call('read_project_text', { path: '../escape.txt' })).result.isError).toBe(true);
  });
  expect(await service.send(request, approval.ticket)).toMatchObject({ kind: 'started' });
  await vi.waitFor(() => expect(service.history(project.id).turns[0]?.status).toBe('done'));
  expect(await readFile(join(folder, 'hello.txt'), 'utf8')).toBe('after');
  expect(repos.projects.getById(project.id)?.allowedProviders).toEqual([]);
  expect(repos.routingPolicies.getLatest(project.id)).toBeNull();
});

it('resumes an existing Sem arquivos conversation and reads the full untracked document in pages', async () => {
  const folder = join(dir, 'existing folder');
  await mkdir(folder);
  const project = repos.projects.add({ rootPath: folder });
  repos.settings.set(ACTIVE_PROJECT_SETTING_KEY, project.id);
  const request = { ...requestFor('codex'), projectId: project.id };
  const started = await service.send(request);
  if (started.kind !== 'started') throw new Error(started.kind);
  await vi.waitFor(() => expect(service.history(project.id).turns[0]?.status).toBe('done'));
  db.db
    .prepare('UPDATE direct_conversations SET project_root=NULL WHERE id=?')
    .run(started.conversationId);
  const name = 'PLANO_PORTFOLIO.md';
  const document = '# Plano do Portfólio\n'.repeat(1530);
  await writeFile(join(folder, name), document);
  runTurn.mockImplementationOnce(async ({ bridgeUrl, resumeSession }) => {
    expect(resumeSession).toBe('native-session');
    if (!bridgeUrl) throw new Error('Expected the project context bridge');
    const call = async (method: string, params?: object) =>
      (
        await fetch(bridgeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        })
      ).json();
    await call('initialize');
    const tools = await call('tools/list');
    expect(tools.result.tools.map(({ name }: { name: string }) => name)).not.toContain(
      'save_project_text',
    );
    const read = async (offset: number) => {
      const page = await call('tools/call', {
        name: 'read_project_text',
        arguments: { path: name, offset },
      });
      return JSON.parse(page.result.content[0].text);
    };
    const first = await read(0);
    const second = await read(first.nextOffset);
    expect(second.nextOffset).toBeNull();
    expect(first.content + second.content).toBe(document);
  });
  const resumed = await service.send({ ...request, conversationId: started.conversationId });
  expect(resumed.kind).toBe('started');
  await vi.waitFor(() => expect(service.history(project.id).turns[1]?.status).toBe('done'));
});

it('denies protected paths and stale text edits without overwriting the file', async () => {
  await writeFile(join(dir, 'current.txt'), 'updated');
  const controller = new AbortController();
  const readOnly = projectFileTools(dir, false, controller.signal, async () => {});
  expect(readOnly.map(({ name }) => name)).not.toContain('save_project_text');
  const tools = projectFileTools(dir, true, controller.signal, async () => {});
  const save = tools.find(({ name }) => name === 'save_project_text');
  if (!save) throw new Error('Expected the approved text edit tool');
  await expect(save.call({ path: '.env', content: 'blocked', sha256: null })).rejects.toThrow();
  await expect(
    save.call({
      path: 'current.txt',
      content: 'overwrite',
      sha256: createHash('sha256').update('stale').digest('hex'),
    }),
  ).rejects.toThrow();
  expect(await readFile(join(dir, 'current.txt'), 'utf8')).toBe('updated');
});

it.each(['codex', 'claude', 'antigravity'] as const)(
  'approves an edit and revokes direct access for %s',
  async (provider) => {
    const folder = join(dir, 'test project');
    await mkdir(folder);
    const project = repos.projects.add({ rootPath: folder });
    repos.settings.set(ACTIVE_PROJECT_SETTING_KEY, project.id);
    const request = { ...requestFor(provider), projectId: project.id, permission: 'ask' as const };
    const authorized = async (input: DirectSend) => {
      const first = await service.send(input);
      return first.kind === 'confirmation' ? service.send(input, first.ticket) : first;
    };
    runTurn.mockImplementationOnce(async ({ bridgeUrl }) => {
      if (!bridgeUrl) throw new Error('Missing bridge');
      const call = async (method: string, params?: object) =>
        (
          await fetch(bridgeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          })
        ).json();
      await call('initialize');
      const created = await call('tools/call', {
        name: 'save_project_text',
        arguments: {
          path: 'SPEC.md',
          content: `# Spec${'文'.repeat(12000)}`,
          sha256: null,
        },
      });
      expect(created.result.isError).toBeUndefined();
    });
    const turn = await authorized(request);
    if (turn.kind !== 'started') throw new Error(turn.kind);
    const approval = await vi.waitFor(() => {
      const card = ops.approvals.list(project.id, turn.turnId)[0];
      if (!card) throw new Error('Missing direct write approval');
      return card;
    });
    expect(approval).toMatchObject({ operation: 'project_patch', paths: ['SPEC.md'] });
    await ops.approvals.resolve(project.id, turn.turnId, approval.id, true);
    await vi.waitFor(() => expect(service.history(project.id).turns[0]?.status).toBe('done'));
    expect(await readFile(join(folder, 'SPEC.md'), 'utf8')).toBe(`# Spec${'文'.repeat(12000)}`);
    expect(service.history(project.id).turns[0]?.tools).toContainEqual(
      expect.objectContaining({ name: 'SPEC.md', state: 'file' }),
    );
    service.setPermission(project.id, turn.conversationId, 'off');
    runTurn.mockImplementationOnce(async ({ bridgeUrl, resumeSession }) => {
      expect(bridgeUrl).toBeUndefined();
      expect(resumeSession).toBe('native-session');
    });
    expect(
      await authorized({
        ...requestFor(provider),
        projectId: project.id,
        conversationId: turn.conversationId,
      }),
    ).toMatchObject({ kind: 'started' });
    await vi.waitFor(() => expect(service.history(project.id).turns[1]?.status).toBe('done'));
  },
);

it('uses observed efforts, ignores uncovered targets and pages one conversation at a time', async () => {
  await ops.probe('codex');
  const targets = service.providers().find((p) => p.connection.provider === 'codex')?.targets;
  expect(targets?.map((t) => t.effort)).toEqual(['low', 'medium']);
  const request = requestFor('codex');
  const first = await service.send({ ...request, target: { ...request.target, effort: 'medium' } });
  if (first.kind !== 'started') throw new Error(first.kind);
  await vi.waitFor(() => expect(service.history(null).turns[0]?.status).toBe('done'));
  const insert = db.db.prepare(
    "INSERT INTO direct_turns (id,conversation_id,prompt,status) VALUES (?,?,?,'done')",
  );
  for (let i = 1; i <= 40; i++) insert.run(String(i), first.conversationId, String(i));
  const filter = { conversationId: first.conversationId };
  const page = service.history(null, filter);
  expect(page.hasOlder).toBe(true);
  expect(page.turns[0]?.prompt).toBe('11');
  expect(service.history(null, { ...filter, before: page.turns[0]?.id }).turns.at(-1)?.prompt).toBe(
    '10',
  );
  expect(service.history(null, { indexOnly: true }).turns).toEqual([]);
  expect(
    await service.send({ ...request, target: { ...request.target, effort: 'unknown' } }),
  ).toMatchObject({ reason: 'profile_unavailable' });
});

it('runs a real project test only with one explicit command approval and no Git', async () => {
  const rootPath = join(dir, 'project');
  await mkdir(rootPath);
  const project = repos.projects.add({ rootPath });
  repos.settings.set(ACTIVE_PROJECT_SETTING_KEY, project.id);
  await writeFile(join(rootPath, 'sample.test.cjs'), "console.log('test-project-ok');");
  let output = '';
  runTurn.mockImplementationOnce(async ({ bridgeUrl }) => {
    if (!bridgeUrl) throw new Error('Missing bridge');
    const rpc = async (method: string, params?: object) =>
      (
        await fetch(bridgeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        })
      ).json();
    await rpc('initialize');
    const command = (command: string) =>
      rpc('tools/call', { name: 'run_project_command', arguments: { command } });
    expect((await command('node --test && echo invalid')).result.isError).toBe(true);
    const result = await command('node --test');
    output = result.result.content[0].text;
  });
  const start = await service.send({
    ...requestFor('codex'),
    projectId: project.id,
    confirmCommands: true,
  });
  if (start.kind !== 'started') throw new Error(start.kind);
  await vi.waitFor(
    () =>
      expect(ops.approvals.list(project.id, start.turnId)[0]).toMatchObject({
        operation: 'project_command',
        paths: [rootPath],
        detail: expect.stringContaining('node --test'),
      }),
    { timeout: 4000 },
  );
  const [card] = ops.approvals.list(project.id, start.turnId);
  if (!card) throw new Error('No command approval');
  expect(output).toBe('');
  expect(service.terminal(project.id)).toEqual([]);
  await ops.approvals.resolve(project.id, start.turnId, card.id, true);
  await vi.waitFor(() => expect(output).toContain('test-project-ok'), { timeout: 8000 });
  expect(service.terminal(project.id)).toMatchObject([
    { command: 'node --test', exit: 0, output: expect.stringContaining('test-project-ok') },
  ]);
  expect(() => service.terminal('another-project')).toThrow();
  await vi.waitFor(() => expect(service.history(project.id).turns[0]?.status).toBe('done'));
  expect(ops.approvals.list(project.id, start.turnId)).toHaveLength(0);
}, 15000);

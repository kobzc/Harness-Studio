import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatAnswer, VerifyResult } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveHarnessPaths } from '../config/paths.js';
import { openDatabase } from '../db/sqlite.js';
import { getHeadSha } from '../git/git.js';
import { treeStateHash } from '../git/tree-hash.js';
import { initializeCoreDatabase } from '../rpc/methods.js';
import { type RpcServerHandle, startServer } from '../rpc/server.js';
import { answerChatLayer0 } from './answer.js';

function createTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function initGitRepo(dir: string): void {
  runGitSync(dir, ['init', '-b', 'main']);
  runGitSync(dir, ['config', 'user.email', 'test@harness-studio.local']);
  runGitSync(dir, ['config', 'user.name', 'Harness Test']);
  writeFileSync(join(dir, 'README.md'), '# Sample Repo\n', 'utf8');
  writeFileSync(
    join(dir, 'SPEC.md'),
    [
      '# Project Spec',
      '- [ ] `AC-1` Implementar autenticação local',
      '- [x] `AC-2` Validar parser sem evidência',
      '- [x] `AC-3` Item já verificado',
    ].join('\n'),
    'utf8',
  );
  runGitSync(dir, ['add', '.']);
  runGitSync(dir, ['commit', '-m', 'chore: initial commit']);
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-chat-test-${id}`;
  }
  return join(tmpdir(), `hs-chat-test-${id}.sock`);
}

interface RawPipeClient {
  sendJson(payload: unknown): void;
  nextMessage(timeoutMs?: number): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

async function connectRawClient(pipePath: string): Promise<RawPipeClient> {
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

  const queue: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  let buffer = '';

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
      buffer = buffer.slice(newlineIdx + 1);
      if (line.trim().length > 0) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const waiter = waiters.shift();
        if (waiter) {
          waiter(parsed);
        } else {
          queue.push(parsed);
        }
      }
      newlineIdx = buffer.indexOf('\n');
    }
  });

  return {
    sendJson(payload: unknown): void {
      socket.write(`${JSON.stringify(payload)}\n`);
    },
    nextMessage(timeoutMs = 3000): Promise<Record<string, unknown>> {
      const queued = queue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx !== -1) {
            waiters.splice(idx, 1);
          }
          reject(new Error(`Timed out waiting for RPC message after ${timeoutMs}ms`));
        }, timeoutMs);
        const onMsg = (msg: Record<string, unknown>): void => {
          clearTimeout(timer);
          resolve(msg);
        };
        waiters.push(onMsg);
      });
    },
    close(): Promise<void> {
      return new Promise((resolve) => {
        if (socket.destroyed) {
          resolve();
          return;
        }
        socket.once('close', () => resolve());
        socket.end();
      });
    },
  };
}

function assertValidMetadata(answer: ChatAnswer): void {
  expect(Number.isNaN(Date.parse(answer.asOf))).toBe(false);
  expect(answer.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(answer.sources.length).toBeGreaterThan(0);
  expect(answer.title.trim().length).toBeGreaterThan(0);
  expect(answer.blocks.length).toBeGreaterThan(0);
}

describe('answerChatLayer0 (zero-quota deterministic chat)', () => {
  const tempDirs: string[] = [];
  const servers: RpcServerHandle[] = [];
  const handlesToClose: Array<{ close(): void }> = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.close();
    }
    for (const handle of handlesToClose.splice(0)) {
      handle.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupWorkspace() {
    const dataDir = createTempDir('hs-chat-db-');
    const repoDir = createTempDir('hs-chat-repo-');
    tempDirs.push(dataDir, repoDir);
    initGitRepo(repoDir);

    const handle = openDatabase(join(dataDir, 'harness.db'));
    handlesToClose.push(handle);
    const { repos } = initializeCoreDatabase(handle);
    const project = repos.projects.add({
      rootPath: repoDir,
      name: 'sample-repo',
      allowedProviders: ['codex', 'claude'],
    });
    return { dataDir, repoDir, repos, project };
  }

  it('finds untracked plans from natural questions and follows up with local file content', async () => {
    const { repoDir, repos, project } = setupWorkspace();
    writeFileSync(join(repoDir, 'PLANO_PORTFOLIO.md'), '# Portfolio atual\n', 'utf8');
    repos.tasks.create({ projectId: project.id, title: 'Validar a navegação', baseSha: 'UNBORN' });
    const input = {
      projectId: project.id,
      repos,
      locale: 'pt-BR' as const,
      allowFileContext: true,
    };
    const docs = await answerChatLayer0({
      ...input,
      text: 'Pode me mostrar os planos e Specs que temos aqui?',
    });
    expect(docs.sources).toEqual(['project.local']);
    expect(JSON.stringify(docs.blocks)).toContain('PLANO_PORTFOLIO.md');
    const followup = await answerChatLayer0({
      ...input,
      previous: 'Você encontrou PLANO_PORTFOLIO.md?',
      text: 'E o conteúdo?',
    });
    expect(followup.blocks[0]?.data).toEqual({ text: '# Portfolio atual\n' });
    writeFileSync(join(repoDir, 'Plano amplo.md'), `${'a'.repeat(24000)}final`);
    const next = await answerChatLayer0({
      ...input,
      previous: 'Ler "Plano amplo.md"',
      text: 'Próxima parte',
    });
    expect(next.blocks[0]?.data).toEqual({ text: 'final' });
    writeFileSync(join(repoDir, 'SPEC-checkout.md'), '# Checkout');
    const specs = await answerChatLayer0({ ...input, text: 'Quais Specs existem?' });
    expect(JSON.stringify(specs.blocks)).not.toContain('PLANO_PORTFOLIO');
    expect(JSON.stringify(specs.blocks)).toContain('SPEC-checkout.md');
    const selected = await answerChatLayer0({
      ...input,
      text: 'Abra a primeira',
      previous: 'Quais Specs existem?',
    });
    expect(selected.blocks[0]?.data).toEqual({ text: '# Checkout' });
    const permissions = await answerChatLayer0({
      ...input,
      text: 'Como mudar as permissões do Claude?',
    });
    expect(JSON.stringify(permissions.blocks)).toContain('Cada comando pede confirmação');
    const models = await answerChatLayer0({ ...input, text: 'Quais modelos posso usar?' });
    expect(JSON.stringify(models.blocks)).toContain('Sem leitura da CLI');
    const tasks = await answerChatLayer0({ ...input, text: 'Quais tarefas ainda faltam?' });
    expect(JSON.stringify(tasks.blocks)).toContain('Validar a navegação');
  });

  it('answers quota intent respecting the strict 3-state invariant (never 0% for unavailable or not_applicable)', async () => {
    const { repos, project } = setupWorkspace();

    repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 42,
      resetsAt: '2026-12-06T23:00:00.000Z',
      readAt: '2026-12-06T20:00:00.000Z',
      source: 'codex.app_server',
    });
    repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'claude',
      window: '7d',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      reason: 'rate_limited',
      readAt: '2026-12-06T20:05:00.000Z',
      source: 'claude.usage',
    });
    repos.quota.insertSnapshot({
      providerId: 'antigravity',
      plan: 'antigravity:free',
      bucket: 'gemini',
      window: '5h',
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: null,
      reason: 'plan_window_not_applicable',
      readAt: '2026-12-06T20:06:00.000Z',
      source: 'agy.usage',
    });

    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'quanto tenho disponível?',
      repos,
      locale: 'pt-BR',
      now: '2026-12-06T20:10:00.000Z',
    });

    expect(answer.intent).toBe('quota');
    expect(answer.asOf).toBe('2026-12-06T20:10:00.000Z');
    assertValidMetadata(answer);
    expect(answer.sources).toContain('quota.list');

    const tableBlock = answer.blocks.find((b) => b.kind === 'table');
    expect(tableBlock).toBeDefined();
    const table = tableBlock?.data as { headers: string[]; rows: string[][] };
    expect(table.rows).toHaveLength(3);

    const claudeRow = table.rows.find((r) => r.join(' ').toLowerCase().includes('claude'));
    expect(claudeRow).toBeDefined();
    expect(claudeRow?.join(' ')).toMatch(/indisponível/i);
    expect(claudeRow?.join(' ')).toContain('rate_limited');
    expect(claudeRow?.join(' ')).not.toContain('0%');

    const agyRow = table.rows.find((r) => r.join(' ').toLowerCase().includes('antigravity'));
    expect(agyRow).toBeDefined();
    expect(agyRow?.join(' ')).toMatch(/não aplicável/i);
    expect(agyRow?.join(' ')).not.toContain('0%');

    const codexRow = table.rows.find((r) => r.join(' ').toLowerCase().includes('codex'));
    expect(codexRow?.join(' ')).toContain('42%');
  });

  it('renders lastValid details for an unavailable quota window without ever showing 0%', async () => {
    const { repos, project } = setupWorkspace();

    repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'claude',
      window: '5h',
      state: 'observed',
      usedPct: 68,
      readAt: '2026-12-06T19:30:00.000Z',
      source: 'claude.usage',
    });
    repos.quota.insertSnapshot({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'claude',
      window: '5h',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      reason: 'timeout',
      readAt: '2026-12-06T20:05:00.000Z',
      source: 'claude.usage',
    });

    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'quanto tenho disponível?',
      repos,
      locale: 'pt-BR',
      now: '2026-12-06T20:10:00.000Z',
    });

    expect(answer.intent).toBe('quota');
    assertValidMetadata(answer);
    const tableBlock = answer.blocks.find((b) => b.kind === 'table');
    const table = tableBlock?.data as { headers: string[]; rows: string[][] };
    expect(table.rows).toHaveLength(1);
    const rowText = table.rows[0]?.join(' ') ?? '';
    expect(rowText).toMatch(/indisponível/i);
    expect(rowText).toContain('timeout');
    expect(rowText).toContain('68%');
    expect(rowText).toContain('2026-12-06T19:30:00.000Z');
    expect(rowText).not.toContain('0%');
  });

  it('answers changes intent using live git status from a real temp repo', async () => {
    const { repoDir, repos, project } = setupWorkspace();
    writeFileSync(join(repoDir, 'README.md'), '# Sample Repo\nUpdated line\n', 'utf8');
    writeFileSync(join(repoDir, 'new-file.ts'), 'export const x = 1;\n', 'utf8');

    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que mudou?',
      repos,
      locale: 'pt-BR',
    });

    expect(answer.intent).toBe('changes');
    assertValidMetadata(answer);
    expect(answer.sources).toEqual(expect.arrayContaining(['git.status', 'git.head']));

    const serialized = JSON.stringify(answer.blocks);
    expect(serialized).toContain('README.md');
    expect(serialized).toContain('new-file.ts');
    expect(serialized).toContain('untracked');
  });

  it('answers validated intent with clean pass when HEAD and treeStateHash match, and warns explicitly when HEAD differs', async () => {
    const { repoDir, repos, project } = setupWorkspace();
    const head1 = (await getHeadSha(repoDir)) as string;
    const hash1 = await treeStateHash(repoDir);

    const verifyResult: VerifyResult = {
      headSha: head1,
      treeStateHash: hash1,
      treeStateHashAfter: hash1,
      status: 'passed',
      steps: [
        {
          id: 'typecheck',
          status: 'passed',
          exitCode: 0,
          ms: 120,
          tail: 'ok',
          rawRef: 'raw/typecheck.log',
        },
      ],
      untracked: [],
      skipped: [{ step: 'test', name: 'skips legacy fixture' }],
      junitTotals: { tests: 12, failures: 0, errors: 0, skipped: 1 },
      startedAt: '2026-12-06T19:00:00.000Z',
      endedAt: '2026-12-06T19:00:05.000Z',
    };

    repos.verification.insert({
      projectId: project.id,
      worktreePath: repoDir,
      result: verifyResult,
    });

    const freshAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que foi validado?',
      repos,
      locale: 'pt-BR',
    });

    expect(freshAnswer.intent).toBe('validated');
    assertValidMetadata(freshAnswer);
    expect(freshAnswer.sources).toEqual(
      expect.arrayContaining(['verification_runs', 'git.head', 'git.treeStateHash']),
    );
    const freshText = JSON.stringify(freshAnswer.blocks);
    expect(freshText).toContain('typecheck');
    expect(freshText).not.toMatch(/difere/i);

    // Now advance HEAD with a new commit so HEAD differs from the last verification run
    writeFileSync(join(repoDir, 'README.md'), '# Changed after verify\n', 'utf8');
    runGitSync(repoDir, ['add', 'README.md']);
    runGitSync(repoDir, ['commit', '-m', 'chore: change after verify']);
    const head2 = (await getHeadSha(repoDir)) as string;
    expect(head2).not.toBe(head1);

    const staleAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que foi validado?',
      repos,
      locale: 'pt-BR',
    });

    expect(staleAnswer.intent).toBe('validated');
    assertValidMetadata(staleAnswer);
    const warningBlock = staleAnswer.blocks.find(
      (b) =>
        b.kind === 'text' &&
        typeof b.data === 'object' &&
        b.data !== null &&
        (b.data as { tone?: string }).tone === 'warning',
    );
    expect(warningBlock).toBeDefined();
    const warningData = warningBlock?.data as { text?: string } | undefined;
    expect(warningData?.text).toMatch(/HEAD/i);
    expect(warningData?.text).toContain(head1.slice(0, 7));
    expect(warningData?.text).toContain(head2.slice(0, 7));

    // Also test treeStateHash mismatch when HEAD matches but working tree is dirty
    const hash2 = await treeStateHash(repoDir);
    repos.verification.insert({
      projectId: project.id,
      worktreePath: repoDir,
      result: {
        ...verifyResult,
        headSha: head2,
        treeStateHash: hash2,
        treeStateHashAfter: hash2,
        endedAt: '2026-12-06T19:05:00.000Z',
      },
    });
    writeFileSync(join(repoDir, 'README.md'), '# Uncommitted dirty edit\n', 'utf8');

    const dirtyStaleAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que foi validado?',
      repos,
      locale: 'pt-BR',
    });
    const dirtyWarning = dirtyStaleAnswer.blocks.find(
      (b) =>
        b.kind === 'text' &&
        typeof b.data === 'object' &&
        b.data !== null &&
        (b.data as { tone?: string }).tone === 'warning',
    );
    expect(dirtyWarning).toBeDefined();
    const dirtyWarningData = dirtyWarning?.data as { text?: string } | undefined;
    expect(dirtyWarningData?.text).toMatch(/stale|difere/i);

    // Also test an in-flight stale run where treeStateHash !== treeStateHashAfter
    // and currentTreeStateHash === treeStateHashAfter: must explain mid-run mutation
    // and MUST NOT emit a self-contradictory "hash X differs from hash X" message.
    const currentHashNow = await treeStateHash(repoDir);
    const earlierHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    repos.verification.insert({
      projectId: project.id,
      worktreePath: repoDir,
      result: {
        ...verifyResult,
        headSha: head2,
        treeStateHash: earlierHash,
        treeStateHashAfter: currentHashNow,
        status: 'stale',
        endedAt: '2026-12-06T19:10:00.000Z',
      },
    });

    const inFlightStaleAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que foi validado?',
      repos,
      locale: 'pt-BR',
    });
    const inFlightWarning = inFlightStaleAnswer.blocks.find(
      (b) =>
        b.kind === 'text' &&
        typeof b.data === 'object' &&
        b.data !== null &&
        (b.data as { tone?: string }).tone === 'warning',
    );
    expect(inFlightWarning).toBeDefined();
    const inFlightText = (inFlightWarning?.data as { text?: string } | undefined)?.text ?? '';
    expect(inFlightText).toMatch(/durante a execução|stale/i);
    expect(inFlightText).not.toContain(
      `(${currentHashNow.slice(0, 7)}) difere do estado verificado (${currentHashNow.slice(0, 7)})`,
    );
  });

  it('answers pending intent with pending and done_unverified items from SPEC.md', async () => {
    const { repoDir, repos, project } = setupWorkspace();
    const head1 = (await getHeadSha(repoDir)) as string;
    const hash1 = await treeStateHash(repoDir);

    // Create task linked to AC-3 with a passed verification run so AC-3 is done_verified
    // while AC-2 stays done_unverified (no eligible run) and AC-1 stays pending.
    const task = repos.tasks.create({
      projectId: project.id,
      title: 'Verify AC-3',
      specRef: 'AC-3',
      baseSha: head1,
    });
    repos.verification.insert({
      projectId: project.id,
      taskId: task.id,
      worktreePath: repoDir,
      result: {
        headSha: head1,
        treeStateHash: hash1,
        treeStateHashAfter: hash1,
        status: 'passed',
        steps: [],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-06T19:00:00.000Z',
        endedAt: '2026-12-06T19:00:01.000Z',
      },
    });

    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'o que falta na Spec?',
      repos,
      locale: 'pt-BR',
    });

    expect(answer.intent).toBe('pending');
    assertValidMetadata(answer);
    expect(answer.sources).toContain('spec.status');

    const serialized = JSON.stringify(answer.blocks);
    expect(serialized).toContain('AC-1');
    expect(serialized).toContain('AC-2');
    expect(serialized).toMatch(/sem evidência/i);
    expect(serialized).toContain('SPEC.md:');
  });

  it('answers last_task and errors intents with valid metadata and concrete records', async () => {
    const { repoDir, repos, project } = setupWorkspace();
    const head1 = (await getHeadSha(repoDir)) as string;
    const hash1 = await treeStateHash(repoDir);

    repos.tasks.create({
      projectId: project.id,
      title: 'Implementar Chat Camada 0',
      class: 'N1',
      specRef: 'AC-1',
      baseSha: head1,
      baselineChanges: [
        { path: 'README.md', kind: 'modified', added: 1, removed: 0, lastAgent: null },
      ],
    });

    repos.verification.insert({
      projectId: project.id,
      worktreePath: repoDir,
      result: {
        headSha: head1,
        treeStateHash: hash1,
        treeStateHashAfter: hash1,
        status: 'failed',
        steps: [
          {
            id: 'unit-tests',
            status: 'failed',
            exitCode: 1,
            ms: 450,
            tail: 'AssertionError: expected true to be false',
            rawRef: 'raw/unit-tests.log',
          },
        ],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-06T19:10:00.000Z',
        endedAt: '2026-12-06T19:10:02.000Z',
      },
    });

    repos.scripts.recordRun({
      scriptId: 'lint-check',
      scriptVersion: '1.0.0',
      projectId: project.id,
      args: {},
      status: 'quarantined',
      quarantined: true,
      wallMs: 250,
      rawRef: 'raw/script-lint.log',
    });

    const taskAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'última tarefa',
      repos,
      locale: 'pt-BR',
    });
    expect(taskAnswer.intent).toBe('last_task');
    assertValidMetadata(taskAnswer);
    expect(taskAnswer.sources).toContain('tasks.list');
    expect(JSON.stringify(taskAnswer.blocks)).toContain('Implementar Chat Camada 0');

    const errorAnswer = await answerChatLayer0({
      projectId: project.id,
      text: 'erros',
      repos,
      locale: 'pt-BR',
    });
    expect(errorAnswer.intent).toBe('errors');
    assertValidMetadata(errorAnswer);
    expect(errorAnswer.sources).toContain('verification_runs');
    const errorSerialized = JSON.stringify(errorAnswer.blocks);
    expect(errorSerialized).toContain('unit-tests');
    expect(errorSerialized).toContain('raw/unit-tests.log');
    expect(errorSerialized).toContain('lint-check');
  });

  it('returns quick-chip suggestions for unknown intent without invoking any LLM', async () => {
    const { repos, project } = setupWorkspace();

    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'crie um poema sobre arquiteturas distribuídas',
      repos,
      locale: 'pt-BR',
    });

    expect(answer.intent).toBe('unknown');
    assertValidMetadata(answer);
    expect(answer.sources).toEqual(['chat.l0.intents']);

    const listBlock = answer.blocks.find((b) => b.kind === 'list');
    expect(listBlock).toBeDefined();
    const listData = listBlock?.data as {
      items: Array<{ label: string; prompt?: string }>;
    };
    expect(listData.items.length).toBeGreaterThanOrEqual(4);
    const prompts = listData.items.map((item) => item.prompt ?? item.label);
    expect(prompts).toContain('Quanto tenho disponível?');
    expect(prompts).toContain('O que mudou?');
    expect(prompts).toContain('O que foi validado?');
    expect(prompts).toContain('O que falta na Spec?');
  });

  it('answers in the requested language and defaults to en when locale is absent', async () => {
    const { repos, project } = setupWorkspace();
    const ask = (text: string, locale?: 'pt-BR' | 'en' | 'es') =>
      answerChatLayer0({ projectId: project.id, text, repos, ...(locale ? { locale } : {}) });

    const defaultAnswer = await ask('what changed');
    expect(defaultAnswer.intent).toBe('changes');
    expect(defaultAnswer.title).toBe('Repository changes');

    const ptAnswer = await ask('what changed', 'pt-BR');
    expect(ptAnswer.title).toBe('Mudanças no repositório');

    const esAnswer = await ask('¿qué cambió?', 'es');
    expect(esAnswer.intent).toBe('changes');
    expect(esAnswer.title).toBe('Cambios en el repositorio');
    const link = esAnswer.blocks.find((b) => b.kind === 'link')?.data as { label: string };
    expect(link.label).toBe('Abrir Explorador (Cambios)');
  });

  it('classifies by any language but localizes the answer by locale (es question, en answer)', async () => {
    const { repos, project } = setupWorkspace();
    const answer = await answerChatLayer0({
      projectId: project.id,
      text: 'último error',
      repos,
      locale: 'en',
    });
    expect(answer.intent).toBe('errors');
    expect(answer.title).toBe('Recent errors and failures');
  });

  it('localizes unknown-answer suggestion chips per locale (no hard-coded pt-BR)', async () => {
    const { repos, project } = setupWorkspace();
    const expected = {
      en: 'How much quota is available?',
      es: '¿Cuánto tengo disponible?',
      'pt-BR': 'Quanto tenho disponível?',
    } as const;
    for (const locale of ['en', 'es', 'pt-BR'] as const) {
      const answer = await answerChatLayer0({
        projectId: project.id,
        text: 'zzz qqq',
        repos,
        locale,
      });
      const list = answer.blocks.find((b) => b.kind === 'list')?.data as {
        items: Array<{ label: string; prompt?: string }>;
      };
      expect(list.items.map((i) => i.prompt)).toContain(expected[locale]);
      expect(list.items.map((i) => i.label)).toContain(expected[locale]);
    }
  });

  it('chat.ask over RPC accepts locale and answers in that language', async () => {
    const dataDir = createTempDir('hs-chat-rpc-loc-');
    const repoDir = createTempDir('hs-chat-rpc-loc-repo-');
    tempDirs.push(dataDir, repoDir);
    initGitRepo(repoDir);
    const paths = resolveHarnessPaths({
      env: {
        APPDATA: dataDir,
        LOCALAPPDATA: dataDir,
        XDG_CONFIG_HOME: dataDir,
        XDG_DATA_HOME: dataDir,
      },
    });
    const pipePath = createUniquePipePath();
    const handle = openDatabase(paths.dbPath);
    handlesToClose.push(handle);
    const { repos } = initializeCoreDatabase(handle);
    const server = await startServer({ pipePath, tokenPath: paths.tokenPath, db: handle, repos });
    servers.push(server);
    const added = await server.projects.add(repoDir);
    const client = await connectRawClient(pipePath);
    try {
      client.sendJson({
        jsonrpc: '2.0',
        id: 1,
        method: 'core.hello',
        params: { token: server.token, client: 'test', protocolVersion: 1 },
      });
      await client.nextMessage();
      client.sendJson({
        jsonrpc: '2.0',
        id: 2,
        method: 'chat.ask',
        params: { projectId: added.id, text: 'qué falló', locale: 'es' },
      });
      const es = (await client.nextMessage()).result as ChatAnswer;
      expect(es.intent).toBe('errors');
      expect(es.title).toBe('Errores y fallos recientes');
      client.sendJson({
        jsonrpc: '2.0',
        id: 3,
        method: 'chat.ask',
        params: { projectId: added.id, text: 'qué falló', locale: 'xx' },
      });
      expect((await client.nextMessage()).error).toBeDefined();
    } finally {
      await client.close();
    }
  });

  it('exposes chat.ask over live JSON-RPC named pipe and rejects unknown projectId with PROJECT_NOT_FOUND', async () => {
    const dataDir = createTempDir('hs-chat-rpc-');
    const repoDir = createTempDir('hs-chat-rpc-repo-');
    tempDirs.push(dataDir, repoDir);
    initGitRepo(repoDir);

    const paths = resolveHarnessPaths({
      env: {
        APPDATA: dataDir,
        LOCALAPPDATA: dataDir,
        XDG_CONFIG_HOME: dataDir,
        XDG_DATA_HOME: dataDir,
      },
    });
    const pipePath = createUniquePipePath();
    const handle = openDatabase(paths.dbPath);
    handlesToClose.push(handle);
    const { repos } = initializeCoreDatabase(handle);

    const server = await startServer({
      pipePath,
      tokenPath: paths.tokenPath,
      db: handle,
      repos,
    });
    servers.push(server);
    const added = await server.projects.add(repoDir);

    const client = await connectRawClient(pipePath);
    try {
      client.sendJson({
        jsonrpc: '2.0',
        id: 1,
        method: 'core.hello',
        params: { token: server.token, client: 'test', protocolVersion: 1 },
      });
      const helloRes = await client.nextMessage();
      expect(helloRes.result).toBeDefined();

      client.sendJson({
        jsonrpc: '2.0',
        id: 2,
        method: 'chat.ask',
        params: { projectId: added.id, text: 'o que mudou?' },
      });
      const askRes = await client.nextMessage();
      const result = askRes.result as ChatAnswer;
      expect(result.intent).toBe('changes');
      assertValidMetadata(result);

      client.sendJson({
        jsonrpc: '2.0',
        id: 3,
        method: 'chat.ask',
        params: { projectId: 'non-existent-project', text: 'o que mudou?' },
      });
      const errRes = await client.nextMessage();
      expect(errRes.error).toBeDefined();
      const errObj = errRes.error as { data?: { code?: string } };
      expect(errObj.data?.code).toBe('PROJECT_NOT_FOUND');
    } finally {
      await client.close();
    }
  });
});

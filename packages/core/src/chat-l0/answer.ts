import type {
  ChatAnswer,
  ChatAnswerBlock,
  FileChange,
  QuotaWindow,
  SpecItemStatus,
} from '@hs/protocol';
import type { Repositories } from '../db/repos/index.js';
import type { ScriptRunRecord } from '../db/repos/scripts.js';
import type { VerificationRunRecord } from '../db/repos/verification.js';
import { getHeadSha } from '../git/git.js';
import { getGitStatus } from '../git/status.js';
import { treeStateHash } from '../git/tree-hash.js';
import { getProjectSpecStatus } from '../spec/status.js';
import { classifyChatIntent, DEFAULT_QUICK_CHIPS } from './intents.js';

export type ChatBlockTone = 'info' | 'warning' | 'success' | 'error';

export interface ChatTextBlockData {
  text: string;
  tone?: ChatBlockTone;
}

export interface ChatTableBlockData {
  headers: string[];
  rows: string[][];
}

export interface ChatListItemData {
  label: string;
  detail?: string;
  prompt?: string;
  badge?: string;
  tone?: ChatBlockTone;
}

export interface ChatListBlockData {
  title?: string;
  items: ChatListItemData[];
}

export interface ChatLinkBlockData {
  label: string;
  view: 'overview' | 'dispatcher' | 'explorer' | 'tasks' | 'routing' | 'promptlab' | 'sessions';
}

export class ChatLayer0Error extends Error {
  readonly code: 'PROJECT_NOT_FOUND';

  constructor(code: 'PROJECT_NOT_FOUND', message: string) {
    super(message);
    this.name = 'ChatLayer0Error';
    this.code = code;
  }
}

export interface AnswerChatLayer0Input {
  projectId: string;
  text: string;
  repos: Repositories;
  now?: Date | number | string;
  env?: NodeJS.ProcessEnv;
}

const MAX_TABLE_ROWS = 50;

function resolveAsOf(now?: Date | number | string): string {
  if (now === undefined) {
    return new Date().toISOString();
  }
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString();
  }
  return date.toISOString();
}

function shortSha(sha: string | null): string {
  if (!sha || sha === 'UNBORN') {
    return 'UNBORN';
  }
  return sha.slice(0, 7);
}

function formatPct(value: number): string {
  const clamped = Math.min(100, Math.max(0, value));
  const rounded = Math.round(clamped * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function resolveUsedPct(usedPct: number | null, remainingFraction: number | null): number | null {
  if (typeof usedPct === 'number' && Number.isFinite(usedPct)) {
    return usedPct;
  }
  if (typeof remainingFraction === 'number' && Number.isFinite(remainingFraction)) {
    return (1 - Math.min(1, Math.max(0, remainingFraction))) * 100;
  }
  return null;
}

function textBlock(text: string, tone: ChatBlockTone = 'info'): ChatAnswerBlock {
  const data: ChatTextBlockData = { text, tone };
  return { kind: 'text', data };
}

function tableBlock(headers: string[], rows: string[][]): ChatAnswerBlock {
  const data: ChatTableBlockData = { headers, rows };
  return { kind: 'table', data };
}

function listBlock(items: ChatListItemData[], title?: string): ChatAnswerBlock {
  const data: ChatListBlockData = title ? { title, items } : { items };
  return { kind: 'list', data };
}

function linkBlock(label: string, view: ChatLinkBlockData['view']): ChatAnswerBlock {
  const data: ChatLinkBlockData = { label, view };
  return { kind: 'link', data };
}

function formatQuotaRow(win: QuotaWindow): string[] {
  const bucketWindow = `${win.bucket} / ${win.window}`;
  const reset = win.resetsAt ?? '—';

  if (win.state === 'observed') {
    const used = resolveUsedPct(win.usedPct, win.remainingFraction);
    const usageText = used !== null ? `${formatPct(used)} usado` : 'Observado';
    return [win.providerId, bucketWindow, 'Observado', usageText, reset];
  }

  if (win.state === 'unavailable') {
    // STRICT 3-STATE INVARIANT: never render 0% for unavailable windows.
    const parts = ['Indisponível'];
    if (win.reason) {
      parts.push(`motivo: ${win.reason}`);
    }
    if (win.lastValid) {
      const lastUsed = resolveUsedPct(win.lastValid.usedPct, win.lastValid.remainingFraction);
      if (lastUsed !== null) {
        const atSuffix = win.lastValid.readAt ? ` em ${win.lastValid.readAt}` : '';
        parts.push(`última válida: ${formatPct(lastUsed)}${atSuffix}`);
      }
    }
    return [win.providerId, bucketWindow, 'Indisponível', parts.join(' · '), reset];
  }

  // STRICT 3-STATE INVARIANT: never render 0% for not_applicable windows.
  const naDetail = win.reason ? `Não aplicável (${win.reason})` : 'Não aplicável ao plano';
  return [win.providerId, bucketWindow, 'Não aplicável', naDetail, '—'];
}

function buildQuotaAnswer(repos: Repositories, asOf: string): ChatAnswer {
  const windows = repos.quota.listLatestWindows();
  const blocks: ChatAnswerBlock[] = [];

  if (windows.length === 0) {
    blocks.push(
      textBlock(
        'Nenhuma leitura de cota registrada ainda. Atualize o Radar de Cotas na Visão Geral.',
        'info',
      ),
    );
  } else {
    const observedCount = windows.filter((w) => w.state === 'observed').length;
    const unavailableCount = windows.filter((w) => w.state === 'unavailable').length;
    const naCount = windows.filter((w) => w.state === 'not_applicable').length;

    blocks.push(
      textBlock(
        `Resumo das janelas de cota (${windows.length} no total): ${observedCount} observada(s), ${unavailableCount} indisponível(is), ${naCount} não aplicável(is).`,
        unavailableCount > 0 ? 'warning' : 'info',
      ),
    );
    blocks.push(
      tableBlock(
        ['Provedor', 'Bucket / Janela', 'Estado', 'Uso / Status', 'Reset'],
        windows.map(formatQuotaRow),
      ),
    );
  }

  blocks.push(linkBlock('Abrir Radar de Cotas', 'overview'));

  return {
    intent: 'quota',
    title: 'Cotas disponíveis (Camada 0)',
    blocks,
    asOf,
    sources: ['quota.list', 'sqlite:quota_windows'],
  };
}

function formatChangeDelta(change: FileChange): string {
  if (change.added === null && change.removed === null) {
    return 'binário';
  }
  const add = change.added ?? 0;
  const rem = change.removed ?? 0;
  return `+${add} / -${rem}`;
}

async function buildChangesAnswer(
  rootPath: string,
  asOf: string,
  env?: NodeJS.ProcessEnv,
): Promise<ChatAnswer> {
  const [headSha, changes] = await Promise.all([
    getHeadSha(rootPath, { env }),
    getGitStatus(rootPath, { env }),
  ]);

  const blocks: ChatAnswerBlock[] = [];
  if (changes.length === 0) {
    blocks.push(
      textBlock(
        `HEAD ${shortSha(headSha)}: árvore de trabalho limpa — nenhuma mudança pendente.`,
        'success',
      ),
    );
  } else {
    const counts = new Map<FileChange['kind'], number>();
    for (const change of changes) {
      counts.set(change.kind, (counts.get(change.kind) ?? 0) + 1);
    }
    const breakdown = Array.from(counts.entries())
      .map(([kind, count]) => `${count} ${kind}`)
      .join(', ');

    blocks.push(
      textBlock(
        `HEAD ${shortSha(headSha)}: ${changes.length} arquivo(s) alterado(s) (${breakdown}).`,
        'info',
      ),
    );

    const visible = changes.slice(0, MAX_TABLE_ROWS);
    blocks.push(
      tableBlock(
        ['Arquivo', 'Tipo', 'Delta'],
        visible.map((c) => [
          c.origPath ? `${c.origPath} → ${c.path}` : c.path,
          c.kind,
          formatChangeDelta(c),
        ]),
      ),
    );

    if (changes.length > MAX_TABLE_ROWS) {
      blocks.push(
        textBlock(
          `Exibindo os primeiros ${MAX_TABLE_ROWS} de ${changes.length} arquivos. Use o Explorador para inspecionar todos.`,
          'info',
        ),
      );
    }
  }

  blocks.push(linkBlock('Abrir Explorador (Mudanças)', 'explorer'));

  return {
    intent: 'changes',
    title: 'Mudanças no repositório',
    blocks,
    asOf,
    sources: ['git.status', 'git.head'],
  };
}

function buildStaleVerificationWarning(
  latestRun: VerificationRunRecord,
  currentHeadSha: string | null,
  currentTreeStateHash: string,
): string | null {
  const normalizedCurrentHead = currentHeadSha ?? 'UNBORN';
  const headDiffers = latestRun.headSha.toLowerCase() !== normalizedCurrentHead.toLowerCase();
  const afterHash =
    latestRun.treeStateHashAfter.length > 0
      ? latestRun.treeStateHashAfter
      : latestRun.treeStateHash;

  if (headDiffers) {
    return `Aviso (stale): o HEAD atual (${shortSha(normalizedCurrentHead)}) difere do HEAD da última verificação (${shortSha(latestRun.headSha)}). Reexecute verify-bundle antes de confiar no resultado.`;
  }
  if (afterHash !== currentTreeStateHash) {
    return `Aviso (stale): a árvore de trabalho atual (${shortSha(currentTreeStateHash)}) difere do estado verificado (${shortSha(afterHash)}) no HEAD ${shortSha(normalizedCurrentHead)}. Reexecute verify-bundle.`;
  }
  if (latestRun.status === 'stale' || latestRun.treeStateHash !== afterHash) {
    return `Aviso (stale): a última verificação no HEAD ${shortSha(latestRun.headSha)} foi invalidada porque a árvore mudou durante a execução (${shortSha(latestRun.treeStateHash)} → ${shortSha(afterHash)}). Reexecute verify-bundle.`;
  }
  return null;
}

async function buildValidatedAnswer(
  projectId: string,
  rootPath: string,
  repos: Repositories,
  asOf: string,
  env?: NodeJS.ProcessEnv,
): Promise<ChatAnswer> {
  const latestRun = repos.verification.getLatestForProject(projectId);
  const [currentHeadSha, currentTreeStateHash] = await Promise.all([
    getHeadSha(rootPath, { env }),
    treeStateHash(rootPath, { env }),
  ]);

  const blocks: ChatAnswerBlock[] = [];

  if (!latestRun) {
    blocks.push(
      textBlock(
        `Nenhuma verificação (verify-bundle) foi registrada para este projeto ainda (HEAD atual: ${shortSha(currentHeadSha)}).`,
        'warning',
      ),
    );
  } else {
    const staleWarning = buildStaleVerificationWarning(
      latestRun,
      currentHeadSha,
      currentTreeStateHash,
    );
    if (staleWarning !== null) {
      blocks.push(textBlock(staleWarning, 'warning'));
    } else {
      blocks.push(
        textBlock(
          `Última verificação (${latestRun.status}) válida para HEAD ${shortSha(currentHeadSha)} — finalizada em ${latestRun.endedAt}.`,
          latestRun.status === 'passed' ? 'success' : 'error',
        ),
      );
    }

    if (latestRun.result.steps.length > 0) {
      blocks.push(
        tableBlock(
          ['Etapa', 'Status', 'Código', 'Duração'],
          latestRun.result.steps.map((step) => [
            step.id,
            step.status,
            step.exitCode === null ? '—' : String(step.exitCode),
            `${step.ms} ms`,
          ]),
        ),
      );
    }

    const junit = latestRun.result.junitTotals;
    const skippedCount = latestRun.result.skipped.length;
    if (junit !== undefined || skippedCount > 0) {
      const parts: string[] = [];
      if (junit !== undefined) {
        parts.push(
          `JUnit: ${junit.tests} teste(s), ${junit.failures} falha(s), ${junit.errors} erro(s), ${junit.skipped} pulado(s).`,
        );
      }
      if (skippedCount > 0) {
        const names = latestRun.result.skipped
          .slice(0, 5)
          .map((s) => `${s.step}:${s.name}`)
          .join(', ');
        parts.push(`Testes pulados registrados (${skippedCount}): ${names}.`);
      }
      blocks.push(textBlock(parts.join(' '), skippedCount > 0 ? 'warning' : 'info'));
    }
  }

  blocks.push(linkBlock('Abrir Tarefas & Verificação', 'tasks'));

  return {
    intent: 'validated',
    title: 'Estado de verificação (SHA-bound)',
    blocks,
    asOf,
    sources: ['verification_runs', 'git.head', 'git.treeStateHash'],
  };
}

function formatSpecItemBadge(status: SpecItemStatus['status']): {
  badge: string;
  tone: ChatBlockTone;
} {
  switch (status) {
    case 'pending':
      return { badge: 'pendente', tone: 'info' };
    case 'done_unverified':
      return { badge: 'marcado sem evidência', tone: 'warning' };
    case 'verified_stale':
      return { badge: 'verificação obsoleta', tone: 'warning' };
    case 'done_verified':
      return { badge: 'verificado', tone: 'success' };
  }
}

async function buildPendingAnswer(
  projectId: string,
  rootPath: string,
  repos: Repositories,
  asOf: string,
  env?: NodeJS.ProcessEnv,
): Promise<ChatAnswer> {
  const items = await getProjectSpecStatus({
    projectRoot: rootPath,
    projectId,
    verificationRepo: repos.verification,
    tasksRepo: repos.tasks,
    env,
  });

  const blocks: ChatAnswerBlock[] = [];

  if (items.length === 0) {
    blocks.push(textBlock('Nenhum item de Spec encontrado para este projeto.', 'info'));
  } else {
    const pending = items.filter((i) => i.status === 'pending');
    const unverified = items.filter((i) => i.status === 'done_unverified');
    const stale = items.filter((i) => i.status === 'verified_stale');
    const verified = items.filter((i) => i.status === 'done_verified');

    const actionable = [...pending, ...unverified, ...stale];

    blocks.push(
      textBlock(
        `Spec (${items.length} itens): ${pending.length} pendente(s), ${unverified.length} marcado(s) sem evidência, ${stale.length} com verificação obsoleta, ${verified.length} verificado(s).`,
        actionable.length === 0
          ? 'success'
          : unverified.length + stale.length > 0
            ? 'warning'
            : 'info',
      ),
    );

    if (actionable.length > 0) {
      blocks.push(
        listBlock(
          actionable.map((item) => {
            const { badge, tone } = formatSpecItemBadge(item.status);
            const evidenceNote = item.evidence
              ? ` · última evidência ${shortSha(item.evidence.headSha)} em ${item.evidence.at}`
              : '';
            return {
              label: `[${item.id}] ${item.text}`,
              detail: `${item.file}:${item.line}${evidenceNote}`,
              badge,
              tone,
            };
          }),
          'Itens pendentes ou sem evidência atual',
        ),
      );
    }

    if (verified.length > 0) {
      const sampleEvidence = verified[0]?.evidence;
      const evText = sampleEvidence
        ? ` (evidência mais recente: HEAD ${shortSha(sampleEvidence.headSha)} em ${sampleEvidence.at})`
        : '';
      blocks.push(
        textBlock(
          `${verified.length} item(ns) já verificado(s) com evidência atual${evText}.`,
          'success',
        ),
      );
    }
  }

  blocks.push(linkBlock('Abrir Checklist da Spec', 'tasks'));

  return {
    intent: 'pending',
    title: 'Pendências na Spec',
    blocks,
    asOf,
    sources: ['spec.status'],
  };
}

function buildLastTaskAnswer(projectId: string, repos: Repositories, asOf: string): ChatAnswer {
  const tasks = repos.tasks.listByProject(projectId);
  const blocks: ChatAnswerBlock[] = [];

  if (tasks.length === 0) {
    blocks.push(textBlock('Nenhuma tarefa SDD registrada neste projeto ainda.', 'info'));
  } else {
    const latest = tasks[0];
    if (latest) {
      blocks.push(
        textBlock(
          `Última tarefa (${tasks.length} registrada(s) no projeto): "${latest.title}" — status ${latest.status}.`,
          'info',
        ),
      );
      blocks.push(
        tableBlock(
          ['Campo', 'Valor'],
          [
            ['Título', latest.title],
            ['Classe', latest.class ?? 'Não definida'],
            ['Status', latest.status],
            ['Referência na Spec', latest.specRef ?? 'Nenhuma'],
            ['Base SHA', shortSha(latest.baseSha)],
            ['Alterações no baseline', String(latest.baselineChanges.length)],
            ['Atualizada em', latest.updatedAt],
          ],
        ),
      );
    }
  }

  blocks.push(linkBlock('Abrir Tarefas SDD', 'tasks'));

  return {
    intent: 'last_task',
    title: 'Última tarefa registrada',
    blocks,
    asOf,
    sources: ['tasks.list'],
  };
}

function summarizeTail(tail: string): string {
  const firstLine = tail
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) {
    return '';
  }
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}

function collectProjectScriptErrors(projectId: string, repos: Repositories): ScriptRunRecord[] {
  const projectRuns = repos.scripts
    .listByProject(projectId, 20)
    .filter((run) => run.status !== 'ok' || run.quarantined);
  const quarantined = repos.scripts
    .listQuarantined()
    .filter((run) => run.projectId === null || run.projectId === projectId);

  const byId = new Map<string, ScriptRunRecord>();
  for (const run of [...projectRuns, ...quarantined]) {
    if (!byId.has(run.id)) {
      byId.set(run.id, run);
    }
  }
  return Array.from(byId.values());
}

function buildErrorsAnswer(projectId: string, repos: Repositories, asOf: string): ChatAnswer {
  const runs = repos.verification.listByProject(projectId);
  const failedRuns = runs.filter(
    (run) =>
      run.status === 'failed' ||
      run.status === 'error' ||
      run.result.steps.some((step) => step.status === 'failed' || step.status === 'timeout'),
  );
  const failedScripts = collectProjectScriptErrors(projectId, repos);

  const errorItems: ChatListItemData[] = [];

  for (const run of failedRuns.slice(0, 10)) {
    const badSteps = run.result.steps.filter(
      (step) => step.status === 'failed' || step.status === 'timeout',
    );
    if (badSteps.length > 0) {
      for (const step of badSteps) {
        const snippet = summarizeTail(step.tail);
        const detailParts = [
          step.exitCode !== null ? `exit ${step.exitCode}` : null,
          snippet || null,
          step.rawRef ? `rawRef: ${step.rawRef}` : null,
        ].filter((part): part is string => part !== null && part.length > 0);

        errorItems.push({
          label: `Verificação ${shortSha(run.headSha)} · etapa "${step.id}"`,
          detail: detailParts.join(' · '),
          badge: step.status,
          tone: 'error',
        });
      }
    } else {
      errorItems.push({
        label: `Verificação ${shortSha(run.headSha)}`,
        detail: `Status ${run.status} · finalizada em ${run.endedAt}`,
        badge: run.status,
        tone: 'error',
      });
    }
  }

  for (const scriptRun of failedScripts.slice(0, 10)) {
    const statusLabel = scriptRun.quarantined ? 'quarantined' : scriptRun.status;
    const detailParts = [
      `${scriptRun.wallMs} ms`,
      scriptRun.startedAt,
      scriptRun.rawRef ? `rawRef: ${scriptRun.rawRef}` : null,
    ].filter((part): part is string => part !== null && part.length > 0);

    errorItems.push({
      label: `Script "${scriptRun.scriptId}@${scriptRun.scriptVersion}"`,
      detail: detailParts.join(' · '),
      badge: statusLabel,
      tone: 'error',
    });
  }

  const blocks: ChatAnswerBlock[] = [];
  if (errorItems.length === 0) {
    blocks.push(
      textBlock(
        'Nenhum erro ou falha recente encontrado nas verificações ou scripts deste projeto.',
        'success',
      ),
    );
  } else {
    blocks.push(
      textBlock(
        `Encontrada(s) ${errorItems.length} ocorrência(s) de erro/falha (${failedRuns.length} verificação(ões), ${failedScripts.length} script(s)).`,
        'error',
      ),
    );
    blocks.push(listBlock(errorItems, 'Falhas e quarentenas recentes'));
  }

  blocks.push(linkBlock('Abrir Tarefas & Verificação', 'tasks'));

  return {
    intent: 'errors',
    title: 'Erros e falhas recentes',
    blocks,
    asOf,
    sources: ['verification_runs', 'script_runs'],
  };
}

function buildUnknownAnswer(asOf: string): ChatAnswer {
  const suggestionItems: ChatListItemData[] = DEFAULT_QUICK_CHIPS.map((chip) => ({
    label: chip.prompt['pt-BR'],
    prompt: chip.prompt['pt-BR'],
    badge: chip.intent,
    tone: 'info',
  }));

  return {
    intent: 'unknown',
    title: 'Consulta fora da Camada 0 (0 tokens)',
    blocks: [
      textBlock(
        'A Camada 0 do Chat Central é 100% determinística (0 tokens, sem chamada de LLM). Selecione uma das perguntas suportadas abaixo:',
        'info',
      ),
      listBlock(suggestionItems, 'Sugestões rápidas (0 tokens)'),
    ],
    asOf,
    sources: ['chat.l0.intents'],
  };
}

/**
 * Answers workspace questions purely deterministically (0 tokens, 0 LLM calls, read-only)
 * from SQLite, Git, and Spec state.
 */
export async function answerChatLayer0(input: AnswerChatLayer0Input): Promise<ChatAnswer> {
  const project = input.repos.projects.getById(input.projectId);
  if (!project) {
    throw new ChatLayer0Error('PROJECT_NOT_FOUND', `Project not found: ${input.projectId}`);
  }

  const asOf = resolveAsOf(input.now);
  const intent = classifyChatIntent(input.text);

  switch (intent) {
    case 'quota':
      return buildQuotaAnswer(input.repos, asOf);
    case 'changes':
      return buildChangesAnswer(project.rootPath, asOf, input.env);
    case 'validated':
      return buildValidatedAnswer(project.id, project.rootPath, input.repos, asOf, input.env);
    case 'pending':
      return buildPendingAnswer(project.id, project.rootPath, input.repos, asOf, input.env);
    case 'last_task':
      return buildLastTaskAnswer(project.id, input.repos, asOf);
    case 'errors':
      return buildErrorsAnswer(project.id, input.repos, asOf);
    case 'unknown':
      return buildUnknownAnswer(asOf);
  }
}

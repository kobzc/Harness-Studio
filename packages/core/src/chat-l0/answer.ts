import type {
  AppLocale,
  ChatAnswer,
  ChatAnswerBlock,
  FileChange,
  QuotaWindow,
  SpecItemStatus,
  StorageAudit,
} from '@hs/protocol';
import { projectFileTools } from '../bridge/project-files.js';
import type { Repositories } from '../db/repos/index.js';
import type { ScriptRunRecord } from '../db/repos/scripts.js';
import type { VerificationRunRecord } from '../db/repos/verification.js';
import { getHeadSha } from '../git/git.js';
import { getGitStatus } from '../git/status.js';
import { treeStateHash } from '../git/tree-hash.js';
import { buildCache } from '../insights/metrics.js';
import { getProjectSpecStatus } from '../spec/status.js';
import { classifyChatIntent, DEFAULT_QUICK_CHIPS } from './intents.js';
import { type ChatTranslator, createChatTranslator, resolveChatLocale } from './messages.js';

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
  /** Answer language (ADR-0022). Intent recognition is language-agnostic; absent means `en`. */
  locale?: AppLocale;
  allowFileContext?: boolean;
  auditStorage?: () => Promise<StorageAudit>;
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

function formatQuotaRow(win: QuotaWindow, m: ChatTranslator): string[] {
  const bucketWindow = `${win.bucket} / ${win.window}`;
  const reset = win.resetsAt ?? '—';

  if (win.state === 'observed') {
    const used = resolveUsedPct(win.usedPct, win.remainingFraction);
    const usageText =
      used !== null ? m('quota.usedPct', { pct: formatPct(used) }) : m('quota.state.observed');
    return [win.providerId, bucketWindow, m('quota.state.observed'), usageText, reset];
  }

  if (win.state === 'unavailable') {
    // STRICT 3-STATE INVARIANT: never render 0% for unavailable windows.
    const parts = [m('quota.state.unavailable')];
    if (win.reason) {
      parts.push(m('quota.reason', { reason: win.reason }));
    }
    if (win.lastValid) {
      const lastUsed = resolveUsedPct(win.lastValid.usedPct, win.lastValid.remainingFraction);
      if (lastUsed !== null) {
        const pct = formatPct(lastUsed);
        parts.push(
          win.lastValid.readAt
            ? m('quota.lastValidAt', { pct, at: win.lastValid.readAt })
            : m('quota.lastValid', { pct }),
        );
      }
    }
    return [win.providerId, bucketWindow, m('quota.state.unavailable'), parts.join(' · '), reset];
  }

  // STRICT 3-STATE INVARIANT: never render 0% for not_applicable windows.
  const naDetail = win.reason ? m('quota.naReason', { reason: win.reason }) : m('quota.naPlan');
  return [win.providerId, bucketWindow, m('quota.state.notApplicable'), naDetail, '—'];
}

function buildQuotaAnswer(repos: Repositories, asOf: string, m: ChatTranslator): ChatAnswer {
  const windows = repos.quota.listLatestWindows();
  const blocks: ChatAnswerBlock[] = [];

  if (windows.length === 0) {
    blocks.push(textBlock(m('quota.empty'), 'info'));
  } else {
    const observedCount = windows.filter((w) => w.state === 'observed').length;
    const unavailableCount = windows.filter((w) => w.state === 'unavailable').length;
    const naCount = windows.filter((w) => w.state === 'not_applicable').length;

    blocks.push(
      textBlock(
        m('quota.summary', {
          total: windows.length,
          observed: observedCount,
          unavailable: unavailableCount,
          notApplicable: naCount,
        }),
        unavailableCount > 0 ? 'warning' : 'info',
      ),
    );
    blocks.push(
      tableBlock(
        [
          m('quota.col.provider'),
          m('quota.col.bucketWindow'),
          m('quota.col.state'),
          m('quota.col.usage'),
          m('quota.col.reset'),
        ],
        windows.map((win) => formatQuotaRow(win, m)),
      ),
    );
  }

  blocks.push(linkBlock(m('quota.link'), 'overview'));

  return {
    intent: 'quota',
    title: m('quota.title'),
    blocks,
    asOf,
    sources: ['quota.list', 'sqlite:quota_windows'],
  };
}

function formatChangeDelta(change: FileChange, m: ChatTranslator): string {
  if (change.added === null && change.removed === null) {
    return m('changes.binary');
  }
  const add = change.added ?? 0;
  const rem = change.removed ?? 0;
  return `+${add} / -${rem}`;
}

async function buildChangesAnswer(
  rootPath: string,
  asOf: string,
  m: ChatTranslator,
  env?: NodeJS.ProcessEnv,
): Promise<ChatAnswer> {
  const [headSha, changes] = await Promise.all([
    getHeadSha(rootPath, { env }),
    getGitStatus(rootPath, { env }),
  ]);

  const blocks: ChatAnswerBlock[] = [];
  if (changes.length === 0) {
    blocks.push(textBlock(m('changes.clean', { sha: shortSha(headSha) }), 'success'));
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
        m('changes.summary', { sha: shortSha(headSha), count: changes.length, breakdown }),
        'info',
      ),
    );

    const visible = changes.slice(0, MAX_TABLE_ROWS);
    blocks.push(
      tableBlock(
        [m('changes.col.file'), m('changes.col.kind'), m('changes.col.delta')],
        visible.map((c) => [
          c.origPath ? `${c.origPath} → ${c.path}` : c.path,
          c.kind,
          formatChangeDelta(c, m),
        ]),
      ),
    );

    if (changes.length > MAX_TABLE_ROWS) {
      blocks.push(
        textBlock(m('changes.truncated', { max: MAX_TABLE_ROWS, total: changes.length }), 'info'),
      );
    }
  }

  blocks.push(linkBlock(m('changes.link'), 'explorer'));

  return {
    intent: 'changes',
    title: m('changes.title'),
    blocks,
    asOf,
    sources: ['git.status', 'git.head'],
  };
}

function buildStaleVerificationWarning(
  latestRun: VerificationRunRecord,
  currentHeadSha: string | null,
  currentTreeStateHash: string,
  m: ChatTranslator,
): string | null {
  const normalizedCurrentHead = currentHeadSha ?? 'UNBORN';
  const headDiffers = latestRun.headSha.toLowerCase() !== normalizedCurrentHead.toLowerCase();
  const afterHash =
    latestRun.treeStateHashAfter.length > 0
      ? latestRun.treeStateHashAfter
      : latestRun.treeStateHash;

  if (headDiffers) {
    return m('validated.stale.head', {
      current: shortSha(normalizedCurrentHead),
      last: shortSha(latestRun.headSha),
    });
  }
  if (afterHash !== currentTreeStateHash) {
    return m('validated.stale.tree', {
      current: shortSha(currentTreeStateHash),
      verified: shortSha(afterHash),
      head: shortSha(normalizedCurrentHead),
    });
  }
  if (latestRun.status === 'stale' || latestRun.treeStateHash !== afterHash) {
    return m('validated.stale.invalidated', {
      head: shortSha(latestRun.headSha),
      from: shortSha(latestRun.treeStateHash),
      to: shortSha(afterHash),
    });
  }
  return null;
}

async function buildValidatedAnswer(
  projectId: string,
  rootPath: string,
  repos: Repositories,
  asOf: string,
  m: ChatTranslator,
  env?: NodeJS.ProcessEnv,
): Promise<ChatAnswer> {
  const latestRun = repos.verification.getLatestForProject(projectId);
  const [currentHeadSha, currentTreeStateHash] = await Promise.all([
    getHeadSha(rootPath, { env }),
    treeStateHash(rootPath, { env }),
  ]);

  const blocks: ChatAnswerBlock[] = [];

  if (!latestRun) {
    blocks.push(textBlock(m('validated.none', { sha: shortSha(currentHeadSha) }), 'warning'));
  } else {
    const staleWarning = buildStaleVerificationWarning(
      latestRun,
      currentHeadSha,
      currentTreeStateHash,
      m,
    );
    if (staleWarning !== null) {
      blocks.push(textBlock(staleWarning, 'warning'));
    } else {
      blocks.push(
        textBlock(
          m('validated.fresh', {
            status: latestRun.status,
            sha: shortSha(currentHeadSha),
            endedAt: latestRun.endedAt,
          }),
          latestRun.status === 'passed' ? 'success' : 'error',
        ),
      );
    }

    if (latestRun.result.steps.length > 0) {
      blocks.push(
        tableBlock(
          [
            m('validated.col.step'),
            m('validated.col.status'),
            m('validated.col.code'),
            m('validated.col.duration'),
          ],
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
          m('validated.junit', {
            tests: junit.tests,
            failures: junit.failures,
            errors: junit.errors,
            skipped: junit.skipped,
          }),
        );
      }
      if (skippedCount > 0) {
        const names = latestRun.result.skipped
          .slice(0, 5)
          .map((s) => `${s.step}:${s.name}`)
          .join(', ');
        parts.push(m('validated.skipped', { count: skippedCount, names }));
      }
      blocks.push(textBlock(parts.join(' '), skippedCount > 0 ? 'warning' : 'info'));
    }
  }

  blocks.push(linkBlock(m('validated.link'), 'tasks'));

  return {
    intent: 'validated',
    title: m('validated.title'),
    blocks,
    asOf,
    sources: ['verification_runs', 'git.head', 'git.treeStateHash'],
  };
}

function formatSpecItemBadge(
  status: SpecItemStatus['status'],
  m: ChatTranslator,
): {
  badge: string;
  tone: ChatBlockTone;
} {
  switch (status) {
    case 'pending':
      return { badge: m('pending.badge.pending'), tone: 'info' };
    case 'done_unverified':
      return { badge: m('pending.badge.done_unverified'), tone: 'warning' };
    case 'verified_stale':
      return { badge: m('pending.badge.verified_stale'), tone: 'warning' };
    case 'done_verified':
      return { badge: m('pending.badge.done_verified'), tone: 'success' };
  }
}

async function buildPendingAnswer(
  projectId: string,
  rootPath: string,
  repos: Repositories,
  asOf: string,
  m: ChatTranslator,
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
    blocks.push(textBlock(m('pending.empty'), 'info'));
  } else {
    const pending = items.filter((i) => i.status === 'pending');
    const unverified = items.filter((i) => i.status === 'done_unverified');
    const stale = items.filter((i) => i.status === 'verified_stale');
    const verified = items.filter((i) => i.status === 'done_verified');

    const actionable = [...pending, ...unverified, ...stale];

    blocks.push(
      textBlock(
        m('pending.summary', {
          total: items.length,
          pending: pending.length,
          unverified: unverified.length,
          stale: stale.length,
          verified: verified.length,
        }),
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
            const { badge, tone } = formatSpecItemBadge(item.status, m);
            const evidenceNote = item.evidence
              ? m('pending.evidenceNote', {
                  sha: shortSha(item.evidence.headSha),
                  at: item.evidence.at,
                })
              : '';
            return {
              label: `[${item.id}] ${item.text}`,
              detail: `${item.file}:${item.line}${evidenceNote}`,
              badge,
              tone,
            };
          }),
          m('pending.listTitle'),
        ),
      );
    }

    if (verified.length > 0) {
      const sampleEvidence = verified[0]?.evidence;
      const evText = sampleEvidence
        ? m('pending.latestEvidence', {
            sha: shortSha(sampleEvidence.headSha),
            at: sampleEvidence.at,
          })
        : '';
      blocks.push(
        textBlock(m('pending.verified', { count: verified.length, evidence: evText }), 'success'),
      );
    }
  }

  blocks.push(linkBlock(m('pending.link'), 'tasks'));

  return {
    intent: 'pending',
    title: m('pending.title'),
    blocks,
    asOf,
    sources: ['spec.status'],
  };
}

function buildLastTaskAnswer(
  projectId: string,
  repos: Repositories,
  asOf: string,
  m: ChatTranslator,
): ChatAnswer {
  const tasks = repos.tasks.listByProject(projectId);
  const [fixture] = tasks[0] ? repos.fixtureRuns.list(projectId, 1, tasks[0].id) : [];
  const blocks: ChatAnswerBlock[] = [];

  if (tasks.length === 0) {
    blocks.push(textBlock(m('lastTask.empty'), 'info'));
  } else {
    const latest = tasks[0];
    if (latest) {
      blocks.push(
        textBlock(
          m('lastTask.summary', {
            count: tasks.length,
            title: latest.title,
            status: latest.status,
          }),
          'info',
        ),
      );
      blocks.push(
        tableBlock(
          [m('lastTask.col.field'), m('lastTask.col.value')],
          [
            [m('lastTask.row.title'), latest.title],
            [m('lastTask.row.class'), latest.class ?? m('lastTask.classUndefined')],
            [m('lastTask.row.status'), latest.status],
            [m('lastTask.row.specRef'), latest.specRef ?? m('lastTask.specRefNone')],
            [m('lastTask.row.baseSha'), shortSha(latest.baseSha)],
            [m('lastTask.row.baselineChanges'), String(latest.baselineChanges.length)],
            [m('lastTask.row.updatedAt'), latest.updatedAt],
          ],
        ),
      );
    }
  }

  if (fixture) {
    blocks.push(
      textBlock(
        m('lastTask.fixture', {
          provider: fixture.provider,
          status: fixture.status,
          version: fixture.policyVersion,
        }),
        'info',
      ),
    );
    if (fixture.checkpoint)
      blocks.push(textBlock(m('lastTask.checkpoint', { id: fixture.checkpoint.id }), 'info'));
    blocks.push(linkBlock(m('lastTask.sessions'), 'sessions'));
  }
  blocks.push(linkBlock(m('lastTask.link'), 'tasks'));

  return {
    intent: 'last_task',
    title: m('lastTask.title'),
    blocks,
    asOf,
    sources: ['tasks.list', ...(fixture ? ['runs.list', 'handoffs'] : [])],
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

function buildErrorsAnswer(
  projectId: string,
  repos: Repositories,
  asOf: string,
  m: ChatTranslator,
): ChatAnswer {
  const runs = repos.verification.listByProject(projectId);
  const failedRuns = runs.filter(
    (run) =>
      run.status === 'failed' ||
      run.status === 'error' ||
      run.result.steps.some((step) => step.status === 'failed' || step.status === 'timeout'),
  );
  const failedScripts = collectProjectScriptErrors(projectId, repos);

  const fixtureFailures = repos.events.listRecent(10, { projectId, type: 'run.failed' });
  const errorItems: ChatListItemData[] = fixtureFailures.flatMap((event) => {
    const run = event.runId ? repos.fixtureRuns.get(projectId, event.runId) : null;
    return run
      ? [
          {
            label: m('errors.fixture', { provider: run.provider }),
            detail: run.error ?? run.id,
            badge: run.id,
            tone: 'error' as const,
          },
        ]
      : [];
  });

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
          label: m('errors.verificationStep', { sha: shortSha(run.headSha), step: step.id }),
          detail: detailParts.join(' · '),
          badge: step.status,
          tone: 'error',
        });
      }
    } else {
      errorItems.push({
        label: m('errors.verification', { sha: shortSha(run.headSha) }),
        detail: m('errors.verificationDetail', { status: run.status, endedAt: run.endedAt }),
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
      label: m('errors.script', { script: `${scriptRun.scriptId}@${scriptRun.scriptVersion}` }),
      detail: detailParts.join(' · '),
      badge: statusLabel,
      tone: 'error',
    });
  }

  const blocks: ChatAnswerBlock[] = [];
  if (errorItems.length === 0) {
    blocks.push(textBlock(m('errors.empty'), 'success'));
  } else {
    blocks.push(
      textBlock(
        m('errors.summary', {
          count: errorItems.length,
          verifications: failedRuns.length,
          scripts: failedScripts.length,
        }),
        'error',
      ),
    );
    blocks.push(listBlock(errorItems, m('errors.listTitle')));
  }

  if (fixtureFailures.length > 0) blocks.push(linkBlock(m('lastTask.sessions'), 'sessions'));
  blocks.push(linkBlock(m('errors.link'), 'tasks'));

  return {
    intent: 'errors',
    title: m('errors.title'),
    blocks,
    asOf,
    sources: [
      'verification_runs',
      'script_runs',
      ...(fixtureFailures.length > 0 ? ['events:run.failed'] : []),
    ],
  };
}

function buildUnknownAnswer(asOf: string, locale: AppLocale, m: ChatTranslator): ChatAnswer {
  const suggestionItems: ChatListItemData[] = DEFAULT_QUICK_CHIPS.map((chip) => ({
    label: chip.prompt[locale],
    prompt: chip.prompt[locale],
    badge: chip.intent,
    tone: 'info',
  }));

  return {
    intent: 'unknown',
    title: m('unknown.title'),
    blocks: [
      textBlock(m('unknown.intro'), 'info'),
      listBlock(suggestionItems, m('unknown.suggestions')),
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
  const locale = resolveChatLocale(input.locale);
  const m = createChatTranslator(locale);

  if (intent === 'unknown' && input.allowFileContext) {
    const text = input.text.trim();
    const listing =
      /^(?:listar arquivos|quais arquivos existem (?:no|nesse|neste) projeto|list (?:project )?files|listar (?:los )?archivos)[?.!]?$/iu.test(
        text,
      );
    const read = /^(?:ler|leia|read|leer) +(.+?)(?:\s+(?:offset|posição)\s+(\d+))?$/iu.exec(text);
    if (listing || read?.[1]) {
      const tools = projectFileTools(
        project.rootPath,
        false,
        new AbortController().signal,
        async () => {},
      );
      const title = {
        'pt-BR': 'Arquivos do projeto',
        en: 'Project files',
        es: 'Archivos del proyecto',
      }[locale];
      const failed = {
        'pt-BR': 'Arquivo indisponível na pasta aberta.',
        en: 'File unavailable in the open folder.',
        es: 'Archivo no disponible en la carpeta abierta.',
      }[locale];
      const blocks: ChatAnswerBlock[] = [];
      try {
        if (listing) {
          const tool = tools.find(({ name }) => name === 'list_project_files');
          const result = (await tool?.call({ path: '' })) as {
            entries: { name: string; directory: boolean }[];
          };
          blocks.push(
            listBlock(
              result.entries.map(({ name, directory }) => ({
                label: directory ? `${name}/` : name,
              })),
            ),
          );
        } else if (read?.[1]) {
          const path = read[1].replace(/^["\x60]|["\x60]$/g, '');
          const tool = tools.find(({ name }) => name === 'read_project_text');
          const result = (await tool?.call({ path, offset: Number(read[2] ?? 0) })) as {
            content: string;
            nextOffset: number | null;
          };
          blocks.push(textBlock(result.content));
          if (result.nextOffset !== null) {
            const next = `${{ 'pt-BR': 'Ler', en: 'Read', es: 'Leer' }[locale]} "${path}" offset ${result.nextOffset}`;
            blocks.push(listBlock([{ label: next, prompt: next }]));
          }
        }
      } catch {
        blocks.push(textBlock(failed, 'warning'));
      }
      return { intent: 'project_files', title, asOf, sources: ['project.local'], blocks };
    }
  }

  switch (intent) {
    case 'storage_status': {
      const audit = await input.auditStorage?.();
      const inventory = await input.repos.projectContext.inventory(project.id);
      const cache = buildCache(input.repos).hitRatio;
      const labels = {
        'pt-BR': [
          'Armazenamento e memória',
          'Disco local',
          'Do projeto',
          'Compartilhado',
          'Sem índice',
          'RAM do core',
          'Contexto registrado',
          'Cache do provedor',
          'Indisponível',
          '0 tokens · leitura local',
        ],
        en: [
          'Storage and memory',
          'Local disk',
          'Project files',
          'Shared',
          'Unindexed',
          'Core RSS',
          'Stored context',
          'Provider cache',
          'Unavailable',
          '0 tokens · local read',
        ],
        es: [
          'Almacenamiento y memoria',
          'Disco local',
          'Archivos del proyecto',
          'Compartido',
          'Sin índice',
          'RAM del núcleo',
          'Contexto guardado',
          'Caché del proveedor',
          'No disponible',
          '0 tokens · lectura local',
        ],
      }[locale];
      const bytes = (value?: number) =>
        value === undefined
          ? (labels[8] ?? '—')
          : `${new Intl.NumberFormat(locale).format(value)} B`;
      return {
        intent,
        title: labels[0] ?? 'Storage',
        asOf: audit?.asOf ?? inventory.asOf,
        sources: [
          audit ? 'storage.audit' : 'context.inventory',
          'process.memoryUsage',
          'insights.cache',
        ],
        blocks: [
          listBlock([
            { label: labels[1] ?? '', detail: bytes(audit?.physicalTotalBytes) },
            {
              label: labels[2] ?? '',
              detail: bytes(
                audit?.projects.find(({ projectId }) => projectId === project.id)?.bytes,
              ),
            },
            { label: labels[3] ?? '', detail: bytes(audit?.sharedGlobalBytes) },
            { label: labels[4] ?? '', detail: bytes(audit?.unindexedBytes) },
            { label: labels[5] ?? '', detail: bytes(inventory.coreRssBytes) },
            { label: labels[6] ?? '', detail: bytes(inventory.projectContextBytes) },
            {
              label: labels[7] ?? '',
              detail:
                cache.state === 'available'
                  ? new Intl.NumberFormat(locale, {
                      style: 'percent',
                      maximumFractionDigits: 1,
                    }).format(cache.value)
                  : labels[8],
            },
          ]),
          textBlock(labels[9] ?? '0 tokens'),
        ],
      };
    }
    case 'quota':
      return buildQuotaAnswer(input.repos, asOf, m);
    case 'changes':
      return buildChangesAnswer(project.rootPath, asOf, m, input.env);
    case 'validated':
      return buildValidatedAnswer(project.id, project.rootPath, input.repos, asOf, m, input.env);
    case 'pending':
      return buildPendingAnswer(project.id, project.rootPath, input.repos, asOf, m, input.env);
    case 'last_task':
      return buildLastTaskAnswer(project.id, input.repos, asOf, m);
    case 'errors':
      return buildErrorsAnswer(project.id, input.repos, asOf, m);
    case 'unknown':
      return buildUnknownAnswer(asOf, locale, m);
  }
}

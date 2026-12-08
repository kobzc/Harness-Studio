import type { Project, WorktreeInfo } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { Bot, ChevronUp, FileCode2, FolderOpen, GitBranch, RotateCcw, Zap } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../i18n';
import { type CoreStatus, coreCall, restartCore } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';

// Colour is inherited from the footer (text-chrome-fg) unless an item overrides it.
const ITEM = 'inline-flex h-5 shrink-0 items-center gap-1.5 rounded px-1.5 transition-colors';
const BUTTON_ITEM = `${ITEM} hover:bg-hover hover:text-fg`;
const SEPARATOR = <span className="mx-1 h-3 w-px shrink-0 bg-line-strong" aria-hidden="true" />;

/** The crashed/node_missing detail is multi-line: reason code first, then stderr lines. */
export function coreReasonCode(status: CoreStatus): string | null {
  const first = status.detail?.split(/\r?\n/, 1)[0]?.trim();
  return first ? first : null;
}

const DOT: Record<CoreStatus['state'], string> = {
  starting: 'bg-warn animate-pulse',
  ready: 'bg-ok',
  node_missing: 'bg-crit',
  crashed: 'bg-crit',
};

function CoreStatusItem() {
  const { t } = useT();
  const status = useUiStore((s) => s.coreStatus);
  const [restart, setRestart] = useState<'idle' | 'pending' | 'failed'>('idle');
  const failed = status.state === 'crashed' || status.state === 'node_missing';
  const reason = failed ? coreReasonCode(status) : null;

  const explanation =
    status.state === 'starting'
      ? `${t('status.startingTitle')} — ${t('status.startingBody')}`
      : status.state === 'node_missing'
        ? `${t('status.nodeMissingTitle')} — ${t('status.nodeMissingBody')}`
        : status.state === 'crashed'
          ? `${t('status.crashedTitle')} — ${t('status.crashedBody')}`
          : undefined;
  const title = [explanation, status.detail].filter(Boolean).join('\n\n') || undefined;

  const onRestart = () => {
    setRestart('pending');
    restartCore().then(
      () => setRestart('idle'),
      () => setRestart('failed'),
    );
  };

  return (
    <>
      <span
        className={`${ITEM} ${failed ? 'bg-crit-soft text-fg' : ''}`}
        title={title}
        role={failed ? 'alert' : undefined}
      >
        <span className={`size-1.5 rounded-full ${DOT[status.state]}`} aria-hidden="true" />
        {t(`workspace.status.core.${status.state}`)}
        {reason && <span className="font-code text-[10px] text-muted">{reason}</span>}
      </span>
      {failed && (
        <button
          type="button"
          onClick={onRestart}
          disabled={restart === 'pending'}
          className={`${BUTTON_ITEM} text-fg disabled:opacity-50`}
        >
          <RotateCcw className="size-3" aria-hidden="true" />
          {restart === 'pending'
            ? t('workspace.status.core.restarting')
            : t('workspace.status.core.restart')}
        </button>
      )}
      {failed && restart === 'failed' && (
        <span className={`${ITEM} text-fg`}>{t('workspace.status.core.restartFailed')}</span>
      )}
    </>
  );
}

function GitBranchItem({ projectId }: { projectId: string }) {
  const { t } = useT();
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  // Same cache entry as the Explorer. Not a Git repository (E_NOT_A_GIT_REPO) → nothing shown.
  const worktrees = useQuery<WorktreeInfo[]>({
    queryKey: ['git', 'worktrees', projectId],
    queryFn: () => coreCall('git.worktrees', { projectId }),
    enabled: isCoreReady,
    retry: false,
  });
  const main = worktrees.data?.find((worktree) => worktree.isMain) ?? worktrees.data?.[0];
  if (!main?.branch) {
    return null;
  }
  return (
    <span className={ITEM} title={t('workspace.status.gitBranch')}>
      <GitBranch className="size-3" aria-hidden="true" />
      <span className="font-code text-[11px]">{main.branch}</span>
    </span>
  );
}

/** Status bar = operational centre: project, Git, core, Dispatcher mode, sessions, editor. */
export function StatusBar() {
  const { t } = useT();
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const setPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const focusDispatcher = useLayoutStore((s) => s.focusDispatcher);
  const showSidebar = useLayoutStore((s) => s.showSidebar);
  const activeTab = useLayoutStore((s) =>
    s.editor.tabs.find((tab) => tab.id === s.editor.activeTabId),
  );

  const projects = useQuery<Project[]>({
    queryKey: ['projects'],
    queryFn: () => coreCall('projects.list', {}),
    enabled: isCoreReady,
    initialData: [],
  });
  const project = projects.data.find((p) => p.id === activeProjectId) ?? null;

  const zeroQuota = !isCoreReady
    ? t('workspace.status.zeroQuota.offline')
    : project
      ? t('workspace.status.zeroQuota.ready')
      : t('workspace.status.zeroQuota.waiting');
  const sessionsTitle = `${t('workspace.status.sessions')} · ${t('workspace.unavailable', { version: '0.2' })}`;

  return (
    <footer className="flex h-[26px] shrink-0 items-center gap-0.5 overflow-hidden border-t border-line bg-chrome px-1.5 text-[11px] whitespace-nowrap text-chrome-fg">
      {/* Placeholder trigger: Task 6 replaces it with the project switcher popover. */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-label={t('workspace.status.projectSwitch')}
        title={project?.rootPath ?? t('workspace.status.projectSwitch')}
        className={`${BUTTON_ITEM} font-head font-semibold text-fg`}
      >
        <FolderOpen className="size-3" aria-hidden="true" />
        <span>{project?.name ?? t('workspace.status.projectNone')}</span>
        <ChevronUp className="size-3 opacity-70" aria-hidden="true" />
      </button>
      {project && <GitBranchItem projectId={project.id} />}
      {SEPARATOR}
      <CoreStatusItem />
      <button
        type="button"
        onClick={focusDispatcher}
        title={t('workspace.status.mode')}
        className={BUTTON_ITEM}
      >
        <Zap className="size-3" aria-hidden="true" />
        {t('workspace.status.mode.zero')}
      </button>
      <button
        type="button"
        onClick={() => showSidebar('sessions')}
        title={sessionsTitle}
        className={BUTTON_ITEM}
      >
        <Bot className="size-3" aria-hidden="true" />
        {t('workspace.status.sessionsValue')}
      </button>
      <span className="flex-1" />
      {(activeTab?.kind === 'file' || activeTab?.kind === 'diff') && (
        <>
          <span className={ITEM} title={t('workspace.status.editor')}>
            <FileCode2 className="size-3" aria-hidden="true" />
            <span className="font-code">{activeTab.path ?? activeTab.title}</span>
          </span>
          {SEPARATOR}
        </>
      )}
      <span className={ITEM}>
        <Zap className="size-3" aria-hidden="true" />
        {zeroQuota}
      </span>
    </footer>
  );
}

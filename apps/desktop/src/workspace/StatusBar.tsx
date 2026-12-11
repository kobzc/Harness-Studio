import type { WorktreeInfo } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { Bot, FileCode2, GitBranch, RotateCcw, Send, Workflow, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type MessageKey, useT } from '../i18n';
import { type CoreStatus, coreCall, restartCore } from '../lib/core';
import { useProjectsList } from '../lib/projects';
import { singletonTab, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { FooterPopover } from './FooterPopover';
import { ProjectSwitcher } from './ProjectSwitcher';

// Colour is inherited from the footer (text-chrome-fg) unless an item overrides it.
const ITEM = 'inline-flex h-5 shrink-0 items-center gap-1.5 rounded px-1.5 transition-colors';
const BUTTON_ITEM = `${ITEM} hover:bg-hover hover:text-fg`;
const SEPARATOR = <span className="mx-1 h-3 w-px shrink-0 bg-line-strong" aria-hidden="true" />;

/** Stable first-line codes of the supervisor's crashed/node_missing detail (M5). */
export const CORE_REASON_CODES = [
  'exited_restarting',
  'restarts_exhausted',
  'spawn_failed',
  'script_missing',
  'node_too_old',
  'node_not_found',
  'ready_timeout',
  'pipe_in_use',
] as const;
export type CoreReasonCode = (typeof CORE_REASON_CODES)[number];

/**
 * The crashed/node_missing detail is multi-line: reason code first, then the prose and stderr
 * lines. Only a known code is returned; anything else (e.g. older English prose) is `null`, so
 * it is never shown as a code: the raw text stays in the details popover.
 */
export function coreReasonCode(status: CoreStatus): CoreReasonCode | null {
  const first = status.detail?.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return (CORE_REASON_CODES as readonly string[]).includes(first)
    ? (first as CoreReasonCode)
    : null;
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
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [restart, setRestart] = useState<'idle' | 'pending' | 'failed'>('idle');
  // A restart outcome only applies to the status it was started from.
  const generation = useRef(0);
  const failed = status.state === 'crashed' || status.state === 'node_missing';
  const reason = failed ? coreReasonCode(status) : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a status change resets the restart outcome
  useEffect(() => {
    generation.current += 1;
    setRestart('idle');
    if (status.state === 'ready') {
      setOpen(false);
    }
  }, [status.state, status.detail]);

  const explanation =
    status.state === 'starting'
      ? { title: t('status.startingTitle'), body: t('status.startingBody') }
      : status.state === 'node_missing'
        ? { title: t('status.nodeMissingTitle'), body: t('status.nodeMissingBody') }
        : status.state === 'crashed'
          ? { title: t('status.crashedTitle'), body: t('status.crashedBody') }
          : null;

  const onRestart = () => {
    const started = generation.current;
    setRestart('pending');
    restartCore().then(
      () => started === generation.current && setRestart('idle'),
      () => started === generation.current && setRestart('failed'),
    );
  };

  const label = (
    <>
      <span className={`size-1.5 rounded-full ${DOT[status.state]}`} aria-hidden="true" />
      {t(`workspace.status.core.${status.state}`)}
      {reason && (
        <span className="max-w-40 truncate text-[11px] text-muted">
          {t(`workspace.status.core.reason.${reason}`)}
        </span>
      )}
    </>
  );

  if (!explanation) {
    return <span className={ITEM}>{label}</span>;
  }
  return (
    <>
      {/* A crash is announced right away, even with the popover closed. */}
      {failed && (
        <span role="alert" className="sr-only">
          {explanation.title}
        </span>
      )}
      {/* The guidance lives in a popover (click/Enter/Space), never only in a hover tooltip. */}
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`${BUTTON_ITEM} ${failed ? 'bg-crit-soft text-fg' : ''}`}
      >
        {label}
      </button>
      <FooterPopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchorRef}
        label={t('workspace.status.core.details')}
        width={380}
      >
        <div role={failed ? 'alert' : 'status'} className="space-y-1.5 p-1.5">
          <p className="font-head text-xs font-semibold">{explanation.title}</p>
          <p className="text-muted">{explanation.body}</p>
          {reason && (
            <p className="text-fg">
              {t('workspace.status.core.reasonLine', {
                reason: t(`workspace.status.core.reason.${reason}`),
              })}
            </p>
          )}
          {status.detail && (
            <pre className="max-h-40 overflow-auto rounded bg-surface p-2 font-code text-[11px] whitespace-pre-wrap text-fg">
              {status.detail}
            </pre>
          )}
          {failed && (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onRestart}
                disabled={restart === 'pending'}
                className={`${BUTTON_ITEM} h-6 border border-line-strong text-fg disabled:opacity-50`}
              >
                <RotateCcw className="size-3" aria-hidden="true" />
                {restart === 'pending'
                  ? t('workspace.status.core.restarting')
                  : t('workspace.status.core.restart')}
              </button>
              {restart === 'failed' && (
                <span className="text-fg">{t('workspace.status.core.restartFailed')}</span>
              )}
            </div>
          )}
        </div>
      </FooterPopover>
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
  const focusDispatcher = useLayoutStore((s) => s.focusDispatcher);
  const dispatcherMode = useLayoutStore((s) => s.dispatcherMode);
  const ModeIcon = { zero: Zap, direct: Send, orchestrator: Workflow }[dispatcherMode];
  const modeLabel = t(`workspace.status.mode.${dispatcherMode}` as MessageKey);
  const showSidebar = useLayoutStore((s) => s.showSidebar);
  const activeTab = useLayoutStore((s) =>
    s.editor.tabs.find((tab) => tab.id === s.editor.activeTabId),
  );
  const storageAlert = useQuery({
    queryKey: ['storage', 'pressure'],
    enabled: isCoreReady,
    queryFn: () => coreCall('storage.pressure.status', {}),
    retry: false,
  });
  const openStorage = () => {
    useLayoutStore.getState().openTab(singletonTab('settings'));
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const panel = document.querySelector<HTMLDetailsElement>('#storage-memory');
        if (panel) {
          panel.open = true;
          panel.scrollIntoView({ block: 'start' });
        }
      }),
    );
  };

  const projects = useProjectsList();
  const project = projects.find((p) => p.id === activeProjectId) ?? null;

  const zeroQuota = !isCoreReady
    ? t('workspace.status.zeroQuota.offline')
    : project
      ? t('workspace.status.zeroQuota.ready')
      : t('workspace.status.zeroQuota.waiting');
  const sessionsTitle = t('workspace.status.sessions');

  return (
    <footer className="flex h-[26px] shrink-0 items-center gap-0.5 overflow-hidden border-t border-line bg-chrome px-1.5 text-[11px] whitespace-nowrap text-chrome-fg">
      <ProjectSwitcher />
      {project && <GitBranchItem projectId={project.id} />}
      {SEPARATOR}
      <CoreStatusItem />
      <button
        type="button"
        onClick={focusDispatcher}
        title={t('workspace.status.mode')}
        aria-label={`${t('workspace.status.mode')}: ${modeLabel}`}
        className={BUTTON_ITEM}
      >
        <ModeIcon className="size-3" aria-hidden="true" />
        {modeLabel}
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
      {storageAlert.data && (
        <button type="button" onClick={openStorage} className={`${BUTTON_ITEM} text-crit`}>
          {t('storage.pressure')}
        </button>
      )}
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

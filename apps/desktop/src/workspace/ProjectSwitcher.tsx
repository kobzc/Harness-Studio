import { ChevronUp, FolderOpen } from 'lucide-react';
import { useRef } from 'react';
import { useT } from '../i18n';
import { useProjectActions, useProjectsList, useRecentProjects } from '../lib/projects';
import { useUiStore } from '../store/ui';
import { FooterPopover } from './FooterPopover';
import { ProjectErrorAlert } from './ProjectErrorAlert';
import { RecentProjectsList } from './RecentProjectsList';

const TRIGGER =
  'inline-flex h-5 shrink-0 items-center gap-1.5 rounded px-1.5 font-head font-semibold text-fg transition-colors hover:bg-hover';

/** Footer project item: the active project plus a popover (opens upwards) to switch or open. */
export function ProjectSwitcher() {
  const { t } = useT();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const open = useUiStore((s) => s.projectSwitcherOpen);
  const setOpen = useUiStore((s) => s.setProjectSwitcherOpen);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const error = useUiStore((s) => s.projectError);
  const setError = useUiStore((s) => s.setProjectError);
  const actions = useProjectActions();
  const projects = useProjectsList();
  const recents = useRecentProjects(open);
  const project = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('workspace.status.projectSwitch')}
        title={project?.rootPath ?? t('workspace.status.projectSwitch')}
        className={TRIGGER}
      >
        <FolderOpen className="size-3" aria-hidden="true" />
        <span>{project?.name ?? t('workspace.status.projectNone')}</span>
        <ChevronUp className="size-3 opacity-70" aria-hidden="true" />
      </button>
      <FooterPopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchorRef}
        label={t('workspace.status.projectSwitch')}
      >
        <button
          type="button"
          onClick={() => void actions.openFolder()}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg hover:bg-hover"
        >
          <FolderOpen className="size-3.5" aria-hidden="true" />
          {t('project.openFolder')}
          <kbd className="ml-auto font-code text-[10px] text-muted">Ctrl+O</kbd>
        </button>
        <div className="my-1 border-t border-line" />
        <p className="px-2 py-1 font-head text-[11px] font-semibold text-muted">
          {t('project.recent')}
        </p>
        {error && activeProjectId && (
          <div className="px-1 pb-1.5">
            <ProjectErrorAlert error={error} onDismiss={() => setError(null)} />
          </div>
        )}
        {recents.length === 0 ? (
          <p className="px-2 pb-2 text-subtle">{t('project.recentEmpty')}</p>
        ) : (
          <RecentProjectsList
            projects={recents}
            activeProjectId={activeProjectId}
            onOpen={(p) => void actions.openProject(p.id)}
            onRemove={(p) => void actions.removeFromRecents(p.id)}
          />
        )}
      </FooterPopover>
    </>
  );
}

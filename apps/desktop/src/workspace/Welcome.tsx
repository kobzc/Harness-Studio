import { FolderOpen, MessageSquare } from 'lucide-react';
import { useT } from '../i18n';
import { useProjectActions, useRecentProjects } from '../lib/projects';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { ProjectErrorAlert } from './ProjectErrorAlert';
import { RecentProjectsList } from './RecentProjectsList';

/** Editor-area content while no project is active: open a folder or pick a recent project. */
export function Welcome() {
  const { t } = useT();
  const actions = useProjectActions();
  const recents = useRecentProjects();
  const error = useUiStore((s) => s.projectError);
  const setError = useUiStore((s) => s.setProjectError);
  const focusDispatcher = useLayoutStore((s) => s.focusDispatcher);
  const setMode = useLayoutStore((s) => s.setDispatcherMode);

  return (
    <section
      data-testid="welcome"
      aria-labelledby="welcome-title"
      className="absolute inset-0 overflow-y-auto bg-surface-2"
    >
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center gap-6 px-6 py-10">
        <div className="space-y-1">
          <h1 id="welcome-title" className="font-head text-xl font-semibold text-fg">
            {t('welcome.title')}
          </h1>
          <p className="text-sm text-muted">{t('welcome.body')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('direct');
              focusDispatcher();
            }}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 font-head text-sm font-semibold text-accent-fg transition-opacity hover:opacity-80"
          >
            <MessageSquare className="size-4" aria-hidden="true" />
            {t('direct.open')}
          </button>
          <button
            type="button"
            onClick={() => void actions.openFolder()}
            className="inline-flex items-center gap-2 rounded-md border border-line-strong bg-panel px-4 py-2 font-head text-sm font-semibold text-fg transition-colors hover:bg-hover"
          >
            <FolderOpen className="size-4" aria-hidden="true" />
            {t('project.openFolder')}
            <kbd className="font-code text-[10px] opacity-80">Ctrl+O</kbd>
          </button>
        </div>

        {error && <ProjectErrorAlert error={error} onDismiss={() => setError(null)} />}

        <div className="space-y-2">
          <h2 className="font-head text-xs font-semibold tracking-wide text-muted uppercase">
            {t('project.recent')}
          </h2>
          {recents.length === 0 ? (
            <p className="text-sm text-subtle">{t('project.recentEmpty')}</p>
          ) : (
            <RecentProjectsList
              roomy
              projects={recents}
              onOpen={(project) => void actions.openProject(project.id)}
              onRemove={(project) => void actions.removeFromRecents(project.id)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

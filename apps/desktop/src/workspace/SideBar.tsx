import { lazy, Suspense } from 'react';
import { useT } from '../i18n';
import { useLayoutStore } from '../store/layout';
import { SessionsView } from '../views/sessions';

const ExplorerView = lazy(() => import('../views/explorer'));

/** Contextual content of the side-bar activity (Explorer is restructured by Task 7). */
export function SideBar() {
  const { t } = useT();
  const activity = useLayoutStore((s) => s.sidebar.activity);
  const width = useLayoutStore((s) => s.sidebar.width);

  return (
    <aside
      aria-label={t('workspace.sidebar.label')}
      style={{ width }}
      className="flex h-full shrink-0 flex-col overflow-hidden bg-surface @container"
    >
      <div className="flex h-8 shrink-0 items-center px-3 font-head text-[11px] font-semibold tracking-wide text-muted uppercase">
        {t(`workspace.activity.${activity}`)}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {activity === 'explorer' ? (
          <Suspense
            fallback={<div className="p-4 text-xs text-muted">{t('explorer.loadingFiles')}</div>}
          >
            <ExplorerView />
          </Suspense>
        ) : (
          <SessionsView />
        )}
      </div>
    </aside>
  );
}

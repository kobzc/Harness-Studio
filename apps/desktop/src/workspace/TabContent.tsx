import { Gauge } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useT } from '../i18n';
import type { TabRef } from '../store/layout';
import { RoutingView } from '../views/routing';
import { TasksView } from '../views/tasks';
import { SettingsTab } from './SettingsTab';

// CodeMirror and the Markdown/Mermaid pipeline load only when a file/diff tab is opened.
const FileTab = lazy(() => import('../views/explorer/FileTab'));
const DiffTab = lazy(() => import('../views/explorer/DiffTab'));

/** Honest placeholder until Task 10 builds the Insights view: no numbers without a source. */
function InsightsPending() {
  const { t } = useT();
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <Gauge className="mx-auto size-6 text-subtle" aria-hidden="true" />
        <h2 className="font-head text-sm font-semibold text-fg">{t('workspace.tab.insights')}</h2>
        <p className="text-xs text-muted">{t('workspace.insights.pendingBody')}</p>
      </div>
    </div>
  );
}

function EditorLoading() {
  const { t } = useT();
  return <div className="p-6 text-xs text-muted">{t('explorer.loadingFile')}</div>;
}

/** Content of a non-Dispatcher tab (the Dispatcher tab only hosts the portal slot). */
export function TabContent({ tab }: { tab: TabRef }) {
  switch (tab.kind) {
    case 'routing':
      return <RoutingView />;
    case 'report':
      return <TasksView />;
    case 'insights':
      return <InsightsPending />;
    case 'settings':
      return <SettingsTab />;
    case 'file':
      return (
        <Suspense fallback={<EditorLoading />}>
          <FileTab tab={tab} />
        </Suspense>
      );
    case 'diff':
      return (
        <Suspense fallback={<EditorLoading />}>
          <DiffTab tab={tab} />
        </Suspense>
      );
    case 'dispatcher':
      return null;
  }
}

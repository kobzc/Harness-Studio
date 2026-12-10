import { lazy, Suspense } from 'react';
import { useT } from '../i18n';
import type { TabRef } from '../store/layout';
import { InsightsView } from '../views/insights';
import { RoutingView } from '../views/routing';
import { PromptLab } from '../views/runs/PromptLab';
import { SettingsView } from '../views/settings';
import { TasksView } from '../views/tasks';

// CodeMirror and the Markdown/Mermaid pipeline load only when a file/diff tab is opened.
const FileTab = lazy(() => import('../views/explorer/FileTab'));
const DiffTab = lazy(() => import('../views/explorer/DiffTab'));

function EditorLoading() {
  const { t } = useT();
  return <div className="p-6 text-xs text-muted">{t('explorer.loadingFile')}</div>;
}

/** Content of a non-Dispatcher tab (the Dispatcher tab only hosts the portal slot). */
export function TabContent({ tab, active }: { tab: TabRef; active: boolean }) {
  switch (tab.kind) {
    case 'routing':
      return <RoutingView />;
    case 'report':
      return <TasksView />;
    case 'insights':
      return <InsightsView />;
    case 'prompt-lab':
      return <PromptLab />;
    case 'settings':
      return <SettingsView />;
    case 'file':
      return (
        <Suspense fallback={<EditorLoading />}>
          <FileTab tab={tab} active={active} />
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

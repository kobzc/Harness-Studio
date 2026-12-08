import { Gauge } from 'lucide-react';
import { useT } from '../i18n';
import type { TabRef } from '../store/layout';
import { RoutingView } from '../views/routing';
import { TasksView } from '../views/tasks';
import { SettingsTab } from './SettingsTab';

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

/** File/diff tabs exist in the model; their editors arrive with the new Explorer (Task 7). */
function EditorPending({ tab }: { tab: TabRef }) {
  const { t } = useT();
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <p className="font-code text-xs text-fg">{tab.path ?? tab.title}</p>
        <p className="text-xs text-muted">{t('workspace.tab.editorPending')}</p>
      </div>
    </div>
  );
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
    case 'diff':
      return <EditorPending tab={tab} />;
    case 'dispatcher':
      return null;
  }
}

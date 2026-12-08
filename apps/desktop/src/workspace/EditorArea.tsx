import { useShallow } from 'zustand/react/shallow';
import { useT } from '../i18n';
import { DISPATCHER_TAB_ID, selectMountedTabIds, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { CloseDirtyTabDialog } from './CloseDirtyTabDialog';
import { DispatcherSlot } from './DispatcherHost';
import { ErrorBoundary } from './ErrorBoundary';
import { TabContent } from './TabContent';
import { TabStrip, tabPanelId } from './TabStrip';
import { Welcome } from './Welcome';

/**
 * Editor area: typed tabs. Inactive tabs stay mounted (hidden) up to the 8 most recently used;
 * the rest unmount and keep only their serializable state in the layout store.
 */
export function EditorArea({ preferencesLoaded }: { preferencesLoaded: boolean }) {
  const { t } = useT();
  const hasProject = useUiStore((s) => s.activeProjectId !== null);
  const tabs = useLayoutStore((s) => s.editor.tabs);
  const activeTabId = useLayoutStore((s) => s.editor.activeTabId);
  const dispatcherInTab = useLayoutStore((s) => s.dispatcherLocation === 'tab');
  const mounted = useLayoutStore(useShallow(selectMountedTabIds));
  const activeKind = useLayoutStore(
    (s) => s.editor.tabs.find((tab) => tab.id === s.editor.activeTabId)?.kind,
  );
  // No project: Welcome fills the editor area (Settings stays reachable). It waits for the
  // persisted active project to be read, so a project being reopened never flashes it.
  const showWelcome = preferencesLoaded && !hasProject && activeKind !== 'settings';

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-2 @container">
      {tabs.length > 0 && <TabStrip />}
      <div className="relative min-h-0 flex-1">
        {dispatcherInTab && (
          <div
            role="tabpanel"
            id={tabPanelId(DISPATCHER_TAB_ID)}
            hidden={showWelcome || activeTabId !== DISPATCHER_TAB_ID}
            className="absolute inset-0 overflow-hidden"
          >
            <DispatcherSlot location="tab" />
          </div>
        )}
        {tabs
          .filter((tab) => tab.kind !== 'dispatcher' && mounted.includes(tab.id))
          .map((tab) => (
            <div
              key={tab.id}
              role="tabpanel"
              id={tabPanelId(tab.id)}
              data-tab-panel={tab.id}
              hidden={showWelcome || tab.id !== activeTabId}
              className="absolute inset-0 overflow-auto"
            >
              <ErrorBoundary>
                <TabContent tab={tab} />
              </ErrorBoundary>
            </div>
          ))}
        {showWelcome && <Welcome />}
        <CloseDirtyTabDialog />
        {!showWelcome && activeTabId === null && (
          <div className="grid h-full place-items-center p-6 text-center">
            <div className="space-y-1">
              <p className="font-head text-sm font-semibold text-fg">{t('workspace.tabs.empty')}</p>
              <p className="text-xs text-muted">{t('workspace.tabs.emptyHint')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

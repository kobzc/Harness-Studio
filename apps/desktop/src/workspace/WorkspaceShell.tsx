import { CommandPalette } from '../components/CommandPalette';
import { useT } from '../i18n';
import {
  DEFAULT_DOCK_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DOCK_WIDTH_BOUNDS,
  SIDEBAR_WIDTH_BOUNDS,
  useLayoutStore,
} from '../store/layout';
import { useTheme } from '../theme/theme';
import { ActivityBar } from './ActivityBar';
import { AgentDockRegion } from './AgentDockRegion';
import { CloseAppDialog } from './CloseAppDialog';
import { DispatcherHost } from './DispatcherHost';
import { DispatcherPanelRegion } from './DispatcherPanel';
import { EditorArea } from './EditorArea';
import { SideBar } from './SideBar';
import { Splitter } from './Splitter';
import { StatusBar } from './StatusBar';
import { TopBar } from './TopBar';
import { useAppCloseGuard } from './useAppCloseGuard';
import { useCoreBootstrap } from './useCoreBootstrap';
import { useLayoutPersistence } from './useLayoutPersistence';
import { useProjectWatcher } from './useProjectWatcher';
import { useWorkspaceShortcuts } from './useWorkspaceShortcuts';

/**
 * Workspace shell (ADR-0014): integrated title bar (identity + search + window controls),
 * activity bar, side bar, editor area with typed tabs and the bottom panel, Agent Dock and status
 * bar (operational state). Exactly one `DispatcherHost` lives here; its content moves between the
 * Dispatcher tab, the bottom panel and the Dock.
 */
export function WorkspaceShell() {
  const { t } = useT();
  const hydrated = useCoreBootstrap();
  useLayoutPersistence(hydrated);
  useWorkspaceShortcuts();
  useAppCloseGuard();
  useProjectWatcher();
  useTheme();

  const sidebar = useLayoutStore((s) => s.sidebar);
  const dock = useLayoutStore((s) => s.dock);
  const setSidebarWidth = useLayoutStore((s) => s.setSidebarWidth);
  const setDockWidth = useLayoutStore((s) => s.setDockWidth);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-ground font-ui text-fg">
      <TopBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityBar />
        {sidebar.visible && (
          <>
            <SideBar />
            <Splitter
              label={t('workspace.sidebar.resize')}
              value={sidebar.width}
              min={SIDEBAR_WIDTH_BOUNDS.min}
              max={SIDEBAR_WIDTH_BOUNDS.max}
              defaultValue={DEFAULT_SIDEBAR_WIDTH}
              onChange={setSidebarWidth}
              region="before"
            />
          </>
        )}
        <main className="min-w-0 flex-1">
          <DispatcherPanelRegion>
            <EditorArea preferencesLoaded={hydrated} />
          </DispatcherPanelRegion>
        </main>
        {dock.visible && (
          <>
            <Splitter
              label={t('workspace.dock.resize')}
              value={dock.width}
              min={DOCK_WIDTH_BOUNDS.min}
              max={DOCK_WIDTH_BOUNDS.max}
              defaultValue={DEFAULT_DOCK_WIDTH}
              onChange={setDockWidth}
              region="after"
            />
            <AgentDockRegion />
          </>
        )}
      </div>
      <StatusBar />
      <DispatcherHost />
      <CommandPalette />
      <CloseAppDialog />
    </div>
  );
}

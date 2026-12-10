import { PanelBottom, PanelLeft, PanelRight } from 'lucide-react';
import type { ComponentType } from 'react';
import { useT } from '../i18n';
import { useLayoutStore } from '../store/layout';

export interface LayoutToggle {
  id: 'sidebar' | 'panel' | 'dock';
  label: string;
  pressed: boolean;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  toggle: () => void;
}

/**
 * The left, bottom and right panel toggles, shared by the top bar group and the gear flyout.
 * Ctrl+J follows the Dispatcher: it toggles the bottom panel while the Dispatcher lives there,
 * otherwise the Agent Dock (`useWorkspaceShortcuts`); the labels name the shortcut accordingly.
 */
export function useLayoutToggles(): LayoutToggle[] {
  const { t } = useT();
  const sidebarVisible = useLayoutStore((s) => s.sidebar.visible);
  const dockVisible = useLayoutStore((s) => s.dock.visible);
  const inPanel = useLayoutStore((s) => s.dispatcherLocation === 'panel');
  const panelVisible = useLayoutStore((s) => s.panel.visible);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const toggleDock = useLayoutStore((s) => s.toggleDock);

  return [
    {
      id: 'sidebar',
      label: t('workspace.layout.toggleSidebar'),
      pressed: sidebarVisible,
      icon: PanelLeft,
      toggle: toggleSidebar,
    },
    {
      id: 'panel',
      label: inPanel ? t('workspace.layout.togglePanel') : t('workspace.layout.panelDispatcher'),
      pressed: inPanel && panelVisible,
      icon: PanelBottom,
      toggle: togglePanel,
    },
    {
      id: 'dock',
      label: inPanel ? t('workspace.layout.toggleDockPlain') : t('workspace.layout.toggleDock'),
      pressed: dockVisible,
      icon: PanelRight,
      toggle: toggleDock,
    },
  ];
}

const ICON_BUTTON =
  'grid size-6 place-items-center rounded text-chrome-fg transition-colors hover:bg-hover hover:text-fg aria-pressed:bg-accent-soft aria-pressed:text-fg';

/** The layout group shown in the top bar when the preference asks for it. */
export function TopBarLayoutControls() {
  const { t } = useT();
  const toggles = useLayoutToggles();
  return (
    <fieldset
      aria-label={t('workspace.layout.label')}
      className="m-0 flex min-w-0 items-center gap-0.5 border-0 p-0"
    >
      {toggles.map(({ id, label, pressed, icon: Icon, toggle }) => (
        <button
          key={id}
          type="button"
          onClick={toggle}
          aria-pressed={pressed}
          aria-label={label}
          title={label}
          className={ICON_BUTTON}
        >
          <Icon className="size-[15px]" aria-hidden="true" />
        </button>
      ))}
    </fieldset>
  );
}

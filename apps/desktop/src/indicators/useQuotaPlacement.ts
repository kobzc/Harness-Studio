import type { ProviderId } from '@hs/protocol';
import { selectVisiblePanes, useLayoutStore } from '../store/layout';
import { type QuotaPlacement, selectQuotaPlacement } from './placement';

/**
 * Where each orb lives right now, from the real Agent Dock panes. In production there is no
 * session pane (the Dispatcher pane has no harness), so every orb stays at the top.
 */
export function useQuotaPlacement(): Record<ProviderId, QuotaPlacement> {
  const dockVisible = useLayoutStore((s) => s.dock.visible);
  const dockPanes = useLayoutStore((s) => s.dockPanes);
  const maximizedPaneId = useLayoutStore((s) => s.maximizedPaneId);
  const visible = selectVisiblePanes({ dockPanes });
  return selectQuotaPlacement({
    dockVisible,
    // Every pane collapsed: the dock stays on screen and each header keeps its orb.
    dockCollapsed: visible.length > 0 && visible.every((pane) => pane.collapsed),
    maximizedPaneId,
    panes: dockPanes.map((pane) => ({
      id: pane.id,
      provider: pane.provider,
      visible: !pane.hidden,
    })),
  });
}

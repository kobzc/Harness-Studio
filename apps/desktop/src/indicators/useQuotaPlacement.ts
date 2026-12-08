import type { ProviderId } from '@hs/protocol';
import { useLayoutStore } from '../store/layout';
import { type QuotaPlacement, selectQuotaPlacement } from './placement';

/**
 * Where each orb lives right now.
 * TODO(Task 9): feed the real Agent Dock panes (id, harness, visible), the collapsed flag and the
 * maximized pane. Today the only dock pane is the Dispatcher, which has no harness, so every
 * orb stays at the top.
 */
export function useQuotaPlacement(): Record<ProviderId, QuotaPlacement> {
  const dockVisible = useLayoutStore((s) => s.dock.visible);
  return selectQuotaPlacement({ dockVisible, panes: [] });
}

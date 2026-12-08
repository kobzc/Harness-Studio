import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';

export interface QuotaPlacementPane {
  id: string;
  /** Harness of the pane; `null` for panes that are not a harness session (the Dispatcher). */
  provider: ProviderId | null;
  visible: boolean;
}

export interface QuotaPlacementInput {
  dockVisible: boolean;
  /** A collapsed dock still counts as visible: the collapsed pane header keeps the orb. */
  dockCollapsed?: boolean;
  maximizedPaneId?: string | null;
  panes: readonly QuotaPlacementPane[];
}

export type QuotaPlacement = { kind: 'top' } | { kind: 'pane'; paneId: string };

/**
 * Where each harness shows its quota orb: at the top bar by default, in the header of the first
 * visible Agent Dock pane of that harness otherwise. Pure; hiding the dock sends every orb home.
 */
export function selectQuotaPlacement(
  input: QuotaPlacementInput,
): Record<ProviderId, QuotaPlacement> {
  const result = Object.fromEntries(
    PROVIDER_IDS.map((provider) => [provider, { kind: 'top' } as QuotaPlacement]),
  ) as Record<ProviderId, QuotaPlacement>;
  if (!input.dockVisible) {
    return result;
  }
  const maximized = input.maximizedPaneId ?? null;
  for (const pane of input.panes) {
    if (!pane.visible || pane.provider === null) {
      continue;
    }
    if (maximized !== null && pane.id !== maximized) {
      continue;
    }
    if (result[pane.provider].kind === 'top') {
      result[pane.provider] = { kind: 'pane', paneId: pane.id };
    }
  }
  return result;
}

import type { CapabilityKey, CapabilityRow, CapabilityState, ProviderId } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';

export const CAPABILITIES_QUERY_KEY = ['capabilities'] as const;

/** `capabilities.list` once the core is ready. Only the Direct mode pickers read it. */
export function useCapabilities() {
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery({
    queryKey: CAPABILITIES_QUERY_KEY,
    enabled: coreReady,
    queryFn: () => coreCall('capabilities.list', {}),
  });
}

/** What the core knows about one capability of one harness (never a guess). */
export interface CapabilitySummary {
  state: CapabilityState | 'no_data';
  /** The core's own note for the winning runtime (evidence text, not translated). */
  note?: string;
}

const STATE_RANK: Record<CapabilityState, number> = {
  supported: 3,
  temporarily_unavailable: 2,
  unknown: 1,
  unsupported: 0,
};

/**
 * One harness can have several runtimes; the best state among them wins (a harness is
 * "available" if any runtime supports it), carrying that runtime's note.
 */
export function summarizeCapability(
  rows: readonly CapabilityRow[] | undefined,
  provider: ProviderId,
  name: CapabilityKey,
): CapabilitySummary {
  const matching = (rows ?? []).filter((row) => row.providerId === provider && row.name === name);
  let best: CapabilityRow | undefined;
  for (const row of matching) {
    if (best === undefined || STATE_RANK[row.state] > STATE_RANK[best.state]) {
      best = row;
    }
  }
  if (best === undefined) {
    return { state: 'no_data' };
  }
  return best.note === undefined ? { state: best.state } : { state: best.state, note: best.note };
}

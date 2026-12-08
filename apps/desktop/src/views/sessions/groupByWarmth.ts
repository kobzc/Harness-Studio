import type { SessionSummary, WarmthState } from '@hs/protocol';

/** Display order: the most reusable first. "No data" is last and is never merged into "cold". */
export const WARMTH_GROUP_ORDER: readonly WarmthState[] = ['hot', 'cooling', 'cold', 'unknown'];

export interface WarmthGroup {
  state: WarmthState;
  sessions: SessionSummary[];
}

/** Groups sessions by `warmth.state` (computed by the core); empty groups are omitted. */
export function groupSessionsByWarmth(sessions: readonly SessionSummary[]): WarmthGroup[] {
  return WARMTH_GROUP_ORDER.map((state) => ({
    state,
    sessions: sessions.filter((s) => s.warmth.state === state),
  })).filter((group) => group.sessions.length > 0);
}

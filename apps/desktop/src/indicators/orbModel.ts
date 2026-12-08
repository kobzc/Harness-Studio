import { type QuotaLevel, type QuotaWindow, quotaLevel } from '@hs/protocol';
import { resolveRemainingFraction } from './formatQuota';
import type { QuotaFault } from './quotaFault';
import { groupWindowsByBucket } from './windows';

/** What a harness's orb shows. Missing data is never a number (Global Constraint 3). */
export type OrbState =
  | { kind: 'observed'; remaining: number; level: QuotaLevel; window: QuotaWindow }
  | { kind: 'unavailable'; window: QuotaWindow }
  | { kind: 'not_applicable'; window: QuotaWindow }
  | { kind: 'no_reading' }
  | { kind: 'error'; fault: QuotaFault };

/** The window the orb arc shows: the 5 h one (first bucket order), else any first window. */
export function primaryWindow(windows: readonly QuotaWindow[]): QuotaWindow | undefined {
  const ordered = groupWindowsByBucket(windows).flatMap((group) => group.items);
  return ordered.find((win) => win.window.toLowerCase() === '5h') ?? ordered[0];
}

/**
 * `windows` are the windows of one harness. A scheduler fault replaces the reading with an
 * explicit error state; a generic failed refresh keeps whatever was last read.
 */
export function deriveOrbState(
  windows: readonly QuotaWindow[],
  fault: QuotaFault | null,
): OrbState {
  if (fault === 'scheduler_unavailable') {
    return { kind: 'error', fault };
  }
  const win = primaryWindow(windows);
  if (!win) {
    return { kind: 'no_reading' };
  }
  if (win.state === 'not_applicable') {
    return { kind: 'not_applicable', window: win };
  }
  if (win.state === 'unavailable') {
    return { kind: 'unavailable', window: win };
  }
  const remaining = resolveRemainingFraction(win);
  if (remaining === null) {
    return { kind: 'unavailable', window: win };
  }
  return { kind: 'observed', remaining, level: quotaLevel(remaining), window: win };
}

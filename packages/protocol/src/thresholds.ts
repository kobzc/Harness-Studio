/**
 * Single source of the quota and context-window thresholds (ADR-0023 §6, Global Constraint 9).
 * The UI and the core import these; no loose 0.6/0.8/0.9/0.4/0.2 literals elsewhere.
 */

/** Context-window occupancy (used / window). Lower bounds are inclusive on the upper level. */
export const CONTEXT_THRESHOLDS = { attention: 0.6, near: 0.8, critical: 0.9 } as const;

/** Quota availability (remaining fraction). `>= attention` is ok; `< critical` is critical. */
export const QUOTA_THRESHOLDS = { attention: 0.4, critical: 0.2 } as const;

export type ContextLevel = 'comfortable' | 'attention' | 'near' | 'critical';
export type QuotaLevel = 'ok' | 'attention' | 'critical';

/** Level of a context occupancy fraction: exactly 0.6 is `attention`, 0.8 `near`, 0.9 `critical`. */
export function contextLevel(fraction: number): ContextLevel {
  if (fraction >= CONTEXT_THRESHOLDS.critical) {
    return 'critical';
  }
  if (fraction >= CONTEXT_THRESHOLDS.near) {
    return 'near';
  }
  if (fraction >= CONTEXT_THRESHOLDS.attention) {
    return 'attention';
  }
  return 'comfortable';
}

/** Level of a remaining-quota fraction: exactly 0.4 is `ok`, exactly 0.2 is `attention`. */
export function quotaLevel(remainingFraction: number): QuotaLevel {
  if (remainingFraction >= QUOTA_THRESHOLDS.attention) {
    return 'ok';
  }
  if (remainingFraction >= QUOTA_THRESHOLDS.critical) {
    return 'attention';
  }
  return 'critical';
}

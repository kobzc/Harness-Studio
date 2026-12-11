import {
  type PlanId,
  PlanIdSchema,
  type ProviderSlug,
  ProviderSlugSchema,
  type QuotaSnapshotValue,
  type QuotaState,
  QuotaStateSchema,
  type QuotaWindow,
  QuotaWindowSchema,
} from '@hs/protocol';
import { isWindowApplicable, type QuotaWindowName } from '../../billing/plans.js';

export const QUOTA_UNAVAILABLE_REASONS = [
  'field_missing',
  'schema_drift',
  'cli_error',
  'command_not_found',
  'auth_required',
  'timeout',
  'parse_error',
  'inbox_empty',
  'rate_limited',
  'unknown',
] as const;

export type QuotaUnavailableReason = (typeof QUOTA_UNAVAILABLE_REASONS)[number];

export type LastValidLookup = (
  providerId: ProviderSlug,
  bucket: string,
  window: string,
) => QuotaSnapshotValue | QuotaWindow | null | undefined;

export interface NormalizeQuotaWindowInput {
  providerId: ProviderSlug;
  plan: PlanId;
  bucket: string;
  window: string;
  state: QuotaState;
  usedPct?: number | null;
  remainingFraction?: number | null;
  resetsAt?: string | null;
  readAt?: string | null;
  reason?: string | null;
  source: string;
  lastValid?: QuotaSnapshotValue | QuotaWindow | null;
  rawRef?: string | null;
}

export interface UnavailableWindowSpec {
  bucket: string;
  window: string;
}

export interface BuildUnavailableWindowsOptions {
  providerId: ProviderSlug;
  plan: PlanId;
  specs: readonly UnavailableWindowSpec[];
  reason: string;
  source: string;
  readAt: string;
  rawRef?: string | null;
  lookupLastValid?: LastValidLookup;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Converts a remaining quota fraction in `[0, 1]` to a clamped `usedPct` in `[0, 100]`. */
export function remainingFractionToUsedPct(fraction: number): number {
  const clamped = clamp(fraction, 0, 1);
  return Math.round((1 - clamped) * 10_000) / 100;
}

/** Converts a `usedPct` in `[0, 100]` to a clamped `remainingFraction` in `[0, 1]`. */
export function usedPctToRemainingFraction(usedPct: number): number {
  const clamped = clamp(usedPct, 0, 100);
  return Math.round(((100 - clamped) / 100) * 1_000_000) / 1_000_000;
}

/** Maps provider window aliases into canonical `QuotaWindowName` (`5h` or `7d`) when recognized. */
export function toCanonicalQuotaWindowName(window: string): QuotaWindowName | null {
  const lowered = window.trim().toLowerCase();
  if (lowered === '5h' || lowered === 'five_hour' || lowered === 'session') {
    return '5h';
  }
  if (
    lowered === '7d' ||
    lowered === 'weekly' ||
    lowered === 'seven_day' ||
    lowered === 'weekly_all'
  ) {
    return '7d';
  }
  return null;
}

/** Returns true when `window` is explicitly listed in `PLAN_COVERAGE[plan].notApplicableWindows`. */
export function isWindowNotApplicableForPlan(plan: PlanId, window: string): boolean {
  const canonical = toCanonicalQuotaWindowName(window);
  if (canonical === null) {
    return false;
  }
  return !isWindowApplicable(plan, canonical);
}

/** Extracts a prior valid `QuotaSnapshotValue` from an observed window, chained unavailable window, or snapshot value. */
export function extractLastValid(
  prior: QuotaSnapshotValue | QuotaWindow | null | undefined,
): QuotaSnapshotValue | null {
  if (!prior) {
    return null;
  }

  if ('state' in prior) {
    if (prior.state === 'observed') {
      return {
        usedPct: prior.usedPct,
        remainingFraction: prior.remainingFraction,
        resetsAt: prior.resetsAt,
        readAt: prior.readAt,
      };
    }
    if (prior.state === 'unavailable' && prior.lastValid !== null) {
      return {
        usedPct: prior.lastValid.usedPct,
        remainingFraction: prior.lastValid.remainingFraction,
        resetsAt: prior.lastValid.resetsAt,
        readAt: prior.lastValid.readAt,
      };
    }
    return null;
  }

  if (prior.usedPct === null && prior.remainingFraction === null) {
    return null;
  }

  return {
    usedPct: prior.usedPct,
    remainingFraction: prior.remainingFraction,
    resetsAt: prior.resetsAt,
    readAt: prior.readAt,
  };
}

/** Converts Unix epoch seconds (`> 0`) to a canonical UTC ISO-8601 string, returning `null` otherwise. */
export function epochSecondsToIso(epochSeconds: unknown): string | null {
  if (!isFiniteNumber(epochSeconds) || epochSeconds <= 0) {
    return null;
  }
  const date = new Date(epochSeconds * 1000);
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) {
    return null;
  }
  return date.toISOString();
}

/**
 * Normalizes ISO-8601 strings or Unix epoch numbers into canonical UTC ISO-8601 strings.
 * Epoch zero (`1970-01-01T00:00:00Z` / `<= 0`) maps to `null` (untouched window).
 */
export function normalizeResetIso(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) || date.getTime() <= 0 ? null : date.toISOString();
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms) || ms <= 0) {
      return null;
    }
    return new Date(ms).toISOString();
  }

  return null;
}

/**
 * Normalizes and validates a `QuotaWindow` enforcing strict three-state invariants:
 * - `not_applicable` (explicit, or catalog inference without an observation): `usedPct: null`, `remainingFraction: null`, `lastValid: null`.
 * - `unavailable`: `usedPct: null`, `remainingFraction: null` (NEVER `0`), non-empty `reason`, preserved `lastValid`.
 * - `observed`: valid clamped `usedPct` & `remainingFraction` (deriving the missing half), degrading safely to
 *   `unavailable/field_missing` if both numeric readings are absent.
 */
export function normalizeQuotaWindow(input: NormalizeQuotaWindowInput): QuotaWindow {
  const providerId = ProviderSlugSchema.parse(input.providerId);
  const plan = PlanIdSchema.parse(input.plan);
  const requestedState = QuotaStateSchema.parse(input.state);
  const readAt = input.readAt ?? new Date().toISOString();
  const rawRef = input.rawRef ?? null;

  const catalogNotApplicable = isWindowNotApplicableForPlan(plan, input.window);
  const prior = extractLastValid(input.lastValid);
  if (
    requestedState === 'not_applicable' ||
    (requestedState === 'unavailable' && catalogNotApplicable && prior === null)
  ) {
    const naReason =
      requestedState === 'not_applicable' &&
      input.reason !== undefined &&
      input.reason !== null &&
      input.reason.trim().length > 0
        ? input.reason.trim()
        : 'plan_window_not_applicable';

    return QuotaWindowSchema.parse({
      providerId,
      plan,
      bucket: input.bucket,
      window: input.window,
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      readAt,
      reason: naReason,
      source: input.source,
      lastValid: null,
      rawRef: null,
    });
  }

  if (requestedState === 'unavailable') {
    const reason =
      input.reason !== undefined && input.reason !== null && input.reason.trim().length > 0
        ? input.reason.trim()
        : 'unknown';

    return QuotaWindowSchema.parse({
      providerId,
      plan,
      bucket: input.bucket,
      window: input.window,
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      readAt,
      reason,
      source: input.source,
      lastValid: prior,
      rawRef,
    });
  }

  const rawPct = isFiniteNumber(input.usedPct) ? clamp(input.usedPct, 0, 100) : null;
  const rawFraction = isFiniteNumber(input.remainingFraction)
    ? clamp(input.remainingFraction, 0, 1)
    : null;

  if (rawPct === null && rawFraction === null) {
    const fallbackReason =
      input.reason !== undefined && input.reason !== null && input.reason.trim().length > 0
        ? input.reason.trim()
        : 'field_missing';

    return QuotaWindowSchema.parse({
      providerId,
      plan,
      bucket: input.bucket,
      window: input.window,
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      readAt,
      reason: fallbackReason,
      source: input.source,
      lastValid: prior,
      rawRef,
    });
  }

  const usedPct = rawPct ?? remainingFractionToUsedPct(rawFraction as number);
  const remainingFraction = rawFraction ?? usedPctToRemainingFraction(usedPct);

  return QuotaWindowSchema.parse({
    providerId,
    plan,
    bucket: input.bucket,
    window: input.window,
    state: 'observed',
    usedPct,
    remainingFraction,
    resetsAt: input.resetsAt ?? null,
    readAt,
    reason: catalogNotApplicable ? 'plan_window_contradiction' : (input.reason ?? null),
    source: input.source,
    lastValid: null,
    rawRef,
  });
}

/** Attaches `lastValid` snapshots from `lookup` onto any `unavailable` windows missing `lastValid`. */
export function applyLastValidToWindows(
  windows: readonly QuotaWindow[],
  lookup: LastValidLookup | undefined,
): QuotaWindow[] {
  if (!lookup) {
    return [...windows];
  }

  return windows.map((window) => {
    if (window.state !== 'unavailable' || window.lastValid !== null) {
      return window;
    }
    const prior = lookup(window.providerId, window.bucket, window.window);
    const extracted = extractLastValid(prior);
    if (!extracted) {
      return window;
    }
    return normalizeQuotaWindow({
      ...window,
      lastValid: extracted,
    });
  });
}

/** Builds normalized `unavailable` (or `not_applicable` per plan) windows for failure/drift paths. */
export function buildUnavailableWindows(options: BuildUnavailableWindowsOptions): QuotaWindow[] {
  return options.specs.map((spec) =>
    normalizeQuotaWindow({
      providerId: options.providerId,
      plan: options.plan,
      bucket: spec.bucket,
      window: spec.window,
      state: 'unavailable',
      reason: options.reason,
      source: options.source,
      readAt: options.readAt,
      rawRef: options.rawRef ?? null,
      lastValid: options.lookupLastValid?.(options.providerId, spec.bucket, spec.window) ?? null,
    }),
  );
}

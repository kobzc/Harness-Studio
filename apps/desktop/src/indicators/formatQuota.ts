import {
  type PlanId,
  type QuotaSnapshotValue,
  type QuotaState,
  type QuotaWindow,
  quotaLevel,
} from '@hs/protocol';
import { createFormatters, type Locale, type MessageKey, translate } from '../i18n';

/** A retained window can carry an older plan than the latest provider observation. */
export function latestObservedPlan(windows: readonly QuotaWindow[]): PlanId | null {
  let latest: QuotaWindow | undefined;
  for (const window of windows) {
    const previousTime = latest?.readAt ?? '';
    const readAt = window.readAt ?? '';
    if (
      !latest ||
      readAt > previousTime ||
      (readAt === previousTime && window.plan === 'unknown')
    ) {
      latest = window;
    }
  }
  return latest?.plan ?? null;
}

export type QuotaTone = 'ok' | 'warn' | 'crit' | 'muted';

export interface FormatQuotaOptions {
  now?: Date | number | string;
  locale?: Locale;
}

export interface FormattedQuota {
  state: QuotaState;
  label: string;
  tone: QuotaTone;
  progressPct: number | null;
  usedPct: number | null;
  reasonCode: string | null;
  reasonLabel: string | null;
  lastValidLabel: string | null;
  resetLabel: string | null;
  rawRef: string | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function resolveTimestampMs(value?: Date | number | string | null): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveNowMs(now?: Date | number | string): number {
  return resolveTimestampMs(now) ?? Date.now();
}

function resolveSnapshotUsedPct(snapshot: QuotaSnapshotValue): number | null {
  if (typeof snapshot.usedPct === 'number' && Number.isFinite(snapshot.usedPct)) {
    return Math.round(clamp(snapshot.usedPct, 0, 100) * 10) / 10;
  }
  if (
    typeof snapshot.remainingFraction === 'number' &&
    Number.isFinite(snapshot.remainingFraction)
  ) {
    const used = (1 - clamp(snapshot.remainingFraction, 0, 1)) * 100;
    return Math.round(clamp(used, 0, 100) * 10) / 10;
  }
  return null;
}

/**
 * Remaining availability (0..1) of a snapshot, or `null` when the data carries neither field.
 * Never `0` for missing data (Global Constraint 3).
 */
export function resolveRemainingFraction(snapshot: QuotaSnapshotValue): number | null {
  if (
    typeof snapshot.remainingFraction === 'number' &&
    Number.isFinite(snapshot.remainingFraction)
  ) {
    return clamp(snapshot.remainingFraction, 0, 1);
  }
  if (typeof snapshot.usedPct === 'number' && Number.isFinite(snapshot.usedPct)) {
    return (100 - clamp(snapshot.usedPct, 0, 100)) / 100;
  }
  return null;
}

/** `Intl` relative time ("in 2 hours", "5 minutes ago") of an ISO instant; `null` if unparsable. */
export function formatRelativeInstant(
  value: string | null,
  now: Date | number | string | undefined,
  locale: Locale,
): string | null {
  const target = resolveTimestampMs(value);
  if (target === null) {
    return null;
  }
  const diffMs = target - resolveNowMs(now);
  const abs = Math.abs(diffMs);
  const { relative } = createFormatters(locale);
  if (abs < 60_000) {
    return relative(0, 'minute');
  }
  if (abs < 3_600_000) {
    return relative(Math.round(diffMs / 60_000), 'minute');
  }
  if (abs < 86_400_000) {
    return relative(Math.round(diffMs / 3_600_000), 'hour');
  }
  return relative(Math.round(diffMs / 86_400_000), 'day');
}

function formatPercentNumber(value: number, locale: Locale): string {
  const rounded = Math.round(clamp(value, 0, 100) * 10) / 10;
  return `${createFormatters(locale).number(rounded, { maximumFractionDigits: 1 })}%`;
}

const KNOWN_REASONS = new Set([
  'cli_missing',
  'command_not_found',
  'cli_error',
  'schema_drift',
  'field_missing',
  'auth_required',
  'timeout',
  'parse_error',
  'inbox_empty',
  'rate_limited',
  'window_expired',
  'plan_window_not_applicable',
  'plan_window_contradiction',
  'unknown',
]);

/** True when `reason` is a code with a catalog translation; anything else is raw detail text. */
export function isKnownQuotaReason(reason: string | null): boolean {
  return reason !== null && KNOWN_REASONS.has(reason.trim());
}

function formatReasonLabel(reason: string | null, locale: Locale): string | null {
  if (reason === null || reason.trim().length === 0) {
    return null;
  }
  const normalized = reason.trim();
  if (KNOWN_REASONS.has(normalized)) {
    return translate(locale, `quota.reason.${normalized}` as MessageKey);
  }
  return normalized;
}

function formatAgeDuration(ageMs: number, locale: Locale): string {
  const safeMs = Math.max(0, ageMs);
  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes < 1) {
    return translate(locale, 'quota.age.lessThanMinute');
  }
  if (totalMinutes < 60) {
    return translate(locale, 'quota.age.minutes', { minutes: totalMinutes });
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return translate(locale, 'quota.age.hours', { hours: totalHours });
    }
    return translate(locale, 'quota.age.hoursMinutes', {
      hours: totalHours,
      minutes: remMinutes,
    });
  }
  return translate(locale, 'quota.age.days', { days: Math.floor(totalHours / 24) });
}

function formatResetCountdown(
  resetsAt: string | null,
  nowMs: number,
  locale: Locale,
): string | null {
  const resetMs = resolveTimestampMs(resetsAt);
  if (resetMs === null) {
    return null;
  }
  const diffMs = resetMs - nowMs;
  if (diffMs <= 0) {
    return translate(locale, 'quota.reset.now');
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 1) {
    return translate(locale, 'quota.reset.lessThanMinute');
  }
  if (totalMinutes < 60) {
    return translate(locale, 'quota.reset.minutes', { minutes: totalMinutes });
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return translate(locale, 'quota.reset.hours', { hours: totalHours });
    }
    return translate(locale, 'quota.reset.hoursMinutes', {
      hours: totalHours,
      minutes: remMinutes,
    });
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (remHours === 0) {
    return translate(locale, 'quota.reset.days', { days });
  }
  return translate(locale, 'quota.reset.daysHours', { days, hours: remHours });
}

function formatLastValidLabel(
  lastValid: QuotaSnapshotValue | null,
  nowMs: number,
  locale: Locale,
): string | null {
  if (!lastValid) {
    return null;
  }
  const pct = resolveSnapshotUsedPct(lastValid);
  if (pct === null) {
    return null;
  }
  const pctLabel = formatPercentNumber(pct, locale);
  const readAtMs = resolveTimestampMs(lastValid.readAt);
  if (readAtMs === null) {
    return translate(locale, 'quota.lastReading', { pct: pctLabel });
  }
  const age = formatAgeDuration(nowMs - readAtMs, locale);
  return translate(locale, 'quota.lastReadingAged', { pct: pctLabel, age });
}

/**
 * Formats a `QuotaWindow` strictly respecting the 3-state invariant:
 * - `observed`: formatted used percentage, tone (`ok` / `warn` / `crit`), progressPct, reset countdown.
 * - `unavailable`: explicit `IndisponÃ­vel` / `Unavailable`, reason + `lastValid` + age, `progressPct: null` (NEVER `0%`).
 * - `not_applicable`: explicit `NÃ£o aplicÃ¡vel` / `Not applicable`, `progressPct: null` (NEVER `0%`).
 */
export function formatQuota(window: QuotaWindow, options: FormatQuotaOptions = {}): FormattedQuota {
  const locale: Locale = options.locale ?? 'pt-BR';
  const nowMs = resolveNowMs(options.now);

  if (window.state === 'not_applicable') {
    return {
      state: 'not_applicable',
      label: translate(locale, 'quota.notApplicable'),
      tone: 'muted',
      progressPct: null,
      usedPct: null,
      reasonCode: window.reason,
      reasonLabel: formatReasonLabel(window.reason, locale),
      lastValidLabel: null,
      resetLabel: null,
      rawRef: null,
    };
  }

  if (window.state === 'unavailable') {
    const reasonCode =
      window.reason && window.reason.trim().length > 0 ? window.reason.trim() : 'unknown';
    return {
      state: 'unavailable',
      label: translate(locale, 'quota.unavailable'),
      tone: 'muted',
      progressPct: null,
      usedPct: null,
      reasonCode,
      reasonLabel: formatReasonLabel(reasonCode, locale),
      lastValidLabel: formatLastValidLabel(window.lastValid, nowMs, locale),
      resetLabel: null,
      rawRef: window.rawRef,
    };
  }

  const usedPct = resolveSnapshotUsedPct(window);
  if (usedPct === null) {
    // Defensive degradation: never fabricate 0% when numeric data is absent.
    return {
      state: 'unavailable',
      label: translate(locale, 'quota.unavailable'),
      tone: 'muted',
      progressPct: null,
      usedPct: null,
      reasonCode: 'field_missing',
      reasonLabel: formatReasonLabel('field_missing', locale),
      lastValidLabel: formatLastValidLabel(window.lastValid, nowMs, locale),
      resetLabel: null,
      rawRef: window.rawRef,
    };
  }

  const level = quotaLevel((100 - usedPct) / 100);
  const tone: QuotaTone = level === 'critical' ? 'crit' : level === 'attention' ? 'warn' : 'ok';
  const pctStr = formatPercentNumber(usedPct, locale);

  return {
    state: 'observed',
    label: translate(locale, 'quota.used', { pct: pctStr }),
    tone,
    progressPct: usedPct,
    usedPct,
    reasonCode: window.reason,
    reasonLabel: formatReasonLabel(window.reason, locale),
    lastValidLabel: null,
    resetLabel: formatResetCountdown(window.resetsAt, nowMs, locale),
    rawRef: window.rawRef,
  };
}

/** Descriptive provider name (no vendor trademark logos). */
export function formatProviderName(providerId: string): string {
  switch (providerId) {
    case 'codex':
      return 'Codex CLI';
    case 'antigravity':
      return 'Antigravity';
    case 'claude':
      return 'Claude Code';
    default:
      return providerId;
  }
}

export function formatWindowLabel(window: string, locale: Locale = 'pt-BR'): string {
  const lowered = window.trim().toLowerCase();
  if (lowered === '5h') {
    return translate(locale, 'quota.window.5h');
  }
  if (lowered === '7d') {
    return translate(locale, 'quota.window.7d');
  }
  return window;
}

export function formatBucketLabel(
  providerId: string,
  bucket: string,
  locale: Locale = 'pt-BR',
): string {
  const trimmed = bucket.trim();
  const lowered = trimmed.toLowerCase();
  if (providerId === 'antigravity') {
    if (lowered === 'gemini' || lowered.startsWith('gemini-')) {
      return translate(locale, 'quota.bucket.geminiPool');
    }
    if (lowered === '3p' || lowered.startsWith('3p-')) {
      return translate(locale, 'quota.bucket.pool3p');
    }
  }
  return trimmed;
}

export function formatPlanLabel(plan: PlanId, locale: Locale = 'pt-BR'): string {
  if (plan === 'unknown') {
    return translate(locale, 'quota.plan.unknown');
  }
  const tier = plan.split(':')[1] ?? plan;
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

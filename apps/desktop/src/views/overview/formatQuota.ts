import type { PlanId, ProviderId, QuotaSnapshotValue, QuotaState, QuotaWindow } from '@hs/protocol';
import type { Locale } from '../../lib/i18n';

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

const REASON_LABELS: Record<Locale, Readonly<Record<string, string>>> = {
  'pt-BR': {
    cli_missing: 'CLI não encontrada',
    command_not_found: 'CLI não encontrada',
    cli_error: 'Erro na CLI',
    schema_drift: 'Formato inesperado (schema drift)',
    field_missing: 'Campo ausente na resposta',
    auth_required: 'Autenticação necessária',
    timeout: 'Tempo limite excedido',
    parse_error: 'Erro ao interpretar resposta',
    inbox_empty: 'Nenhuma leitura no inbox',
    rate_limited: 'Limite de requisições atingido',
    plan_window_not_applicable: 'Janela não se aplica a este plano',
    unknown: 'Motivo desconhecido',
  },
  en: {
    cli_missing: 'CLI not found',
    command_not_found: 'CLI not found',
    cli_error: 'CLI error',
    schema_drift: 'Unexpected format (schema drift)',
    field_missing: 'Missing field in response',
    auth_required: 'Authentication required',
    timeout: 'Request timed out',
    parse_error: 'Failed to parse response',
    inbox_empty: 'No reading in inbox',
    rate_limited: 'Rate limited',
    plan_window_not_applicable: 'Window does not apply to this plan',
    unknown: 'Unknown reason',
  },
};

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

function formatPercentNumber(value: number): string {
  const rounded = Math.round(clamp(value, 0, 100) * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function formatReasonLabel(reason: string | null, locale: Locale): string | null {
  if (reason === null || reason.trim().length === 0) {
    return null;
  }
  const normalized = reason.trim();
  const mapped = REASON_LABELS[locale][normalized];
  return mapped ?? normalized;
}

function formatAgeDuration(ageMs: number, locale: Locale): string {
  const safeMs = Math.max(0, ageMs);
  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes < 1) {
    return locale === 'pt-BR' ? 'há <1 min' : '<1 min ago';
  }
  if (totalMinutes < 60) {
    return locale === 'pt-BR' ? `há ${totalMinutes} min` : `${totalMinutes} min ago`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return locale === 'pt-BR' ? `há ${totalHours}h` : `${totalHours}h ago`;
    }
    return locale === 'pt-BR'
      ? `há ${totalHours}h ${remMinutes}min`
      : `${totalHours}h ${remMinutes}m ago`;
  }
  const days = Math.floor(totalHours / 24);
  return locale === 'pt-BR' ? `há ${days}d` : `${days}d ago`;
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
    return locale === 'pt-BR' ? 'reiniciando agora' : 'resetting now';
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 1) {
    return locale === 'pt-BR' ? 'reinicia em <1 min' : 'resets in <1 min';
  }
  if (totalMinutes < 60) {
    return locale === 'pt-BR' ? `reinicia em ${totalMinutes} min` : `resets in ${totalMinutes} min`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    if (remMinutes === 0) {
      return locale === 'pt-BR' ? `reinicia em ${totalHours}h` : `resets in ${totalHours}h`;
    }
    return locale === 'pt-BR'
      ? `reinicia em ${totalHours}h ${remMinutes}min`
      : `resets in ${totalHours}h ${remMinutes}m`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (remHours === 0) {
    return locale === 'pt-BR' ? `reinicia em ${days}d` : `resets in ${days}d`;
  }
  return locale === 'pt-BR'
    ? `reinicia em ${days}d ${remHours}h`
    : `resets in ${days}d ${remHours}h`;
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
  const prefix = locale === 'pt-BR' ? 'última leitura' : 'last reading';
  const readAtMs = resolveTimestampMs(lastValid.readAt);
  if (readAtMs === null) {
    return `${prefix}: ${formatPercentNumber(pct)}`;
  }
  const age = formatAgeDuration(nowMs - readAtMs, locale);
  return `${prefix}: ${formatPercentNumber(pct)} ${age}`;
}

/**
 * Formats a `QuotaWindow` strictly respecting the 3-state invariant:
 * - `observed`: formatted used percentage, tone (`ok` / `warn` / `crit`), progressPct, reset countdown.
 * - `unavailable`: explicit `Indisponível` / `Unavailable`, reason + `lastValid` + age, `progressPct: null` (NEVER `0%`).
 * - `not_applicable`: explicit `Não aplicável` / `Not applicable`, `progressPct: null` (NEVER `0%`).
 */
export function formatQuota(window: QuotaWindow, options: FormatQuotaOptions = {}): FormattedQuota {
  const locale: Locale = options.locale ?? 'pt-BR';
  const nowMs = resolveNowMs(options.now);

  if (window.state === 'not_applicable') {
    return {
      state: 'not_applicable',
      label: locale === 'pt-BR' ? 'Não aplicável' : 'Not applicable',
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
      label: locale === 'pt-BR' ? 'Indisponível' : 'Unavailable',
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
      label: locale === 'pt-BR' ? 'Indisponível' : 'Unavailable',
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

  const tone: QuotaTone = usedPct >= 90 ? 'crit' : usedPct >= 75 ? 'warn' : 'ok';
  const pctStr = formatPercentNumber(usedPct);

  return {
    state: 'observed',
    label: locale === 'pt-BR' ? `${pctStr} usado` : `${pctStr} used`,
    tone,
    progressPct: usedPct,
    usedPct,
    reasonCode: null,
    reasonLabel: null,
    lastValidLabel: null,
    resetLabel: formatResetCountdown(window.resetsAt, nowMs, locale),
    rawRef: window.rawRef,
  };
}

/** Descriptive provider name (no vendor trademark logos). */
export function formatProviderName(providerId: ProviderId): string {
  switch (providerId) {
    case 'codex':
      return 'Codex CLI';
    case 'antigravity':
      return 'Antigravity';
    case 'claude':
      return 'Claude Code';
  }
}

export function formatWindowLabel(window: string, locale: Locale = 'pt-BR'): string {
  const lowered = window.trim().toLowerCase();
  if (lowered === '5h') {
    return locale === 'pt-BR' ? 'Janela 5h' : '5h window';
  }
  if (lowered === '7d') {
    return locale === 'pt-BR' ? 'Janela 7d' : '7d window';
  }
  return window;
}

export function formatBucketLabel(
  providerId: ProviderId,
  bucket: string,
  locale: Locale = 'pt-BR',
): string {
  const trimmed = bucket.trim();
  const lowered = trimmed.toLowerCase();
  if (providerId === 'antigravity') {
    if (lowered === 'gemini' || lowered.startsWith('gemini-')) {
      return locale === 'pt-BR' ? 'Pool Gemini' : 'Gemini Pool';
    }
    if (lowered === '3p' || lowered.startsWith('3p-')) {
      return locale === 'pt-BR' ? 'Pool 3P' : '3P Pool';
    }
  }
  return trimmed;
}

export function formatPlanLabel(plan: PlanId, locale: Locale = 'pt-BR'): string {
  if (plan === 'unknown') {
    return locale === 'pt-BR' ? 'Plano não detectado' : 'Unknown plan';
  }
  const tier = plan.split(':')[1] ?? plan;
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

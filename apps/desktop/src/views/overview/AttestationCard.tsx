import type { AttestationRow, ProviderId } from '@hs/protocol';
import { AlertTriangle, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { formatProviderName } from './formatQuota';

export const ATTESTATION_TTL_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ATTESTATION_TTL_MS = ATTESTATION_TTL_DAYS * MS_PER_DAY;

export interface RequiredAttestationDefinition {
  readonly provider: ProviderId;
  readonly name: string;
  readonly titleKey: string;
  readonly descriptionKey: string;
}

export const REQUIRED_ATTESTATION_DEFINITIONS: readonly RequiredAttestationDefinition[] = [
  {
    provider: 'antigravity',
    name: 'ai_credit_overages_never',
    titleKey: 'overview.attestation.agyOveragesTitle',
    descriptionKey: 'overview.attestation.agyOveragesDesc',
  },
  {
    provider: 'claude',
    name: 'usage_credits_off',
    titleKey: 'overview.attestation.claudeCreditsTitle',
    descriptionKey: 'overview.attestation.claudeCreditsDesc',
  },
];

export type AttestationDisplayStatus = 'valid' | 'expired' | 'pending';

export interface EvaluatedAttestation {
  status: AttestationDisplayStatus;
  remainingDays: number | null;
  attestedAt: string | null;
}

export interface AttestationTogglePayload {
  provider: ProviderId;
  name: string;
  value: boolean;
}

export interface AttestationCardProps {
  attestations: readonly AttestationRow[];
  isLoading?: boolean;
  disabled?: boolean;
  pendingKey?: string | null;
  onToggle?: (payload: AttestationTogglePayload) => void;
  now?: Date | number | string;
}

function resolveNowMs(now?: Date | number | string): number {
  if (now === undefined) {
    return Date.now();
  }
  if (typeof now === 'number') {
    return Number.isFinite(now) ? now : Date.now();
  }
  const ms = now instanceof Date ? now.getTime() : Date.parse(now);
  return Number.isFinite(ms) ? ms : Date.now();
}

function findLatestRow(
  rows: readonly AttestationRow[],
  provider: ProviderId,
  name: string,
): AttestationRow | null {
  let latest: AttestationRow | null = null;
  let latestMs = Number.NaN;
  for (const candidate of rows) {
    if (candidate.provider !== provider || candidate.name !== name) {
      continue;
    }
    const candidateMs = Date.parse(candidate.attestedAt);
    if (
      latest === null ||
      Number.isNaN(latestMs) ||
      (!Number.isNaN(candidateMs) && candidateMs > latestMs)
    ) {
      latest = candidate;
      latestMs = candidateMs;
    }
  }
  return latest;
}

export function evaluateAttestationDisplay(
  row: AttestationRow | null,
  now?: Date | number | string,
): EvaluatedAttestation {
  if (!row?.value) {
    return {
      status: 'pending',
      remainingDays: null,
      attestedAt: row?.attestedAt ?? null,
    };
  }

  const attestedMs = Date.parse(row.attestedAt);
  if (Number.isNaN(attestedMs)) {
    return {
      status: 'expired',
      remainingDays: 0,
      attestedAt: row.attestedAt,
    };
  }

  const ageMs = resolveNowMs(now) - attestedMs;
  if (ageMs < 0 || ageMs > ATTESTATION_TTL_MS) {
    return {
      status: 'expired',
      remainingDays: 0,
      attestedAt: row.attestedAt,
    };
  }

  const remainingMs = Math.max(0, ATTESTATION_TTL_MS - ageMs);
  const remainingDays = Math.ceil(remainingMs / MS_PER_DAY);
  return {
    status: 'valid',
    remainingDays,
    attestedAt: row.attestedAt,
  };
}

export function AttestationCard({
  attestations,
  isLoading = false,
  disabled = false,
  pendingKey = null,
  onToggle,
  now,
}: AttestationCardProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  return (
    <section
      aria-labelledby="hs-attestations-heading"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <header className="flex items-start gap-2.5 border-b border-slate-800/80 pb-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" aria-hidden="true" />
        <div className="space-y-0.5">
          <h2 id="hs-attestations-heading" className="text-sm font-semibold text-slate-100">
            {t('overview.attestationsTitle')}
          </h2>
          <p className="text-xs text-slate-400">{t('overview.attestationsSubtitle')}</p>
        </div>
      </header>

      <div className="mt-3 divide-y divide-slate-800/70">
        {REQUIRED_ATTESTATION_DEFINITIONS.map((def) => {
          const row = findLatestRow(attestations, def.provider, def.name);
          const evalResult = evaluateAttestationDisplay(row, now);
          const itemKey = `${def.provider}:${def.name}`;
          const isSaving = pendingKey === itemKey;
          const nextValue = evalResult.status !== 'valid';

          const statusBadge =
            evalResult.status === 'valid' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('overview.attestation.valid')}
              </span>
            ) : evalResult.status === 'expired' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/60 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('overview.attestation.expired')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-950/60 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('overview.attestation.pending')}
              </span>
            );

          let statusDetail: string;
          if (evalResult.status === 'valid') {
            if (evalResult.remainingDays === null || evalResult.remainingDays <= 0) {
              statusDetail = t('overview.attestation.expiresToday');
            } else if (evalResult.remainingDays === 1) {
              statusDetail = `1 ${t('overview.attestation.dayRemaining')}`;
            } else {
              statusDetail = `${evalResult.remainingDays} ${t('overview.attestation.daysRemaining')}`;
            }
          } else if (evalResult.status === 'expired') {
            statusDetail = t('overview.attestation.expiredLabel');
          } else {
            statusDetail = t('overview.attestation.pendingLabel');
          }

          const actionLabel = isSaving
            ? t('overview.attestation.saving')
            : evalResult.status === 'valid'
              ? t('overview.attestation.revoke')
              : evalResult.status === 'expired'
                ? t('overview.attestation.renew')
                : t('overview.attestation.confirm');

          return (
            <div
              key={itemKey}
              data-testid={`attestation-${def.provider}-${def.name}`}
              className="flex flex-col gap-3 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-300">
                    {formatProviderName(def.provider)}
                  </span>
                  <span className="text-xs font-semibold text-slate-100">{t(def.titleKey)}</span>
                  {statusBadge}
                </div>
                <p className="text-xs text-slate-400">{t(def.descriptionKey)}</p>
                <p className="text-[11px] text-slate-500">{statusDetail}</p>
              </div>

              <div className="shrink-0">
                <button
                  type="button"
                  disabled={disabled || isLoading || isSaving}
                  onClick={() =>
                    onToggle?.({
                      provider: def.provider,
                      name: def.name,
                      value: nextValue,
                    })
                  }
                  className={
                    evalResult.status === 'valid'
                      ? 'rounded-md border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50'
                      : 'rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50'
                  }
                >
                  {actionLabel}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 rounded-md border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
        {t('overview.attestation.disclaimer')}
      </p>
    </section>
  );
}

import type { ProviderId, QuotaWindow } from '@hs/protocol';
import { AlertTriangle, FileText, Gauge, MinusCircle, RefreshCw } from 'lucide-react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import {
  formatBucketLabel,
  formatPlanLabel,
  formatProviderName,
  formatQuota,
  formatWindowLabel,
  type QuotaTone,
} from './formatQuota';

export interface QuotaCardProps {
  providerId: ProviderId;
  windows: readonly QuotaWindow[];
  isRefreshing?: boolean;
  disabled?: boolean;
  onRefresh?: (providerId: ProviderId) => void;
  now?: Date | number | string;
}

const WINDOW_SORT_RANK: Readonly<Record<string, number>> = {
  '5h': 0,
  '7d': 1,
};

function compareWindowNames(a: string, b: string): number {
  const rankA = WINDOW_SORT_RANK[a.toLowerCase()] ?? 99;
  const rankB = WINDOW_SORT_RANK[b.toLowerCase()] ?? 99;
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  return a.localeCompare(b);
}

function groupWindowsByBucket(
  windows: readonly QuotaWindow[],
): Array<{ bucket: string; items: QuotaWindow[] }> {
  const groups = new Map<string, QuotaWindow[]>();
  for (const win of windows) {
    const existing = groups.get(win.bucket);
    if (existing) {
      existing.push(win);
    } else {
      groups.set(win.bucket, [win]);
    }
  }

  return Array.from(groups.entries())
    .sort(([bucketA], [bucketB]) => {
      if (bucketA === 'gemini') return -1;
      if (bucketB === 'gemini') return 1;
      return bucketA.localeCompare(bucketB);
    })
    .map(([bucket, items]) => ({
      bucket,
      items: [...items].sort((a, b) => compareWindowNames(a.window, b.window)),
    }));
}

function getToneBarClass(tone: QuotaTone): string {
  switch (tone) {
    case 'crit':
      return 'bg-rose-500';
    case 'warn':
      return 'bg-amber-400';
    case 'ok':
      return 'bg-emerald-500';
    default:
      return 'bg-slate-600';
  }
}

function getToneTextClass(tone: QuotaTone): string {
  switch (tone) {
    case 'crit':
      return 'text-rose-300';
    case 'warn':
      return 'text-amber-300';
    case 'ok':
      return 'text-emerald-300';
    default:
      return 'text-slate-400';
  }
}

function getRawRefBasename(rawRef: string): string {
  const parts = rawRef.split(/[\\/]/);
  return parts[parts.length - 1] || rawRef;
}

export function QuotaCard({
  providerId,
  windows,
  isRefreshing = false,
  disabled = false,
  onRefresh,
  now,
}: QuotaCardProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const providerName = formatProviderName(providerId);
  const detectedPlan = windows.find((w) => w.plan !== 'unknown')?.plan ?? windows[0]?.plan ?? null;
  const bucketGroups = groupWindowsByBucket(windows);
  const showBucketHeaders =
    bucketGroups.length > 1 || (providerId === 'antigravity' && bucketGroups.length > 0);

  return (
    <article
      data-testid={`quota-card-${providerId}`}
      className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <header className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 shrink-0 text-indigo-400" aria-hidden="true" />
            <h3 className="truncate text-sm font-semibold text-slate-100">{providerName}</h3>
          </div>
          {detectedPlan && (
            <span className="inline-flex items-center rounded-md border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
              {formatPlanLabel(detectedPlan, locale)}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onRefresh?.(providerId)}
          disabled={disabled || isRefreshing}
          aria-label={`${t('overview.quotaRefreshProvider')} ${providerName}`}
          className="inline-flex items-center justify-center rounded-md border border-slate-700/80 bg-slate-950/70 p-1.5 text-slate-300 transition hover:border-indigo-500/50 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-indigo-400' : ''}`}
            aria-hidden="true"
          />
        </button>
      </header>

      <div className="mt-3 flex-1 space-y-4">
        {bucketGroups.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-3 py-4 text-center text-xs text-slate-400">
            {t('overview.quotaEmpty')}
          </p>
        ) : (
          bucketGroups.map(({ bucket, items }) => (
            <div key={bucket} className="space-y-2.5">
              {showBucketHeaders && (
                <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  {formatBucketLabel(providerId, bucket, locale)}
                </div>
              )}

              <div className="space-y-2.5">
                {items.map((win) => {
                  const formatted = formatQuota(win, { now, locale });
                  const windowLabel = formatWindowLabel(win.window, locale);

                  if (formatted.state === 'observed' && formatted.progressPct !== null) {
                    return (
                      <div
                        key={`${win.bucket}:${win.window}`}
                        className="space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-950/50 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-200">{windowLabel}</span>
                          <span
                            className={`font-mono font-semibold ${getToneTextClass(formatted.tone)}`}
                          >
                            {formatted.label}
                          </span>
                        </div>

                        <div
                          role="progressbar"
                          aria-label={`${providerName} ${windowLabel}`}
                          aria-valuenow={formatted.progressPct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
                        >
                          <div
                            className={`h-full rounded-full transition-all ${getToneBarClass(formatted.tone)}`}
                            style={{ width: `${formatted.progressPct}%` }}
                          />
                        </div>

                        {formatted.resetLabel && (
                          <div className="text-[11px] text-slate-400">{formatted.resetLabel}</div>
                        )}
                      </div>
                    );
                  }

                  if (formatted.state === 'not_applicable') {
                    return (
                      <div
                        key={`${win.bucket}:${win.window}`}
                        className="space-y-1 rounded-lg border border-slate-800/70 bg-slate-950/40 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-300">{windowLabel}</span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                            <MinusCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            {formatted.label}
                          </span>
                        </div>
                        {formatted.reasonLabel && (
                          <div className="text-[11px] text-slate-500">{formatted.reasonLabel}</div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`${win.bucket}:${win.window}`}
                      className="space-y-1.5 rounded-lg border border-amber-500/25 bg-amber-950/20 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-200">{windowLabel}</span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-950/60 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {formatted.label}
                        </span>
                      </div>

                      {formatted.reasonLabel && (
                        <div className="text-[11px] text-amber-200/80">{formatted.reasonLabel}</div>
                      )}

                      {formatted.lastValidLabel && (
                        <div className="text-[11px] text-slate-400">{formatted.lastValidLabel}</div>
                      )}

                      {formatted.rawRef && (
                        <div
                          title={formatted.rawRef}
                          className="inline-flex max-w-full items-center gap-1 rounded border border-slate-700/80 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                        >
                          <FileText
                            className="h-3 w-3 shrink-0 text-slate-500"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {t('overview.quotaRawRef')}: {getRawRefBasename(formatted.rawRef)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </article>
  );
}

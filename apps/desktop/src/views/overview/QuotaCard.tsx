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
      return 'bg-crit';
    case 'warn':
      return 'bg-warn';
    case 'ok':
      return 'bg-ok';
    default:
      return 'bg-line-strong';
  }
}

function getToneTextClass(tone: QuotaTone): string {
  switch (tone) {
    case 'crit':
      return 'text-crit';
    case 'warn':
      return 'text-warn';
    case 'ok':
      return 'text-ok';
    default:
      return 'text-muted';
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
      className="flex flex-col rounded-xl border border-line bg-panel/70 p-4"
    >
      <header className="flex items-start justify-between gap-2 border-b border-line/80 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <h3 className="truncate text-sm font-semibold text-fg">{providerName}</h3>
          </div>
          {detectedPlan && (
            <span className="inline-flex items-center rounded-md border border-line-strong/80 bg-ground/80 px-2 py-0.5 text-[11px] font-medium text-fg">
              {formatPlanLabel(detectedPlan, locale)}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onRefresh?.(providerId)}
          disabled={disabled || isRefreshing}
          aria-label={`${t('overview.quotaRefreshProvider')} ${providerName}`}
          className="inline-flex items-center justify-center rounded-md border border-line-strong/80 bg-ground/70 p-1.5 text-muted transition hover:border-accent/50 hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-accent' : ''}`}
            aria-hidden="true"
          />
        </button>
      </header>

      <div className="mt-3 flex-1 space-y-4">
        {bucketGroups.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line bg-ground/40 px-3 py-4 text-center text-xs text-muted">
            {t('overview.quotaEmpty')}
          </p>
        ) : (
          bucketGroups.map(({ bucket, items }) => (
            <div key={bucket} className="space-y-2.5">
              {showBucketHeaders && (
                <div className="text-[11px] font-semibold tracking-wide text-muted uppercase">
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
                        className="space-y-1.5 rounded-lg border border-line/80 bg-ground/50 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-fg">{windowLabel}</span>
                          <span
                            className={`font-code font-semibold ${getToneTextClass(formatted.tone)}`}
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
                          className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
                        >
                          <div
                            className={`h-full rounded-full transition-all ${getToneBarClass(formatted.tone)}`}
                            style={{ width: `${formatted.progressPct}%` }}
                          />
                        </div>

                        {formatted.resetLabel && (
                          <div className="text-[11px] text-muted">{formatted.resetLabel}</div>
                        )}
                      </div>
                    );
                  }

                  if (formatted.state === 'not_applicable') {
                    return (
                      <div
                        key={`${win.bucket}:${win.window}`}
                        className="space-y-1 rounded-lg border border-line/70 bg-ground/40 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-fg">{windowLabel}</span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-line-strong/80 bg-panel px-2 py-0.5 text-[11px] font-medium text-muted">
                            <MinusCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            {formatted.label}
                          </span>
                        </div>
                        {formatted.reasonLabel && (
                          <div className="text-[11px] text-subtle">{formatted.reasonLabel}</div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`${win.bucket}:${win.window}`}
                      className="space-y-1.5 rounded-lg border border-warn/25 bg-warn/10 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-fg">{windowLabel}</span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/15 px-2 py-0.5 text-[11px] font-medium text-warn">
                          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {formatted.label}
                        </span>
                      </div>

                      {formatted.reasonLabel && (
                        <div className="text-[11px] text-muted">{formatted.reasonLabel}</div>
                      )}

                      {formatted.lastValidLabel && (
                        <div className="text-[11px] text-muted">{formatted.lastValidLabel}</div>
                      )}

                      {formatted.rawRef && (
                        <div
                          title={formatted.rawRef}
                          className="inline-flex max-w-full items-center gap-1 rounded border border-line-strong/80 bg-ground/70 px-1.5 py-0.5 font-code text-[10px] text-muted"
                        >
                          <FileText className="h-3 w-3 shrink-0 text-subtle" aria-hidden="true" />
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

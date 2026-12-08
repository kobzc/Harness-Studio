import type { ProviderId, QuotaWindow } from '@hs/protocol';
import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { type UseT, useT } from '../i18n';
import {
  formatBucketLabel,
  formatPlanLabel,
  formatProviderName,
  formatQuota,
  formatRelativeInstant,
  formatWindowLabel,
  isKnownQuotaReason,
  resolveRemainingFraction,
} from './formatQuota';
import type { QuotaFault } from './quotaFault';
import { groupWindowsByBucket } from './windows';

export interface QuotaTooltipProps {
  provider: ProviderId;
  windows: readonly QuotaWindow[];
  fault: QuotaFault | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenInsights?: () => void;
  /** Extra line under the header (ghost marker note, "shared by the harness"). */
  note?: ReactNode;
  now?: Date | number | string;
}

function reasonText(win: QuotaWindow, t: UseT['t'], translated: string | null): string | null {
  if (translated === null) {
    return null;
  }
  return isKnownQuotaReason(win.reason)
    ? translated
    : t('indicators.quota.detail', { detail: translated });
}

function WindowRow({
  win,
  showBucket,
  now,
}: {
  win: QuotaWindow;
  showBucket: boolean;
  now?: Date | number | string;
}) {
  const { t, fmt, locale } = useT();
  const formatted = formatQuota(win, { now, locale });
  const label = formatWindowLabel(win.window, locale);
  const title = showBucket
    ? `${formatBucketLabel(win.providerId, win.bucket, locale)} · ${label}`
    : label;
  const remaining = formatted.state === 'observed' ? resolveRemainingFraction(win) : null;
  const resets = formatRelativeInstant(win.resetsAt, now, locale);
  const readAt = formatRelativeInstant(win.readAt, now, locale);
  const reason = reasonText(win, t, formatted.reasonLabel);

  return (
    <li
      data-testid={`quota-window-${win.bucket}-${win.window}`}
      data-window-state={formatted.state}
      className="space-y-0.5 py-1.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-fg">{title}</span>
        {remaining !== null ? (
          <span className="font-code font-semibold text-fg">
            {t('indicators.quota.remaining', {
              pct: fmt.percent(remaining, { maximumFractionDigits: 0 }),
            })}
          </span>
        ) : (
          <span className="text-muted">{formatted.label}</span>
        )}
      </div>
      {reason && <div className="text-muted">{reason}</div>}
      {formatted.state === 'unavailable' && formatted.lastValidLabel && (
        <div className="text-muted">{formatted.lastValidLabel}</div>
      )}
      {resets && formatted.state === 'observed' && (
        <div className="text-muted">{t('indicators.quota.resets', { when: resets })}</div>
      )}
      <div className="text-[11px] text-subtle">
        {t('indicators.quota.source', { source: win.source })}
        {readAt ? ` · ${t('indicators.quota.readAt', { when: readAt })}` : ''}
      </div>
    </li>
  );
}

/** Tooltip body shared by the top-bar orbs and the pane-header orb. */
export function QuotaTooltip({
  provider,
  windows,
  fault,
  isRefreshing,
  onRefresh,
  onOpenInsights,
  note,
  now,
}: QuotaTooltipProps) {
  const { t, locale } = useT();
  const groups = groupWindowsByBucket(windows);
  const showBuckets = groups.length > 1;
  const plan = windows.find((w) => w.plan !== 'unknown')?.plan ?? windows[0]?.plan ?? null;

  return (
    <div className="space-y-1 p-3">
      <div className="flex items-center gap-2">
        <span className="font-head text-[13px] font-semibold text-fg">
          {formatProviderName(provider)}
        </span>
        {plan && <span className="text-subtle">{formatPlanLabel(plan, locale)}</span>}
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (!isRefreshing) {
              onRefresh();
            }
          }}
          aria-disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 rounded border border-line-strong/80 bg-surface px-2 py-1 text-muted transition-colors hover:border-accent/50 hover:text-fg aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          <RefreshCw
            className={`size-3 ${isRefreshing ? 'animate-spin text-accent' : ''}`}
            aria-hidden="true"
          />
          {isRefreshing ? t('indicators.quota.refreshing') : t('indicators.quota.refresh')}
        </button>
        {onOpenInsights && (
          <button
            type="button"
            onClick={onOpenInsights}
            className="rounded border border-line-strong/80 bg-surface px-2 py-1 text-muted transition-colors hover:border-accent/50 hover:text-fg"
          >
            {t('indicators.quota.openInsights')}
          </button>
        )}
      </div>
      {note && <p className="rounded bg-hover px-2 py-1 text-muted">{note}</p>}
      {fault && (
        <p role="alert" className="rounded border border-crit/40 bg-crit-soft px-2 py-1 text-fg">
          {fault === 'scheduler_unavailable'
            ? t('indicators.quota.errorSchedulerUnavailable')
            : t('indicators.quota.errorGeneric')}
        </p>
      )}
      {groups.length === 0 ? (
        <p className="py-1.5 text-muted">{t('indicators.quota.noReadingBody')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {groups.flatMap((group) =>
            group.items.map((win) => (
              <WindowRow
                key={`${win.bucket}:${win.window}`}
                win={win}
                showBucket={showBuckets}
                now={now}
              />
            )),
          )}
        </ul>
      )}
    </div>
  );
}

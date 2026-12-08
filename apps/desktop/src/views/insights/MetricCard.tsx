import type { MetricState } from '@hs/protocol';
import { CircleSlash, Hourglass } from 'lucide-react';
import type { ReactNode } from 'react';
import { type MessageKey, useT } from '../../i18n';

const KNOWN_REASONS = [
  'no_quota_reading',
  'no_script_runs',
  'sessions_not_available',
  'zero_cota_not_recorded',
] as const;

/** Translated reason of an `unavailable` metric; an unknown code is shown as a code, never guessed. */
export function useReasonText() {
  const { t } = useT();
  return (reason: string): string =>
    (KNOWN_REASONS as readonly string[]).includes(reason)
      ? t(`insights.reason.${reason}` as MessageKey)
      : t('insights.reason.unknown', { code: reason });
}

/** The body of a metric that has no value: label, reason and (when the contract has it) the phase. */
export function UnavailableBody({
  metric,
}: {
  metric: Extract<MetricState<unknown>, { state: 'unavailable' }>;
}) {
  const { t } = useT();
  const reasonText = useReasonText();
  return (
    <div className="space-y-1">
      <p
        data-testid="metric-unavailable-label"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted"
      >
        <Hourglass className="size-3 shrink-0" aria-hidden="true" />
        {metric.phase === undefined
          ? t('insights.metric.unavailable')
          : t('workspace.unavailable', { version: metric.phase })}
      </p>
      <p className="text-[11px] text-subtle">{reasonText(metric.reason)}</p>
    </div>
  );
}

export interface MetricCardProps<T> {
  title: string;
  /** `undefined` while the call is pending. */
  metric: MetricState<T> | undefined;
  /** The call itself failed: say so, never show a stale or default value. */
  isError?: boolean;
  /** Renders the value of an `available` metric. */
  render: (value: T) => ReactNode;
  /** Renders the unavailable body as an empty chart frame. */
  chart?: boolean;
  className?: string;
}

/** A card for one `MetricState` (ADR-0023 §1): available, insufficient or unavailable. */
export function MetricCard<T>({
  title,
  metric,
  isError = false,
  render,
  chart = false,
  className = '',
}: MetricCardProps<T>) {
  const { t, fmt } = useT();
  const state = isError ? 'error' : (metric?.state ?? 'loading');

  let body: ReactNode;
  if (isError) {
    body = (
      <p role="alert" className="text-xs text-crit">
        {t('insights.error')}
      </p>
    );
  } else if (!metric) {
    body = <p className="text-xs text-muted">{t('insights.loading')}</p>;
  } else if (metric.state === 'available') {
    body = (
      <div className="space-y-1">
        <div data-metric-value className="font-code text-lg font-semibold text-fg">
          {render(metric.value)}
        </div>
        <p className="text-[11px] text-subtle">
          {t('insights.metric.sourceLabel', { source: metric.source })}
          {' · '}
          <time data-testid="metric-time" dateTime={metric.at}>
            {fmt.date(metric.at, { dateStyle: 'short', timeStyle: 'short' })}
          </time>
        </p>
      </div>
    );
  } else if (metric.state === 'insufficient') {
    body = (
      <div className="space-y-1">
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-warn">
          <CircleSlash className="size-3 shrink-0" aria-hidden="true" />
          {t('insights.metric.insufficient', { have: metric.have, need: metric.need })}
        </p>
        <p className="text-[11px] text-subtle">
          {t('insights.metric.sourceLabel', { source: metric.source })}
        </p>
      </div>
    );
  } else {
    body = <UnavailableBody metric={metric} />;
  }

  const framed = chart && (metric === undefined || metric.state !== 'available');
  return (
    <section
      data-metric-state={state}
      aria-busy={state === 'loading'}
      className={`flex flex-col gap-2 rounded-xl border border-line bg-panel/70 p-4 ${className}`}
    >
      <h3 className="font-head text-xs font-semibold tracking-wide text-muted uppercase">
        {title}
      </h3>
      {framed ? (
        <div
          role="img"
          aria-label={t('insights.chart.frame', { title })}
          className="grid h-32 place-items-center rounded-lg border border-dashed border-line bg-surface-2 p-3"
        >
          {body}
        </div>
      ) : (
        body
      )}
    </section>
  );
}

import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { QuotaCard } from '../../indicators/QuotaCard';
import { useQuota, useQuotaRefresh } from '../../indicators/useQuota';
import { useUiStore } from '../../store/ui';
import { ContextResources } from '../runs/ContextResources';
import { ProviderConnections } from '../runs/ProviderConnections';
import { RecentRuns } from '../runs/RecentRuns';
import { MethodologyNote } from './MethodologyNote';
import { MetricCard } from './MetricCard';
import { SavingsSources } from './SavingsSources';
import { SpendChart } from './SpendChart';
import { useInsight } from './useInsights';

/**
 * Insights tab (ADR-0023). Quota is read from the real quota windows; every other card renders a
 * `MetricState` as the core answered it. A metric without a source is shown as unavailable with
 * its reason and phase, never as a number.
 */
export function InsightsView() {
  const { t, fmt } = useT();
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const quota = useQuota();
  const { refresh, isRefreshing } = useQuotaRefresh();
  const summary = useInsight('insights.summary');
  const spendByDay = useInsight('insights.spendByDay');
  const routing = useInsight('insights.routingComparison');
  const cache = useInsight('insights.cache');
  const operations = useInsight('insights.operations');
  const models = useInsight('insights.models');
  const lastTask = useInsight('insights.lastTask');

  const usd = (value: number) => fmt.number(value, { style: 'currency', currency: 'USD' });
  const ratio = (value: number) => fmt.percent(value, { maximumFractionDigits: 0 });
  const count = (value: number) => fmt.number(value);
  const tokens = (value: number) => fmt.number(value, { notation: 'compact' });

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <header className="space-y-1">
        <h2 className="font-head text-base font-semibold text-fg">{t('insights.title')}</h2>
        <p className="text-xs text-muted">{t('insights.intro')}</p>
      </header>

      <section aria-labelledby="hs-insights-quota" className="space-y-3">
        <h3
          id="hs-insights-quota"
          className="font-head text-xs font-semibold tracking-wide text-muted uppercase"
        >
          {t('insights.section.quota')}
        </h3>
        <div className="grid gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
          {PROVIDER_IDS.map((providerId) => (
            <QuotaCard
              key={providerId}
              providerId={providerId}
              windows={(quota.data ?? []).filter((w) => w.providerId === providerId)}
              isRefreshing={isRefreshing}
              onRefresh={(id: ProviderId) => void refresh(id)}
            />
          ))}
        </div>
      </section>

      <ProviderConnections compact />
      {activeProjectId && (
        <ContextResources key={activeProjectId} projectId={activeProjectId} inventory />
      )}
      <RecentRuns />

      <section aria-labelledby="hs-insights-indicators" className="space-y-3">
        <h3
          id="hs-insights-indicators"
          className="font-head text-xs font-semibold tracking-wide text-muted uppercase"
        >
          {t('insights.section.indicators')}
        </h3>
        <div className="grid gap-3 md:grid-cols-3">
          {PROVIDER_IDS.map((providerId) => (
            <MetricCard
              key={providerId}
              title={t('insights.kpi.quota', { harness: formatProviderName(providerId) })}
              metric={summary.data?.quota[providerId]}
              isError={summary.isError}
              render={(v) =>
                t('insights.quota.value', {
                  pct: ratio(v.remainingFraction),
                  window: v.window,
                })
              }
            />
          ))}
          <MetricCard
            title={t('insights.kpi.spend')}
            metric={summary.data?.spend}
            isError={summary.isError}
            render={usd}
          />
          <MetricCard
            title={t('insights.kpi.savings')}
            metric={summary.data?.savings}
            isError={summary.isError}
            render={usd}
          />
          <MetricCard
            title={t('insights.kpi.cacheHit')}
            metric={summary.data?.cacheHitRatio}
            isError={summary.isError}
            render={ratio}
          />
        </div>
      </section>

      <MetricCard
        chart
        title={t('insights.section.spend')}
        metric={spendByDay.data?.days}
        isError={spendByDay.isError}
        render={(days) => <SpendChart days={days} />}
      />

      <div className="grid gap-3 md:grid-cols-2">
        <MetricCard
          title={t('insights.section.routing')}
          metric={routing.data?.comparison}
          isError={routing.isError}
          render={(v) =>
            t('insights.routing.value', { routed: usd(v.routedUsd), manual: usd(v.manualUsd) })
          }
        />
        <MetricCard
          title={t('insights.section.savings')}
          metric={routing.data?.savingsBySource}
          isError={routing.isError}
          render={(entries) => (
            <SavingsSources entries={entries} title={t('insights.section.savings')} />
          )}
        />
      </div>

      <section aria-labelledby="hs-insights-cache" className="space-y-3">
        <h3
          id="hs-insights-cache"
          className="font-head text-xs font-semibold tracking-wide text-muted uppercase"
        >
          {t('insights.section.cache')}
        </h3>
        <div className="grid gap-3 md:grid-cols-4">
          <MetricCard
            title={t('insights.cache.read')}
            metric={cache.data?.cacheReadTokens}
            isError={cache.isError}
            render={tokens}
          />
          <MetricCard
            title={t('insights.cache.write')}
            metric={cache.data?.cacheWriteTokens}
            isError={cache.isError}
            render={tokens}
          />
          <MetricCard
            title={t('insights.cache.resumed')}
            metric={cache.data?.resumedDispatches}
            isError={cache.isError}
            render={count}
          />
          <MetricCard
            title={t('insights.cache.savings')}
            metric={cache.data?.cacheSavings}
            isError={cache.isError}
            render={usd}
          />
        </div>
      </section>

      <section aria-labelledby="hs-insights-ops" className="space-y-3">
        <h3
          id="hs-insights-ops"
          className="font-head text-xs font-semibold tracking-wide text-muted uppercase"
        >
          {t('insights.section.operations')}
        </h3>
        <div className="grid gap-3 md:grid-cols-4">
          <MetricCard
            title={t('insights.ops.scriptRuns')}
            metric={operations.data?.scriptRuns}
            isError={operations.isError}
            render={count}
          />
          <MetricCard
            title={t('insights.ops.zeroCota')}
            metric={operations.data?.zeroCotaAnswers}
            isError={operations.isError}
            render={count}
          />
          <MetricCard
            title={t('insights.section.models')}
            metric={models.data?.usage}
            isError={models.isError}
            render={(usage) => (
              <ul className="space-y-0.5 text-xs">
                {usage.map((m) => (
                  <li key={`${m.provider}:${m.model}`}>
                    {m.model} · {tokens(m.tokens)}
                  </li>
                ))}
              </ul>
            )}
          />
          <MetricCard
            title={t('insights.section.lastTask')}
            metric={lastTask.data?.task}
            isError={lastTask.isError}
            render={(task) => (
              <span className="text-sm">
                {task.title}
                {task.costUsd !== null && ` · ${usd(task.costUsd)}`}
              </span>
            )}
          />
        </div>
      </section>

      <MethodologyNote />
    </div>
  );
}

export default InsightsView;

import { Info } from 'lucide-react';
import { useT } from '../../i18n';

/** ADR-0023 §2-4: how cost and savings are computed, and what "estimated/demonstrated" mean. */
export function MethodologyNote() {
  const { t } = useT();
  return (
    <section
      aria-labelledby="hs-insights-method"
      className="space-y-2 rounded-xl border border-line bg-surface-2 p-4 text-xs text-muted"
    >
      <h3
        id="hs-insights-method"
        className="flex items-center gap-1.5 font-head text-xs font-semibold tracking-wide text-fg uppercase"
      >
        <Info className="size-3.5" aria-hidden="true" />
        {t('insights.method.title')}
      </h3>
      <p>{t('insights.method.cost')}</p>
      <p>{t('insights.method.savings')}</p>
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="rounded bg-warn-soft px-1.5 py-px text-[11px] font-medium text-fg">
          {t('insights.badge.estimated')}
        </span>
        <span className="rounded bg-ok-soft px-1.5 py-px text-[11px] font-medium text-fg">
          {t('insights.badge.demonstrated')}
        </span>
        <span>{t('insights.method.badges')}</span>
      </p>
    </section>
  );
}

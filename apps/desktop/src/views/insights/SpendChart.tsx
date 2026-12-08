import { PROVIDER_IDS, type SpendDay } from '@hs/protocol';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { seriesColor } from './seriesColor';

/** Stacked bars of the equivalent API cost per day. Only rendered with a real `available` series. */
export function SpendChart({ days }: { days: readonly SpendDay[] }) {
  const { fmt } = useT();
  const usd = (value: number) => fmt.number(value, { style: 'currency', currency: 'USD' });
  const totals = days.map((day) =>
    PROVIDER_IDS.reduce((sum, p) => sum + (day.byProvider[p] ?? 0), 0),
  );
  const max = Math.max(...totals, Number.MIN_VALUE);
  return (
    <div className="space-y-2">
      <div className="flex h-32 items-end gap-2">
        {days.map((day, index) => (
          <div
            key={day.date}
            className="flex h-full min-w-0 flex-1 flex-col justify-end gap-px"
            title={`${day.date}: ${usd(totals[index] ?? 0)}`}
          >
            {PROVIDER_IDS.map((provider) => {
              const cost = day.byProvider[provider] ?? 0;
              return cost > 0 ? (
                <span
                  key={provider}
                  data-series={provider}
                  title={`${formatProviderName(provider)}: ${usd(cost)}`}
                  className="block w-full rounded-sm"
                  style={{ height: `${(cost / max) * 100}%`, background: seriesColor(provider) }}
                />
              ) : null;
            })}
          </div>
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        {PROVIDER_IDS.map((provider) => (
          <li key={provider} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ background: seriesColor(provider) }}
            />
            {formatProviderName(provider)}
          </li>
        ))}
      </ul>
    </div>
  );
}

import type { SavingsBadge, SavingsSourceEntry } from '@hs/protocol';
import { useT } from '../../i18n';

function badgeClass(badge: SavingsBadge): string {
  return badge === 'demonstrated' ? 'bg-ok-soft text-fg' : 'bg-warn-soft text-fg';
}

/** Savings attributed to a single origin each (ADR-0023 §3), each with its estimated/demonstrated badge. */
export function SavingsSources({
  entries,
  title,
}: {
  entries: readonly SavingsSourceEntry[];
  title: string;
}) {
  const { t, fmt } = useT();
  const max = Math.max(...entries.map((e) => e.usd), Number.MIN_VALUE);
  return (
    <ul aria-label={title} className="space-y-2.5">
      {entries.map((entry) => (
        <li key={entry.origin}>
          <div className="flex items-baseline justify-between text-xs">
            <span>{t(`insights.origin.${entry.origin}`)}</span>
            <span className="font-code">
              {fmt.number(entry.usd, { style: 'currency', currency: 'USD' })}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-hover">
            <div
              className="h-full rounded-full bg-ok"
              style={{ width: `${(entry.usd / max) * 100}%` }}
            />
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-subtle">
            <span className={`rounded px-1.5 py-px font-medium ${badgeClass(entry.badge)}`}>
              {t(`insights.badge.${entry.badge}`)}
            </span>
            {t('insights.badge.sample', { n: entry.sampleSize })}
          </div>
        </li>
      ))}
    </ul>
  );
}

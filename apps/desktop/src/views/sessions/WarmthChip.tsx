import type { SessionWarmth, WarmthState } from '@hs/protocol';
import { CircleDashed, Flame, Hourglass, type LucideIcon, Snowflake } from 'lucide-react';
import { useT } from '../../i18n';

const HEAT: Record<WarmthState, { icon: LucideIcon; tone: string }> = {
  hot: { icon: Flame, tone: 'text-warn' },
  cooling: { icon: Hourglass, tone: 'text-info' },
  cold: { icon: Snowflake, tone: 'text-muted' },
  unknown: { icon: CircleDashed, tone: 'text-subtle' },
};

/**
 * Cache temperature chip: icon plus label, never color alone. A heuristic estimate carries "≈";
 * without telemetry the chip says "no data", not "cold" (ADR-0021 §6).
 */
export function WarmthChip({
  warmth,
}: {
  warmth: Pick<SessionWarmth, 'state' | 'source'> & { ttlRemainingSec?: number | null };
}) {
  const { t } = useT();
  const { icon: Icon, tone } = HEAT[warmth.state];
  const approximate = warmth.source === 'estimated_heuristic' && warmth.state !== 'unknown';
  const label = t(`sessions.heat.${warmth.state}`);
  return (
    <span
      role="img"
      data-heat={warmth.state}
      aria-label={t('sessions.heat.label', {
        state: label,
        source: t(`sessions.source.${warmth.source}`),
      })}
      className={`inline-flex shrink-0 items-center gap-1 text-[11px] font-medium ${tone}`}
    >
      <Icon className="size-3" aria-hidden="true" />
      <span aria-hidden="true">
        {label}
        {approximate ? ' ≈' : ''}
        {warmth.ttlRemainingSec != null ? ` ${warmth.ttlRemainingSec} s` : ''}
      </span>
    </span>
  );
}

import { type ContextLevel, contextLevel } from '@hs/protocol';
import { useT } from '../i18n';

const LEVEL_COLOR: Record<ContextLevel, string> = {
  comfortable: 'var(--ok)',
  attention: 'var(--warn)',
  near: 'color-mix(in srgb, var(--warn) 40%, var(--crit))',
  critical: 'var(--crit)',
};

export interface ContextRingProps {
  /** Tokens in the session's context; `null`/`undefined` = no session or no reading (never 0). */
  usedTokens?: number | null;
  /** The model's context window in tokens; `null`/`undefined` = unknown (capabilities carry none yet). */
  windowTokens?: number | null;
  size?: number;
}

function isCount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Context-window occupancy of one session: levels 60/80/90% from `contextLevel`. */
export function ContextRing({ usedTokens, windowTokens, size = 18 }: ContextRingProps) {
  const { t, fmt } = useT();
  const stroke = 2.5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const compact = (n: number) => fmt.number(n, { notation: 'compact', maximumFractionDigits: 1 });

  let status: 'no_reading' | 'unknown_window' | 'observed';
  let fraction: number | null = null;
  if (!isCount(usedTokens)) {
    status = 'no_reading';
  } else if (!isCount(windowTokens) || windowTokens === 0) {
    status = 'unknown_window';
  } else {
    status = 'observed';
    fraction = usedTokens / windowTokens;
  }
  const level = fraction === null ? null : contextLevel(fraction);

  const text =
    status === 'no_reading'
      ? t('indicators.context.noReading')
      : status === 'unknown_window'
        ? t('indicators.context.unknownWindow')
        : fmt.percent(fraction ?? 0, { maximumFractionDigits: 0 });
  const label =
    status === 'no_reading'
      ? t('indicators.context.labelNoReading')
      : status === 'unknown_window'
        ? t('indicators.context.labelUnknownWindow', { used: compact(usedTokens as number) })
        : t('indicators.context.label', {
            pct: text,
            level: t(`indicators.context.level.${level as ContextLevel}`),
          });
  const title =
    status === 'observed'
      ? t('indicators.context.tokens', {
          used: compact(usedTokens as number),
          window: compact(windowTokens as number),
        })
      : label;
  const color = level === null ? 'var(--subtle)' : LEVEL_COLOR[level];

  return (
    <span
      role="img"
      aria-label={label}
      title={title}
      data-testid="context-ring"
      data-context-state={status}
      data-level={level ?? undefined}
      className={`hs-ctx ${level === 'critical' ? 'hs-ctx-critical' : ''}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth={stroke}
          strokeDasharray={status === 'observed' ? undefined : '2 2.4'}
        />
        {fraction !== null && (
          <circle
            className="hs-ctx-arc"
            data-testid="context-arc"
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${Math.min(1, fraction) * circumference} ${circumference}`}
            transform={`rotate(-90 ${center} ${center})`}
            style={{
              transition: 'stroke-dasharray 400ms cubic-bezier(0.16, 1, 0.3, 1), stroke 200ms',
            }}
          />
        )}
      </svg>
      <span style={{ color: level === null || level === 'comfortable' ? undefined : color }}>
        {text}
      </span>
    </span>
  );
}

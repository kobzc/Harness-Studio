import type { ProviderId, QuotaWindow } from '@hs/protocol';
import { type ReactNode, useEffect, useId } from 'react';
import { type MessageKey, type UseT, useT } from '../i18n';
import { singletonTab, useLayoutStore } from '../store/layout';
import { markFirstUsefulData } from './firstUsefulData';
import {
  formatProviderName,
  formatRelativeInstant,
  formatWindowLabel,
  isKnownQuotaReason,
} from './formatQuota';
import { HoverCard } from './HoverCard';
import { deriveOrbState, type OrbState } from './orbModel';
import { QuotaTooltip } from './QuotaTooltip';
import type { QuotaFault } from './quotaFault';
import { useQuota, useQuotaFault, useQuotaRefresh } from './useQuota';

/** CSS color of each harness identity (tokens, theme-aware). */
export const HARNESS_COLOR: Record<ProviderId, string> = {
  codex: 'var(--codex)',
  antigravity: 'var(--antigravity)',
  claude: 'var(--claude)',
};

const HEALTH_COLOR = {
  ok: 'var(--ok)',
  attention: 'var(--warn)',
  critical: 'var(--crit)',
} as const;

/**
 * Circle: core in the harness color, arc = remaining 5 h quota in the health color. Without a
 * reading the track is dashed and the core hollow; an error state uses a dashed critical track.
 */
export function Orb({
  provider,
  state,
  size = 14,
}: {
  provider: ProviderId;
  state: OrbState;
  size?: number;
}) {
  const stroke = 2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const observed = state.kind === 'observed';
  const color = HARNESS_COLOR[provider];
  const track = state.kind === 'error' ? 'var(--crit)' : 'var(--line-strong)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke={track}
        strokeWidth={stroke}
        strokeDasharray={observed ? undefined : '2 2.4'}
      />
      {state.kind === 'observed' && (
        <circle
          data-testid="orb-arc"
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={HEALTH_COLOR[state.level]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${state.remaining * circumference} ${circumference}`}
          transform={`rotate(-90 ${center} ${center})`}
          style={{
            transition: 'stroke-dasharray 400ms cubic-bezier(0.16, 1, 0.3, 1), stroke 200ms',
          }}
        />
      )}
      <circle
        className="hs-orb-core"
        cx={center}
        cy={center}
        r={size * 0.3}
        fill={observed ? color : 'none'}
        stroke={color}
        strokeWidth={observed ? 0 : 1.4}
      />
    </svg>
  );
}

/** Hollow marker for a harness whose orb currently lives in a pane header of the Agent Dock. */
export function GhostOrb({ provider, size = 14 }: { provider: ProviderId; size?: number }) {
  const center = size / 2;
  const color = HARNESS_COLOR[provider];
  return (
    <svg width={size} height={size} aria-hidden="true">
      <circle
        cx={center}
        cy={center}
        r={size / 2 - 1}
        fill="none"
        stroke={color}
        strokeWidth={1.2}
        opacity={0.55}
      />
      <circle cx={center} cy={center} r={1.6} fill={color} opacity={0.55} />
    </svg>
  );
}

function orbLabel(
  provider: ProviderId,
  state: OrbState,
  t: UseT['t'],
  fmt: UseT['fmt'],
  locale: UseT['locale'],
): string {
  const harness = formatProviderName(provider);
  switch (state.kind) {
    case 'observed':
      return t('indicators.quota.orbLabel', {
        harness,
        pct: fmt.percent(state.remaining, { maximumFractionDigits: 0 }),
        window: formatWindowLabel(state.window.window, locale),
      });
    case 'not_applicable':
      return t('indicators.quota.orbLabelNotApplicable', { harness });
    case 'error':
      return t('indicators.quota.orbLabelError', { harness });
    default:
      return t('indicators.quota.orbLabelNoReading', { harness });
  }
}

/** Short description read after the orb's name: reset time, reason or the fault. */
function orbSummary(
  state: OrbState,
  fault: QuotaFault | null,
  t: UseT['t'],
  locale: UseT['locale'],
): string {
  if (state.kind === 'error' || (fault !== null && state.kind === 'no_reading')) {
    return t('indicators.quota.errorSchedulerUnavailable');
  }
  if (state.kind === 'observed') {
    const resets = formatRelativeInstant(state.window.resetsAt, undefined, locale);
    return resets ? t('indicators.quota.resets', { when: resets }) : '';
  }
  if (state.kind === 'unavailable' || state.kind === 'not_applicable') {
    const reason = state.window.reason;
    if (reason === null) {
      return '';
    }
    return isKnownQuotaReason(reason)
      ? t(`quota.reason.${reason.trim()}` as MessageKey)
      : t('indicators.quota.detail', { detail: reason });
  }
  return t('indicators.quota.noReadingBody');
}

export interface QuotaOrbProps {
  provider: ProviderId;
  size?: number;
  /** Circle plus the remaining 5 h percentage (an em dash when there is no reading). */
  showPercent?: boolean;
  /** Note shown in the tooltip (e.g. "quota shared by the harness"). */
  note?: ReactNode;
  /** Test seam: the windows to show instead of the cached `quota.list`. */
  windows?: readonly QuotaWindow[];
}

/** One harness's quota circle with its tooltip; clicking opens the Insights tab. */
export function QuotaOrb({
  provider,
  size = 14,
  showPercent = false,
  note,
  windows,
}: QuotaOrbProps) {
  const { t, fmt, locale } = useT();
  const quota = useQuota();
  const fault = useQuotaFault();
  const { refresh, isRefreshing } = useQuotaRefresh();
  const openTab = useLayoutStore((s) => s.openTab);
  const providerWindows = (windows ?? quota.data ?? []).filter((w) => w.providerId === provider);
  const state = deriveOrbState(providerWindows, fault);
  const label = orbLabel(provider, state, t, fmt, locale);
  const summaryId = useId();
  const summary = orbSummary(state, fault, t, locale);
  const critical = state.kind === 'observed' && state.level === 'critical';
  const fromCore = windows === undefined;
  const observed = state.kind === 'observed';

  useEffect(() => {
    if (fromCore && observed) {
      markFirstUsefulData();
    }
  }, [fromCore, observed]);

  return (
    <HoverCard
      width={310}
      label={t('indicators.quota.detailsLabel', { harness: formatProviderName(provider) })}
      content={
        <QuotaTooltip
          provider={provider}
          windows={providerWindows}
          fault={fault}
          isRefreshing={isRefreshing}
          onRefresh={() => void refresh(provider)}
          onOpenInsights={() => openTab(singletonTab('insights'))}
          note={note}
        />
      }
    >
      {({ ref, open, tooltipId, bind, activate }) => (
        <>
          <button
            ref={ref}
            type="button"
            data-testid={`quota-orb-${provider}`}
            data-orb-state={state.kind}
            data-level={state.kind === 'observed' ? state.level : undefined}
            className={`hs-orb ${showPercent ? 'hs-orb-percent' : ''} ${critical ? 'hs-orb-low' : ''}`}
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? tooltipId : undefined}
            aria-haspopup="dialog"
            aria-describedby={summaryId}
            onClick={(event) => {
              if (!activate(event)) {
                openTab(singletonTab('insights'));
              }
            }}
            {...bind}
          >
            <Orb provider={provider} state={state} size={size} />
            {showPercent && (
              <span className={state.kind === 'observed' ? undefined : 'text-subtle'}>
                {state.kind === 'observed'
                  ? fmt.percent(state.remaining, { maximumFractionDigits: 0 })
                  : '—'}
              </span>
            )}
          </button>
          <span id={summaryId} className="sr-only">
            {summary}
          </span>
        </>
      )}
    </HoverCard>
  );
}

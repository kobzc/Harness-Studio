import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { ChevronsLeftRight, ChevronsRightLeft } from 'lucide-react';
import { useT } from '../i18n';
import { singletonTab, useLayoutStore } from '../store/layout';
import { formatProviderName } from './formatQuota';
import { HoverCard } from './HoverCard';
import type { QuotaPlacement } from './placement';
import { GhostOrb, QuotaOrb } from './QuotaOrb';
import { useQuotaOrbMode } from './useQuotaOrbMode';
import { useQuotaPlacement } from './useQuotaPlacement';

function GhostMarker({ provider }: { provider: ProviderId }) {
  const { t } = useT();
  const openTab = useLayoutStore((s) => s.openTab);
  const label = t('indicators.quota.ghostLabel', { harness: formatProviderName(provider) });
  return (
    <HoverCard
      width={250}
      label={t('indicators.quota.detailsLabel', { harness: formatProviderName(provider) })}
      content={
        <div className="space-y-1 p-3">
          <p className="font-medium text-fg">{t('indicators.quota.ghostTooltip')}</p>
          <p className="text-muted">{t('indicators.quota.ghostNote')}</p>
        </div>
      }
    >
      {({ ref, open, tooltipId, bind, activate }) => (
        <button
          ref={ref}
          type="button"
          data-testid={`quota-orb-${provider}`}
          data-orb-state="ghost"
          className="hs-orb hs-orb-ghost"
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? tooltipId : undefined}
          aria-haspopup="dialog"
          onClick={(event) => {
            if (!activate(event)) {
              openTab(singletonTab('insights'));
            }
          }}
          {...bind}
        >
          <GhostOrb provider={provider} />
        </button>
      )}
    </HoverCard>
  );
}

/**
 * The three quota circles next to the brand. A harness whose pane is visible in the Agent Dock
 * shows a hollow marker here (its circle is in the pane header); otherwise the full circle.
 */
export function QuotaOrbs({ placement }: { placement?: Record<ProviderId, QuotaPlacement> }) {
  const { t } = useT();
  const own = useQuotaPlacement();
  const placements = placement ?? own;
  const [mode, setMode] = useQuotaOrbMode();
  const percent = mode === 'percent';
  const toggleLabel = percent
    ? t('indicators.quota.modeToCompact')
    : t('indicators.quota.modeToPercent');

  return (
    <fieldset aria-label={t('workspace.orbs.label')} className="hs-orbs m-0 min-w-0">
      {PROVIDER_IDS.map((provider) =>
        placements[provider].kind === 'pane' ? (
          <GhostMarker key={provider} provider={provider} />
        ) : (
          <QuotaOrb key={provider} provider={provider} showPercent={percent} />
        ),
      )}
      <button
        type="button"
        data-testid="quota-orbs-toggle"
        className="hs-orbs-toggle"
        onClick={() => void setMode(percent ? 'compact' : 'percent')}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        {percent ? (
          <ChevronsRightLeft className="size-[11px]" aria-hidden="true" />
        ) : (
          <ChevronsLeftRight className="size-[11px]" aria-hidden="true" />
        )}
      </button>
    </fieldset>
  );
}

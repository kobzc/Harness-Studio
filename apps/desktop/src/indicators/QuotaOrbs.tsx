import { PROVIDER_IDS } from '@hs/protocol';
import { ChevronsLeftRight, ChevronsRightLeft } from 'lucide-react';
import { useT } from '../i18n';
import { QuotaOrb } from './QuotaOrb';
import { useQuotaOrbMode } from './useQuotaOrbMode';

/** Global harness quotas stay beside the brand for every dock layout. */
export function QuotaOrbs() {
  const { t } = useT();
  const [mode, setMode] = useQuotaOrbMode();
  const percent = mode === 'percent';
  const toggleLabel = percent
    ? t('indicators.quota.modeToCompact')
    : t('indicators.quota.modeToPercent');

  return (
    <fieldset aria-label={t('workspace.orbs.label')} className="hs-orbs m-0 min-w-0">
      {PROVIDER_IDS.map((provider) => (
        <QuotaOrb key={provider} provider={provider} showPercent={percent} />
      ))}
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

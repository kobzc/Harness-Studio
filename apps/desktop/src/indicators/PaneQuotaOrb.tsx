import type { ProviderId } from '@hs/protocol';
import { useT } from '../i18n';
import { QuotaOrb } from './QuotaOrb';
import { useQuotaOrbMode } from './useQuotaOrbMode';

/** The harness quota circle in an Agent Dock pane header (the quota belongs to the harness). */
export function PaneQuotaOrb({ provider }: { provider: ProviderId }) {
  const { t } = useT();
  const [mode] = useQuotaOrbMode();
  return (
    <QuotaOrb
      provider={provider}
      size={16}
      showPercent={mode === 'percent'}
      note={t('indicators.quota.sharedByHarness')}
    />
  );
}

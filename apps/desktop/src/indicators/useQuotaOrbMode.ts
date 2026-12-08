import { coreCall } from '../lib/core';
import { type QuotaOrbMode, useUiStore } from '../store/ui';

/** The global orb display preference (`quota_orb_mode`) and a setter that persists it. */
export function useQuotaOrbMode(): [QuotaOrbMode, (mode: QuotaOrbMode) => void] {
  const mode = useUiStore((s) => s.quotaOrbMode);
  const setMode = (next: QuotaOrbMode) => {
    useUiStore.getState().setQuotaOrbMode(next);
    void coreCall('settings.set', { key: 'quota_orb_mode', value: next }).catch(() => undefined);
  };
  return [mode, setMode];
}

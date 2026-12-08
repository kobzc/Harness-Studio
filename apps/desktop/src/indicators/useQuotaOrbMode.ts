import { persistSetting } from '../lib/settings';
import { type QuotaOrbMode, useUiStore } from '../store/ui';

/**
 * The global orb display preference (`quota_orb_mode`) and a setter that applies it at once and
 * persists it. The setter resolves `false` (after restoring the previous mode) when the core
 * could not save it, so the caller can say so.
 */
export function useQuotaOrbMode(): [QuotaOrbMode, (mode: QuotaOrbMode) => Promise<boolean>] {
  const mode = useUiStore((s) => s.quotaOrbMode);
  const setMode = (next: QuotaOrbMode) => {
    const previous = useUiStore.getState().quotaOrbMode;
    useUiStore.getState().setQuotaOrbMode(next);
    return persistSetting('quota_orb_mode', next, () =>
      useUiStore.getState().setQuotaOrbMode(previous),
    );
  };
  return [mode, setMode];
}

import { useCallback, useState } from 'react';

export type SettingsSectionId = 'appearance' | 'language' | 'indicators' | 'geminiDock';

/**
 * Tracks which section last failed to persist a setting, so only that section shows the
 * translated inline error. Any new attempt clears it.
 */
export function useSettingsFailure() {
  const [failed, setFailed] = useState<SettingsSectionId | null>(null);
  const track = useCallback(async (section: SettingsSectionId, persisted: Promise<boolean>) => {
    setFailed(null);
    if (!(await persisted)) {
      setFailed(section);
    }
  }, []);
  return { failed, track };
}

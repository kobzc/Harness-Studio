import { coreCall } from './core';

/**
 * Persists one setting through the core. The caller has already applied the value optimistically;
 * on failure `revert` restores the previous value and the result is `false`, never a swallowed
 * error (the caller shows the translated inline message).
 */
export async function persistSetting(
  key: string,
  value: unknown,
  revert: () => void,
): Promise<boolean> {
  try {
    await coreCall('settings.set', { key, value });
    return true;
  } catch {
    revert();
    return false;
  }
}

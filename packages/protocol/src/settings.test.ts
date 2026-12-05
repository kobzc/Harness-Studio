import { expect, test } from 'vitest';
import { GeminiDockSettingsSchema } from './index.js';
import { GeminiDockSettingsSchema as DirectGeminiDockSettingsSchema } from './settings.js';

test('GeminiDockSettingsSchema applies D.1 defaults and validates options', () => {
  expect(DirectGeminiDockSettingsSchema).toBe(GeminiDockSettingsSchema);

  expect(GeminiDockSettingsSchema.parse({})).toEqual({
    onUndock: 'minimize',
    autoFullscreenOnDispatch: true,
    splitPreset: 'auto',
    preferredBrowserProfile: null,
  });

  expect(GeminiDockSettingsSchema.parse(undefined)).toEqual({
    onUndock: 'minimize',
    autoFullscreenOnDispatch: true,
    splitPreset: 'auto',
    preferredBrowserProfile: null,
  });

  expect(
    GeminiDockSettingsSchema.parse({
      onUndock: 'keep_behind',
      autoFullscreenOnDispatch: false,
      splitPreset: '58_42',
      preferredBrowserProfile: 'Profile 1',
    }),
  ).toEqual({
    onUndock: 'keep_behind',
    autoFullscreenOnDispatch: false,
    splitPreset: '58_42',
    preferredBrowserProfile: 'Profile 1',
  });

  expect(() => GeminiDockSettingsSchema.parse({ onUndock: 'close' })).toThrow();
  expect(() => GeminiDockSettingsSchema.parse({ splitPreset: '70_30' })).toThrow();
});

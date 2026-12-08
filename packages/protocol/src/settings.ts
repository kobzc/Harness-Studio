import { z } from 'zod';

/** UI and Layer-0 chat languages (ADR-0022). */
export const APP_LOCALES = ['pt-BR', 'en', 'es'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];
export const AppLocaleSchema = z.enum(APP_LOCALES);

export const GEMINI_DOCK_ON_UNDOCK_MODES = ['minimize', 'keep_behind', 'leave_open'] as const;
export type GeminiDockOnUndock = (typeof GEMINI_DOCK_ON_UNDOCK_MODES)[number];
export const GeminiDockOnUndockSchema = z.enum(GEMINI_DOCK_ON_UNDOCK_MODES);

export const GEMINI_DOCK_SPLIT_PRESETS = ['auto', '58_42', '50_50', '65_35'] as const;
export type GeminiDockSplitPreset = (typeof GEMINI_DOCK_SPLIT_PRESETS)[number];
export const GeminiDockSplitPresetSchema = z.enum(GEMINI_DOCK_SPLIT_PRESETS);

export interface GeminiDockSettings {
  onUndock: GeminiDockOnUndock;
  autoFullscreenOnDispatch: boolean;
  splitPreset: GeminiDockSplitPreset;
  preferredBrowserProfile: string | null;
}

export const GeminiDockSettingsSchema: z.ZodType<
  GeminiDockSettings,
  Partial<GeminiDockSettings> | undefined
> = z
  .object({
    onUndock: GeminiDockOnUndockSchema.default('minimize'),
    autoFullscreenOnDispatch: z.boolean().default(true),
    splitPreset: GeminiDockSplitPresetSchema.default('auto'),
    preferredBrowserProfile: z.string().nullable().default(null),
  })
  .prefault({});

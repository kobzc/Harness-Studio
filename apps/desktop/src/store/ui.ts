import { type GeminiDockSettings, GeminiDockSettingsSchema } from '@hs/protocol';
import { create } from 'zustand';
import { applyLocale, type Locale, rememberLocale } from '../i18n/core';
import type { CoreStatus } from '../lib/core';
import type { ThemeMode, ThemeName } from '../theme/theme';

/**
 * Global preferences and app-wide runtime state. Each preference keeps its own `settings` key
 * (`theme`, `theme_name`, `locale`, `active_project_id`, `gemini_dock`); the per-project
 * workspace layout lives in `store/layout.ts`.
 */

export const DEFAULT_GEMINI_DOCK: GeminiDockSettings = GeminiDockSettingsSchema.parse(undefined);

export interface UiState {
  commandPaletteOpen: boolean;
  theme: ThemeMode;
  themeName: ThemeName;
  locale: Locale;
  coreStatus: CoreStatus;
  activeProjectId: string | null;
  geminiDock: GeminiDockSettings;
  setCommandPaletteOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setThemeName: (themeName: ThemeName) => void;
  setLocale: (locale: Locale) => void;
  setCoreStatus: (status: CoreStatus) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setGeminiDock: (settings: GeminiDockSettings) => void;
  reset: () => void;
}

const initialState = {
  commandPaletteOpen: false,
  // Defaults when nothing is persisted (main.tsx seeds these from the localStorage mirror).
  theme: 'system' as ThemeMode,
  themeName: 'midnight' as ThemeName,
  locale: 'pt-BR' as Locale,
  coreStatus: { state: 'starting' as const } as CoreStatus,
  activeProjectId: null as string | null,
  geminiDock: { ...DEFAULT_GEMINI_DOCK },
};

export const useUiStore = create<UiState>((set) => ({
  ...initialState,
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setTheme: (theme) => set({ theme }),
  setThemeName: (themeName) => set({ themeName }),
  setLocale: (locale) => {
    applyLocale(locale);
    rememberLocale(locale);
    set({ locale });
  },
  setCoreStatus: (coreStatus) => set({ coreStatus }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setGeminiDock: (geminiDock) => set({ geminiDock }),
  reset: () => {
    applyLocale(initialState.locale);
    set({ ...initialState, geminiDock: { ...DEFAULT_GEMINI_DOCK } });
  },
}));

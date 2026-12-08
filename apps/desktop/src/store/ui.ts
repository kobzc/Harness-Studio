import { type GeminiDockSettings, GeminiDockSettingsSchema } from '@hs/protocol';
import { create } from 'zustand';
import { applyLocale, type Locale, rememberLocale } from '../i18n/core';
import type { CoreStatus } from '../lib/core';
import type { ThemeMode, ThemeName } from '../theme/theme';

export const VIEW_IDS = [
  'overview',
  'dispatcher',
  'explorer',
  'tasks',
  'routing',
  'promptlab',
  'sessions',
] as const;

export type ViewId = (typeof VIEW_IDS)[number];

export const DEFAULT_GEMINI_DOCK: GeminiDockSettings = GeminiDockSettingsSchema.parse(undefined);

export interface UiState {
  activeView: ViewId;
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  theme: ThemeMode;
  themeName: ThemeName;
  locale: Locale;
  coreStatus: CoreStatus;
  activeProjectId: string | null;
  geminiDock: GeminiDockSettings;
  setActiveView: (view: ViewId) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setThemeName: (themeName: ThemeName) => void;
  setLocale: (locale: Locale) => void;
  setCoreStatus: (status: CoreStatus) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setGeminiDock: (settings: GeminiDockSettings) => void;
  reset: () => void;
}

const initialState = {
  activeView: 'overview' as ViewId,
  sidebarCollapsed: false,
  commandPaletteOpen: false,
  settingsOpen: false,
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
  setActiveView: (activeView) => set({ activeView }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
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

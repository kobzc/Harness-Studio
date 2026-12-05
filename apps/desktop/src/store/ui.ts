import { type GeminiDockSettings, GeminiDockSettingsSchema } from '@hs/protocol';
import { create } from 'zustand';
import type { CoreStatus } from '../lib/core';
import type { Locale } from '../lib/i18n';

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
export type ThemeMode = 'dark' | 'light' | 'system';

export const DEFAULT_GEMINI_DOCK: GeminiDockSettings = GeminiDockSettingsSchema.parse(undefined);

export interface UiState {
  activeView: ViewId;
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  theme: ThemeMode;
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
  theme: 'dark' as ThemeMode,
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
  setLocale: (locale) => set({ locale }),
  setCoreStatus: (coreStatus) => set({ coreStatus }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setGeminiDock: (geminiDock) => set({ geminiDock }),
  reset: () => set({ ...initialState, geminiDock: { ...DEFAULT_GEMINI_DOCK } }),
}));

import { type GeminiDockSettings, GeminiDockSettingsSchema } from '@hs/protocol';
import { create } from 'zustand';
import { applyLocale, type Locale, rememberLocale } from '../i18n/core';
import type { CoreStatus } from '../lib/core';
import type { ThemeMode, ThemeName } from '../theme/theme';

/**
 * Global preferences and app-wide runtime state. Each preference keeps its own `settings` key
 * (`theme`, `theme_name`, `locale`, `active_project_id`, `gemini_dock`, `quota_orb_mode`); the per-project
 * workspace layout lives in `store/layout.ts`.
 */

/** Quota orbs in the top bar: circles only, or circles with the remaining 5 h percentage. */
export const QUOTA_ORB_MODES = ['compact', 'percent'] as const;
export type QuotaOrbMode = (typeof QUOTA_ORB_MODES)[number];
export function isQuotaOrbMode(value: unknown): value is QuotaOrbMode {
  return (QUOTA_ORB_MODES as readonly unknown[]).includes(value);
}

export const DEFAULT_GEMINI_DOCK: GeminiDockSettings = GeminiDockSettingsSchema.parse(undefined);

/** A failed project action, kept untranslated so the text follows the locale at render time. */
export interface ProjectActionError {
  code: string | null;
  path?: string;
  /** Raw OS/core message, shown as a secondary detail. */
  detail?: string;
}

/** `commands` (Ctrl+K) or `files`: "Ir para arquivo…" (Ctrl+P). */
export type CommandPaletteMode = 'commands' | 'files';

export interface UiState {
  commandPaletteOpen: boolean;
  commandPaletteMode: CommandPaletteMode;
  projectSwitcherOpen: boolean;
  projectError: ProjectActionError | null;
  /** Project whose Explorer must be shown once its layout has loaded (after an explicit open). */
  revealExplorerFor: string | null;
  theme: ThemeMode;
  themeName: ThemeName;
  locale: Locale;
  coreStatus: CoreStatus;
  activeProjectId: string | null;
  geminiDock: GeminiDockSettings;
  quotaOrbMode: QuotaOrbMode;
  /** Opening without a mode shows the commands. */
  setCommandPaletteOpen: (open: boolean, mode?: CommandPaletteMode) => void;
  setProjectSwitcherOpen: (open: boolean) => void;
  setProjectError: (error: ProjectActionError | null) => void;
  setRevealExplorerFor: (projectId: string | null) => void;
  setTheme: (theme: ThemeMode) => void;
  setThemeName: (themeName: ThemeName) => void;
  setLocale: (locale: Locale) => void;
  setCoreStatus: (status: CoreStatus) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setGeminiDock: (settings: GeminiDockSettings) => void;
  setQuotaOrbMode: (mode: QuotaOrbMode) => void;
  reset: () => void;
}

const initialState = {
  commandPaletteOpen: false,
  commandPaletteMode: 'commands' as CommandPaletteMode,
  projectSwitcherOpen: false,
  projectError: null as ProjectActionError | null,
  revealExplorerFor: null as string | null,
  // Defaults when nothing is persisted (main.tsx seeds these from the localStorage mirror).
  theme: 'system' as ThemeMode,
  themeName: 'midnight' as ThemeName,
  locale: 'pt-BR' as Locale,
  coreStatus: { state: 'starting' as const } as CoreStatus,
  activeProjectId: null as string | null,
  geminiDock: { ...DEFAULT_GEMINI_DOCK },
  quotaOrbMode: 'compact' as QuotaOrbMode,
};

export const useUiStore = create<UiState>((set) => ({
  ...initialState,
  setCommandPaletteOpen: (commandPaletteOpen, commandPaletteMode = 'commands') =>
    set({ commandPaletteOpen, commandPaletteMode }),
  setProjectSwitcherOpen: (projectSwitcherOpen) => set({ projectSwitcherOpen }),
  setProjectError: (projectError) => set({ projectError }),
  setRevealExplorerFor: (revealExplorerFor) => set({ revealExplorerFor }),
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
  setQuotaOrbMode: (quotaOrbMode) => set({ quotaOrbMode }),
  reset: () => {
    applyLocale(initialState.locale);
    set({ ...initialState, geminiDock: { ...DEFAULT_GEMINI_DOCK } });
  },
}));

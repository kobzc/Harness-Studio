import { useEffect } from 'react';
import { useUiStore } from '../store/ui';

/**
 * Theme runtime (ADR-0015): `data-theme-name` (palette) + `data-theme` (effective mode) on <html>.
 * The core (`settings.theme` + `settings.theme_name`) is the source of truth; localStorage only
 * mirrors it so the inline pre-paint script in index.html can apply it before React mounts.
 * Keep THEME_STORAGE_KEY, the defaults and the attribute names in sync with that script.
 */
export const THEME_NAMES = ['midnight', 'violet', 'neon'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** Product names of the themes (ADR-0015 addendum); proper nouns, not translated. */
export const THEME_LABELS: Readonly<Record<ThemeName, string>> = {
  midnight: 'Midnight',
  violet: 'Midnight Violet',
  neon: 'Neon Abyss',
};

export const THEME_MODES = ['dark', 'light', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export type EffectiveMode = 'dark' | 'light';

export interface ThemePreference {
  name: ThemeName;
  mode: ThemeMode;
}

export interface ThemeChangeDetail extends ThemePreference {
  effective: EffectiveMode;
}

export const DEFAULT_THEME: Readonly<ThemePreference> = { name: 'midnight', mode: 'system' };
export const THEME_STORAGE_KEY = 'hs.theme';
export const THEME_CHANGE_EVENT = 'hs:themechange';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === 'string' && (THEME_NAMES as readonly string[]).includes(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

function darkQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia(DARK_QUERY);
}

export function resolveMode(mode: ThemeMode): EffectiveMode {
  if (mode !== 'system') {
    return mode;
  }
  return (darkQuery()?.matches ?? true) ? 'dark' : 'light';
}

export function readStoredTheme(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<ThemePreference>) : null;
    return {
      name: isThemeName(parsed?.name) ? parsed.name : DEFAULT_THEME.name,
      mode: isThemeMode(parsed?.mode) ? parsed.mode : DEFAULT_THEME.mode,
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

/** Applies the preference to <html>, mirrors it in localStorage and notifies listeners. */
export function applyTheme(pref: ThemePreference): EffectiveMode {
  const effective = resolveMode(pref.mode);
  const root = document.documentElement;
  root.setAttribute('data-theme-name', pref.name);
  root.setAttribute('data-theme', effective);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ name: pref.name, mode: pref.mode }));
  } catch {
    // Storage may be unavailable; the core remains the source of truth.
  }
  window.dispatchEvent(
    new CustomEvent<ThemeChangeDetail>(THEME_CHANGE_EVENT, {
      detail: { name: pref.name, mode: pref.mode, effective },
    }),
  );
  return effective;
}

/** Calls `onChange` whenever the OS colour scheme flips. Returns the unsubscribe function. */
export function watchSystemMode(onChange: () => void): () => void {
  const query = darkQuery();
  if (!query) {
    return () => {};
  }
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** Keeps <html> in sync with the UI store preference (and the OS while mode is "system"). */
export function useTheme(): ThemePreference {
  const name = useUiStore((s) => s.themeName);
  const mode = useUiStore((s) => s.theme);

  useEffect(() => {
    applyTheme({ name, mode });
    if (mode !== 'system') {
      return;
    }
    return watchSystemMode(() => applyTheme({ name, mode }));
  }, [name, mode]);

  return { name, mode };
}

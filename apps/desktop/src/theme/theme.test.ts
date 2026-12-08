import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../store/ui';
import { installColorSchemeStub, type MediaStub } from './test-utils';
import {
  applyTheme,
  DEFAULT_THEME,
  readStoredTheme,
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  useTheme,
} from './theme';

const root = document.documentElement;

function clearThemeAttributes(): void {
  root.removeAttribute('data-theme-name');
  root.removeAttribute('data-theme');
}

describe('applyTheme', () => {
  let media: MediaStub;

  beforeEach(() => {
    localStorage.clear();
    clearThemeAttributes();
    media = installColorSchemeStub(true);
  });

  afterEach(() => {
    media.restore();
  });

  it('sets data-theme-name and data-theme on <html> and mirrors the preference in localStorage', () => {
    const effective = applyTheme({ name: 'violet', mode: 'light' });

    expect(effective).toBe('light');
    expect(root.getAttribute('data-theme-name')).toBe('violet');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null')).toEqual({
      name: 'violet',
      mode: 'light',
    });
  });

  it('resolves mode "system" from prefers-color-scheme but stores "system" in the mirror', () => {
    applyTheme({ name: 'neon', mode: 'system' });
    expect(root.getAttribute('data-theme')).toBe('dark');

    media.setDark(false);
    applyTheme({ name: 'neon', mode: 'system' });
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null')).toEqual({
      name: 'neon',
      mode: 'system',
    });
  });

  it('dispatches hs:themechange with the applied preference', () => {
    const listener = vi.fn();
    window.addEventListener(THEME_CHANGE_EVENT, listener);
    try {
      applyTheme({ name: 'midnight', mode: 'dark' });
    } finally {
      window.removeEventListener(THEME_CHANGE_EVENT, listener);
    }
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0]?.[0] as CustomEvent | undefined;
    expect(event?.detail).toEqual({
      name: 'midnight',
      mode: 'dark',
      effective: 'dark',
    });
  });
});

describe('readStoredTheme', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to midnight + system when nothing is persisted', () => {
    expect(DEFAULT_THEME).toEqual({ name: 'midnight', mode: 'system' });
    expect(readStoredTheme()).toEqual({ name: 'midnight', mode: 'system' });
  });

  it('returns a valid stored preference and ignores invalid fields', () => {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ name: 'neon', mode: 'light' }));
    expect(readStoredTheme()).toEqual({ name: 'neon', mode: 'light' });

    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ name: 'sepia', mode: 'dim' }));
    expect(readStoredTheme()).toEqual(DEFAULT_THEME);

    localStorage.setItem(THEME_STORAGE_KEY, '{not json');
    expect(readStoredTheme()).toEqual(DEFAULT_THEME);
  });
});

describe('useTheme', () => {
  let media: MediaStub;

  beforeEach(() => {
    localStorage.clear();
    clearThemeAttributes();
    useUiStore.getState().reset();
    media = installColorSchemeStub(true);
  });

  afterEach(() => {
    media.restore();
  });

  it('applies the store preference and follows prefers-color-scheme while mode is "system"', () => {
    act(() => {
      useUiStore.getState().setThemeName('violet');
      useUiStore.getState().setTheme('system');
    });
    const { unmount } = renderHook(() => useTheme());

    expect(root.getAttribute('data-theme-name')).toBe('violet');
    expect(root.getAttribute('data-theme')).toBe('dark');

    act(() => media.setDark(false));
    expect(root.getAttribute('data-theme')).toBe('light');

    act(() => media.setDark(true));
    expect(root.getAttribute('data-theme')).toBe('dark');

    unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it('ignores system changes when the mode is explicit and re-applies on store changes', () => {
    act(() => {
      useUiStore.getState().setThemeName('midnight');
      useUiStore.getState().setTheme('light');
    });
    renderHook(() => useTheme());
    expect(root.getAttribute('data-theme')).toBe('light');

    act(() => media.setDark(true));
    expect(root.getAttribute('data-theme')).toBe('light');

    act(() => useUiStore.getState().setThemeName('neon'));
    expect(root.getAttribute('data-theme-name')).toBe('neon');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null')).toEqual({
      name: 'neon',
      mode: 'light',
    });
  });
});

describe('index.html pre-paint script', () => {
  let media: MediaStub;

  function runPrePaintScript(): void {
    const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
    const match = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(match, 'index.html must contain an inline pre-paint <script>').not.toBeNull();
    new Function(match?.[1] ?? '')();
  }

  beforeEach(() => {
    localStorage.clear();
    clearThemeAttributes();
    media = installColorSchemeStub(false);
  });

  afterEach(() => {
    media.restore();
  });

  it('applies the mirrored preference from localStorage before React mounts', () => {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ name: 'violet', mode: 'dark' }));
    runPrePaintScript();
    expect(root.getAttribute('data-theme-name')).toBe('violet');
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('falls back to midnight + system and reacts to prefers-color-scheme changes', () => {
    runPrePaintScript();
    expect(root.getAttribute('data-theme-name')).toBe('midnight');
    expect(root.getAttribute('data-theme')).toBe('light');

    media.setDark(true);
    expect(root.getAttribute('data-theme')).toBe('dark');
  });
});

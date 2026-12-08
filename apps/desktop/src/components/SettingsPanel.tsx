import {
  GEMINI_DOCK_ON_UNDOCK_MODES,
  GEMINI_DOCK_SPLIT_PRESETS,
  type GeminiDockOnUndock,
  type GeminiDockSettings,
  type GeminiDockSplitPreset,
} from '@hs/protocol';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { isLocale, type Locale, type MessageKey, translate } from '../i18n';
import { coreCall } from '../lib/core';
import { useUiStore } from '../store/ui';
import { THEME_LABELS, THEME_NAMES, type ThemeMode, type ThemeName } from '../theme/theme';

export interface SettingsPanelProps {
  /** Closes the surface hosting the panel (the settings tab). */
  onClose?: () => void;
}

/**
 * Global preferences form, rendered inline in the `settings` tab (controller Ruling A; Task 10
 * replaces it with views/settings). Drafts follow the store until the user edits a field.
 */
export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const storeTheme = useUiStore((s) => s.theme);
  const storeThemeName = useUiStore((s) => s.themeName);
  const storeLocale = useUiStore((s) => s.locale);
  const storeGeminiDock = useUiStore((s) => s.geminiDock);
  const setStoreTheme = useUiStore((s) => s.setTheme);
  const setStoreThemeName = useUiStore((s) => s.setThemeName);
  const setStoreLocale = useUiStore((s) => s.setLocale);
  const setStoreGeminiDock = useUiStore((s) => s.setGeminiDock);

  const [theme, setTheme] = useState<ThemeMode>(storeTheme);
  const [themeName, setThemeName] = useState<ThemeName>(storeThemeName);
  const [locale, setLocale] = useState<Locale>(storeLocale);
  const [geminiDock, setGeminiDock] = useState<GeminiDockSettings>(() => ({
    ...storeGeminiDock,
  }));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<'idle' | 'saved' | 'error'>('idle');
  const dirtyRef = useRef(false);

  // Persisted values may arrive after mount (core hydration); follow them until the user edits.
  useEffect(() => {
    if (dirtyRef.current) {
      return;
    }
    setTheme(storeTheme);
    setThemeName(storeThemeName);
    setLocale(storeLocale);
    setGeminiDock({ ...storeGeminiDock });
  }, [storeTheme, storeThemeName, storeLocale, storeGeminiDock]);

  const markEdited = () => {
    dirtyRef.current = true;
    setFeedback('idle');
  };

  // The panel previews the draft language before saving.
  const t = (key: MessageKey) => translate(locale, key);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFeedback('idle');
    try {
      await Promise.all([
        coreCall('settings.set', { key: 'theme', value: theme }),
        coreCall('settings.set', { key: 'theme_name', value: themeName }),
        coreCall('settings.set', { key: 'locale', value: locale }),
        coreCall('settings.set', { key: 'gemini_dock', value: geminiDock }),
      ]);
      setStoreTheme(theme);
      setStoreThemeName(themeName);
      setStoreLocale(locale);
      setStoreGeminiDock(geminiDock);
      dirtyRef.current = false;
      setFeedback('saved');
    } catch {
      setFeedback('error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="hs-settings-title"
      className="w-full max-w-xl rounded-xl border border-line bg-panel text-fg"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 id="hs-settings-title" className="font-head text-base font-semibold">
          {t('settings.title')}
        </h2>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6 p-5">
        {/* Appearance & Language */}
        <section className="space-y-3">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
            {t('settings.appearance')}
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="hs-setting-theme-name"
                className="mb-1 block text-xs font-medium text-fg"
              >
                {t('settings.themeName')}
              </label>
              <select
                id="hs-setting-theme-name"
                value={themeName}
                onChange={(e) => {
                  setThemeName(e.target.value as ThemeName);
                  markEdited();
                }}
                className="w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {THEME_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {THEME_LABELS[name]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hs-setting-theme" className="mb-1 block text-xs font-medium text-fg">
                {t('settings.theme')}
              </label>
              <select
                id="hs-setting-theme"
                value={theme}
                onChange={(e) => {
                  setTheme(e.target.value as ThemeMode);
                  markEdited();
                }}
                className="w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
              >
                <option value="dark">{t('settings.theme.dark')}</option>
                <option value="light">{t('settings.theme.light')}</option>
                <option value="system">{t('settings.theme.system')}</option>
              </select>
            </div>

            <div>
              <label htmlFor="hs-setting-locale" className="mb-1 block text-xs font-medium text-fg">
                {t('settings.locale')}
              </label>
              <select
                id="hs-setting-locale"
                value={locale}
                onChange={(e) => {
                  if (isLocale(e.target.value)) {
                    setLocale(e.target.value);
                  }
                  markEdited();
                }}
                className="w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
              >
                <option value="pt-BR">{t('settings.locale.ptBR')}</option>
                <option value="en">{t('settings.locale.en')}</option>
                <option value="es">{t('settings.locale.es')}</option>
              </select>
            </div>
          </div>
        </section>

        {/* Gemini Dock */}
        <section className="space-y-3 border-t border-line pt-5">
          <div>
            <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
              {t('settings.geminiDock.title')}
            </h3>
            <p className="mt-0.5 text-xs text-muted">{t('settings.geminiDock.subtitle')}</p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="hs-setting-on-undock"
                className="mb-1 block text-xs font-medium text-fg"
              >
                {t('settings.geminiDock.onUndock')}
              </label>
              <select
                id="hs-setting-on-undock"
                value={geminiDock.onUndock}
                onChange={(e) => {
                  setGeminiDock((prev) => ({
                    ...prev,
                    onUndock: e.target.value as GeminiDockOnUndock,
                  }));
                  markEdited();
                }}
                className="w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {GEMINI_DOCK_ON_UNDOCK_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`settings.geminiDock.onUndock.${mode}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="hs-setting-split-preset"
                className="mb-1 block text-xs font-medium text-fg"
              >
                {t('settings.geminiDock.splitPreset')}
              </label>
              <select
                id="hs-setting-split-preset"
                value={geminiDock.splitPreset}
                onChange={(e) => {
                  setGeminiDock((prev) => ({
                    ...prev,
                    splitPreset: e.target.value as GeminiDockSplitPreset,
                  }));
                  markEdited();
                }}
                className="w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {GEMINI_DOCK_SPLIT_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {t(`settings.geminiDock.splitPreset.${preset}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label
            htmlFor="hs-setting-auto-fullscreen"
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-ground/60 p-3"
          >
            <input
              id="hs-setting-auto-fullscreen"
              type="checkbox"
              checked={geminiDock.autoFullscreenOnDispatch}
              onChange={(e) => {
                setGeminiDock((prev) => ({
                  ...prev,
                  autoFullscreenOnDispatch: e.target.checked,
                }));
                markEdited();
              }}
              className="mt-0.5 h-4 w-4 rounded border-line-strong bg-panel text-accent focus:ring-accent"
            />
            <span className="space-y-0.5 text-xs">
              <span className="block font-medium text-fg">
                {t('settings.geminiDock.autoFullscreen')}
              </span>
              <span className="block text-muted">
                {t('settings.geminiDock.autoFullscreenHint')}
              </span>
            </span>
          </label>

          <p className="rounded-md border border-line bg-ground/50 px-3 py-2 text-[11px] text-muted">
            {t('settings.geminiDock.disclaimer')}
          </p>
        </section>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-line pt-4">
          <div className="text-xs">
            {feedback === 'saved' && <span className="text-ok">{t('settings.saved')}</span>}
            {feedback === 'error' && <span className="text-crit">{t('settings.error')}</span>}
          </div>
          <div className="flex items-center gap-2">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-line-strong px-3.5 py-1.5 text-xs font-medium text-fg hover:bg-hover"
              >
                {t('settings.close')}
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-fg hover:brightness-110 disabled:opacity-50"
            >
              {saving ? t('settings.saving') : t('settings.save')}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

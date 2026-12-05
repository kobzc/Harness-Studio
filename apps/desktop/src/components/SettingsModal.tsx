import {
  GEMINI_DOCK_ON_UNDOCK_MODES,
  GEMINI_DOCK_SPLIT_PRESETS,
  type GeminiDockOnUndock,
  type GeminiDockSettings,
  type GeminiDockSplitPreset,
} from '@hs/protocol';
import { X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { coreCall } from '../lib/core';
import { type Locale, translate } from '../lib/i18n';
import { type ThemeMode, useUiStore } from '../store/ui';

export function SettingsModal() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const setStoreTheme = useUiStore((s) => s.setTheme);
  const setStoreLocale = useUiStore((s) => s.setLocale);
  const setStoreGeminiDock = useUiStore((s) => s.setGeminiDock);

  const [theme, setTheme] = useState<ThemeMode>(() => useUiStore.getState().theme);
  const [locale, setLocale] = useState<Locale>(() => useUiStore.getState().locale);
  const [geminiDock, setGeminiDock] = useState<GeminiDockSettings>(() => ({
    ...useUiStore.getState().geminiDock,
  }));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<'idle' | 'saved' | 'error'>('idle');
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const state = useUiStore.getState();
      setTheme(state.theme);
      setLocale(state.locale);
      setGeminiDock({ ...state.geminiDock });
      setFeedback('idle');
    }
    wasOpenRef.current = open;
  }, [open]);

  if (!open) {
    return null;
  }

  const t = (key: string) => translate(locale, key);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFeedback('idle');
    try {
      await Promise.all([
        coreCall('settings.set', { key: 'theme', value: theme }),
        coreCall('settings.set', { key: 'locale', value: locale }),
        coreCall('settings.set', { key: 'gemini_dock', value: geminiDock }),
      ]);
      setStoreTheme(theme);
      setStoreLocale(locale);
      setStoreGeminiDock(geminiDock);
      setFeedback('saved');
    } catch {
      setFeedback('error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hs-settings-title"
        className="w-full max-w-xl rounded-xl border border-slate-700/80 bg-slate-900 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 id="hs-settings-title" className="text-base font-semibold">
            {t('settings.title')}
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('settings.close')}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6 p-5">
          {/* Appearance & Language */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
              {t('settings.appearance')}
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="hs-setting-theme"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  {t('settings.theme')}
                </label>
                <select
                  id="hs-setting-theme"
                  value={theme}
                  onChange={(e) => {
                    setTheme(e.target.value as ThemeMode);
                    setFeedback('idle');
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="dark">{t('settings.theme.dark')}</option>
                  <option value="light">{t('settings.theme.light')}</option>
                  <option value="system">{t('settings.theme.system')}</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="hs-setting-locale"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  {t('settings.locale')}
                </label>
                <select
                  id="hs-setting-locale"
                  value={locale}
                  onChange={(e) => {
                    setLocale(e.target.value as Locale);
                    setFeedback('idle');
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="pt-BR">{t('settings.locale.ptBR')}</option>
                  <option value="en">{t('settings.locale.en')}</option>
                </select>
              </div>
            </div>
          </section>

          {/* Gemini Dock */}
          <section className="space-y-3 border-t border-slate-800 pt-5">
            <div>
              <h3 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
                {t('settings.geminiDock.title')}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">{t('settings.geminiDock.subtitle')}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="hs-setting-on-undock"
                  className="mb-1 block text-xs font-medium text-slate-300"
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
                    setFeedback('idle');
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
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
                  className="mb-1 block text-xs font-medium text-slate-300"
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
                    setFeedback('idle');
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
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
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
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
                  setFeedback('idle');
                }}
                className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-500 focus:ring-indigo-500"
              />
              <span className="space-y-0.5 text-xs">
                <span className="block font-medium text-slate-200">
                  {t('settings.geminiDock.autoFullscreen')}
                </span>
                <span className="block text-slate-400">
                  {t('settings.geminiDock.autoFullscreenHint')}
                </span>
              </span>
            </label>

            <p className="rounded-md border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
              {t('settings.geminiDock.disclaimer')}
            </p>
          </section>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-slate-800 pt-4">
            <div className="text-xs">
              {feedback === 'saved' && (
                <span className="text-emerald-400">{t('settings.saved')}</span>
              )}
              {feedback === 'error' && <span className="text-rose-400">{t('settings.error')}</span>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {t('settings.close')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {saving ? t('settings.saving') : t('settings.save')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

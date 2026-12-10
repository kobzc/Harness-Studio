import {
  GEMINI_DOCK_ON_UNDOCK_MODES,
  GEMINI_DOCK_SPLIT_PRESETS,
  type GeminiDockOnUndock,
  type GeminiDockSettings,
  type GeminiDockSplitPreset,
} from '@hs/protocol';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo, isTauriRuntime } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runButton } from '../runs/RunDetails';
import { selectClass } from './parts';

/** The existing Gemini Dock fields; each change is applied and persisted at once by the caller. */
export function GeminiDockFields({
  value,
  onChange,
}: {
  value: GeminiDockSettings;
  onChange: (next: GeminiDockSettings) => void;
}) {
  const { t } = useT();
  const docked = useUiStore((s) => s.geminiDocked);
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const registered = useUiStore((s) => s.globalCapture);
  const open = useMutation({ mutationFn: () => coreCall('desktop.openGemini', {}) });
  const dock = useMutation({
    mutationFn: () => coreCall(docked ? 'desktop.undockGemini' : 'desktop.dockGemini', {}),
    onSuccess: (result) => useUiStore.getState().setGeminiDocked(result.docked),
  });
  const capture = useQuery({
    queryKey: ['settings', 'capture-shortcut'],
    queryFn: () => coreCall('settings.get', { key: 'capture_shortcut' }),
    enabled: ready && isTauriRuntime(),
  });
  const shortcut = useMutation({
    mutationFn: async (enabled: boolean) => {
      await coreCall('settings.set', { key: 'capture_shortcut', value: enabled });
      await capture.refetch();
      return coreCall('desktop.captureShortcut', {});
    },
    onSuccess: (result) => useUiStore.getState().setGlobalCapture(result.registered),
  });
  const error = dock.error ?? shortcut.error ?? open.error;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="hs-setting-on-undock" className="mb-1 block text-xs font-medium text-fg">
            {t('settings.geminiDock.onUndock')}
          </label>
          <select
            id="hs-setting-on-undock"
            value={value.onUndock}
            onChange={(e) => onChange({ ...value, onUndock: e.target.value as GeminiDockOnUndock })}
            className={selectClass()}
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
            value={value.splitPreset}
            onChange={(e) =>
              onChange({ ...value, splitPreset: e.target.value as GeminiDockSplitPreset })
            }
            className={selectClass()}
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
        className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-2 p-3"
      >
        <input
          id="hs-setting-auto-fullscreen"
          type="checkbox"
          checked={value.autoFullscreenOnDispatch}
          onChange={(e) => onChange({ ...value, autoFullscreenOnDispatch: e.target.checked })}
          className="mt-0.5 h-4 w-4 rounded border-line-strong bg-panel text-accent focus:ring-accent"
        />
        <span className="space-y-0.5 text-xs">
          <span className="block font-medium text-fg">
            {t('settings.geminiDock.autoFullscreen')}
          </span>
          <span className="block text-muted">{t('settings.geminiDock.autoFullscreenHint')}</span>
        </span>
      </label>

      <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-[11px] text-muted">
        {t('settings.geminiDock.disclaimer')}
      </p>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={capture.data === true}
          disabled={!ready || !isTauriRuntime() || shortcut.isPending}
          onChange={(event) => shortcut.mutate(event.currentTarget.checked)}
        />
        {t('gemini.capture')}
      </label>
      {capture.data === true && !registered && !shortcut.isPending && (
        <button className={runButton} type="button" onClick={() => shortcut.mutate(true)}>
          {t('gemini.retryShortcut')}
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className={runButton}
          type="button"
          disabled={dock.isPending || !isTauriRuntime()}
          onClick={() => dock.mutate()}
        >
          {t(docked ? 'gemini.restore' : 'gemini.dock')}
        </button>
        <button
          className={runButton}
          type="button"
          disabled={open.isPending}
          onClick={() => open.mutate()}
        >
          {t('next.openGemini')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </p>
      )}
    </div>
  );
}

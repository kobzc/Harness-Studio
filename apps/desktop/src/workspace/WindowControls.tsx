import { Copy, Minimize2, Minus, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { getWindowControlsTransport } from '../lib/windowControls';

const CAPTION =
  'grid h-full w-[46px] place-items-center text-chrome-fg transition-colors hover:bg-hover hover:text-fg focus-visible:bg-hover focus-visible:text-fg focus-visible:outline-none';

/**
 * Minimize, maximize/restore (exit full screen while in F11) and close, at the right of the
 * integrated title bar. Close asks the window to close, so the unsaved-edits guard still runs.
 */
export function WindowControls() {
  const { t } = useT();
  const [transport] = useState(getWindowControlsTransport);
  const [state, setState] = useState({ maximized: false, fullscreen: false });

  useEffect(() => {
    if (!transport) {
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;
    const refresh = () => {
      void Promise.all([transport.isMaximized(), transport.isFullscreen()]).then(
        ([maximized, fullscreen]) => {
          if (active) {
            setState({ maximized, fullscreen });
          }
        },
        () => undefined,
      );
    };
    refresh();
    transport.onResized(refresh).then(
      (stop) => {
        if (active) {
          unlisten = stop;
        } else {
          stop();
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
      unlisten?.();
    };
  }, [transport]);

  if (!transport) {
    return null;
  }

  const maximizeLabel = state.fullscreen
    ? t('workspace.window.exitFullscreen')
    : state.maximized
      ? t('workspace.window.restore')
      : t('workspace.window.maximize');
  const MaximizeIcon = state.fullscreen ? Minimize2 : state.maximized ? Copy : Square;

  return (
    <fieldset
      aria-label={t('workspace.window.label')}
      data-testid="window-controls"
      className="m-0 flex h-full min-w-0 shrink-0 items-stretch border-0 p-0"
    >
      <button
        type="button"
        onClick={() => void transport.minimize()}
        aria-label={t('workspace.window.minimize')}
        title={t('workspace.window.minimize')}
        className={CAPTION}
      >
        <Minus className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() =>
          void (state.fullscreen ? transport.setFullscreen(false) : transport.toggleMaximize())
        }
        aria-label={maximizeLabel}
        title={maximizeLabel}
        className={CAPTION}
      >
        <MaximizeIcon
          className={state.maximized && !state.fullscreen ? 'size-3 -scale-x-100' : 'size-3'}
          strokeWidth={1.6}
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        onClick={() => void transport.close()}
        aria-label={t('workspace.window.close')}
        title={t('workspace.window.close')}
        className={`${CAPTION} hover:bg-crit hover:text-accent-fg focus-visible:bg-crit focus-visible:text-accent-fg`}
      >
        <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </fieldset>
  );
}

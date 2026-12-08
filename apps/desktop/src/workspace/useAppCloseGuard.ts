import { useEffect } from 'react';
import { getAppWindowTransport } from '../lib/appWindow';
import { handleCloseRequested } from './appClose';

/** F5, Ctrl+R, Ctrl+Shift+R (and Ctrl+F5): a webview reload drops buffers and the Dispatcher thread. */
export function isReloadAccelerator(event: KeyboardEvent): boolean {
  if (event.key === 'F5') {
    return true;
  }
  return (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'r';
}

/**
 * Guards the app window (I1): the close button asks before dropping unsaved buffers and waits
 * for the layout save; the reload accelerators are blocked.
 */
export function useAppCloseGuard(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isReloadAccelerator(event)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);

    let active = true;
    let unlisten: (() => void) | undefined;
    getAppWindowTransport()
      ?.onCloseRequested(handleCloseRequested)
      .then(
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
      window.removeEventListener('keydown', onKeyDown, true);
      unlisten?.();
    };
  }, []);
}

import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from './core';

/** The part of a close-requested event the app uses (Tauri `CloseRequestedEvent`). */
export interface AppCloseEvent {
  preventDefault(): void;
}

/**
 * The main window's close lifecycle. In Tauri, `onCloseRequested` awaits the handler and destroys
 * the window unless it called `preventDefault()`; `destroy()` closes without asking again.
 */
export interface AppWindowTransport {
  onCloseRequested(handler: (event: AppCloseEvent) => Promise<void> | void): Promise<() => void>;
  destroy(): Promise<void>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(enabled: boolean): Promise<void>;
}

let customTransport: AppWindowTransport | null = null;
let changingFullscreen = false;

export async function toggleFullscreen(): Promise<void> {
  const window = getAppWindowTransport();
  if (!window || changingFullscreen) {
    return;
  }
  changingFullscreen = true;
  try {
    await window.setFullscreen(!(await window.isFullscreen()));
  } catch (error) {
    console.error('Could not toggle the native fullscreen mode', error);
  } finally {
    changingFullscreen = false;
  }
}

/** Test hook: a fake window (no Tauri). `null` restores the runtime default. */
export function setAppWindowTransport(transport: AppWindowTransport | null): void {
  customTransport = transport;
}

/** The active transport, or `null` outside Tauri (browser preview: nothing to guard). */
export function getAppWindowTransport(): AppWindowTransport | null {
  if (customTransport) {
    return customTransport;
  }
  if (!isTauriRuntime()) {
    return null;
  }
  return {
    onCloseRequested: (handler) => getCurrentWindow().onCloseRequested(handler),
    destroy: () => getCurrentWindow().destroy(),
    isFullscreen: () => getCurrentWindow().isFullscreen(),
    setFullscreen: (enabled) => getCurrentWindow().setFullscreen(enabled),
  };
}

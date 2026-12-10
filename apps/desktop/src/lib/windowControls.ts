import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from './core';

/**
 * Caption controls of the integrated title bar (the native title bar is off: `decorations: false`).
 * `close()` goes through Tauri's close-requested event, so the unsaved-edits guard of
 * `useAppCloseGuard` still decides whether the window really closes.
 */
export interface WindowControlsTransport {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(enabled: boolean): Promise<void>;
  /** Called after every resize (maximize, restore, Snap, F11). Resolves to the unlisten function. */
  onResized(handler: () => void): Promise<() => void>;
}

let customTransport: WindowControlsTransport | null = null;

/** Test hook: a fake window (no Tauri). `null` restores the runtime default. */
export function setWindowControlsTransport(transport: WindowControlsTransport | null): void {
  customTransport = transport;
}

/** The active transport, or `null` outside Tauri (browser preview: no caption buttons). */
export function getWindowControlsTransport(): WindowControlsTransport | null {
  if (customTransport) {
    return customTransport;
  }
  if (!isTauriRuntime()) {
    return null;
  }
  const window = getCurrentWindow();
  return {
    minimize: () => window.minimize(),
    toggleMaximize: () => window.toggleMaximize(),
    close: () => window.close(),
    isMaximized: () => window.isMaximized(),
    isFullscreen: () => window.isFullscreen(),
    setFullscreen: (enabled) => window.setFullscreen(enabled),
    onResized: (handler) => window.onResized(() => handler()),
  };
}

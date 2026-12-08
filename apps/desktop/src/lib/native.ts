import { open as dialogOpen } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { isTauriRuntime } from './core';

export interface NativeTransport {
  pickFolder(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  revealInFolder(path: string): Promise<void>;
}

let customTransport: NativeTransport | null = null;

export function setNativeTransport(transport: NativeTransport | null): void {
  customTransport = transport;
}

const tauriTransport: NativeTransport = {
  async pickFolder() {
    const selected = await dialogOpen({ directory: true, multiple: false });
    return typeof selected === 'string' ? selected : null;
  },
  openExternal: (url) => openUrl(url),
  revealInFolder: (path) => revealItemInDir(path),
};

function getTransport(): NativeTransport {
  if (customTransport) {
    return customTransport;
  }
  if (isTauriRuntime()) {
    return tauriTransport;
  }
  throw new Error('Native shell is unavailable outside Tauri (no native transport injected)');
}

/** Opens the native folder picker; resolves `null` when cancelled. */
export async function pickFolder(): Promise<string | null> {
  // E2E hook (ADR-0020): a build-time directory bypasses the OS dialog.
  const e2eDir = import.meta.env.VITE_HS_E2E_PICK_DIR;
  if (typeof e2eDir === 'string' && e2eDir.length > 0) {
    return e2eDir;
  }
  return getTransport().pickFolder();
}

/** Opens a URL with the OS handler. Allowed schemes are limited by the Tauri capability. */
export async function openExternal(url: string): Promise<void> {
  await getTransport().openExternal(url);
}

/** Reveals a file or folder in the OS file manager. */
export async function revealInFolder(path: string): Promise<void> {
  await getTransport().revealInFolder(path);
}

import type { Project } from '@hs/protocol';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime, toCoreError } from './core';

export interface NativeTransport {
  pickProject(): Promise<Project | null>;
  openProjectFile(rootPath: string, relPath: string, action: FileAction): Promise<void>;
}

export type FileAction = 'vscode' | 'reveal';

let customTransport: NativeTransport | null = null;

export function setNativeTransport(transport: NativeTransport | null): void {
  customTransport = transport;
}

const tauriTransport: NativeTransport = {
  async pickProject() {
    try {
      return await invoke<Project | null>('project_pick_and_register');
    } catch (error) {
      throw toCoreError(error);
    }
  },
  openProjectFile: (rootPath, relPath, action) =>
    invoke<void>('open_project_file', { rootPath, relPath, action }),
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

/** Opens the native picker and registers its selection without exposing a writable path argument. */
export async function pickProject(): Promise<Project | null> {
  return getTransport().pickProject();
}

/** The shell verifies the registered root and resolves the file before opening an OS handler. */
export async function openProjectFile(
  rootPath: string,
  relPath: string,
  action: FileAction,
): Promise<void> {
  await getTransport().openProjectFile(rootPath, relPath, action);
}

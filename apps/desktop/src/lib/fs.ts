import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { isTauriRuntime } from './core';

export interface FileEntry {
  path: string;
  name: string;
  isDir: boolean;
  sizeBytes: number;
}

export interface SearchHit {
  path: string;
  name: string;
  score: number;
}

export interface ReadFileResult {
  path: string;
  content: string | null;
  binary: boolean;
  truncated: boolean;
  sizeBytes: number;
}

export interface FsChangeEvent {
  rootPath: string;
  changedPaths: string[];
}

export interface FsTransport {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
}

let customFsTransport: FsTransport | null = null;

export function setFsTransport(transport: FsTransport | null): void {
  customFsTransport = transport;
}

function getActiveFsTransport(): FsTransport | null {
  if (customFsTransport) {
    return customFsTransport;
  }
  if (!isTauriRuntime()) {
    return null;
  }
  return {
    invoke: <T>(command: string, args?: Record<string, unknown>) => tauriInvoke<T>(command, args),
    listen: async <T>(event: string, handler: (payload: T) => void) => {
      const unlisten = await tauriListen<T>(event, (evt) => handler(evt.payload));
      return () => {
        unlisten();
      };
    },
  };
}

export async function fsListFiles(rootPath: string): Promise<FileEntry[]> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return [];
  }
  return transport.invoke<FileEntry[]>('fs_list_files', { rootPath });
}

export async function fsSearchFiles(
  rootPath: string,
  query: string,
  limit = 40,
): Promise<SearchHit[]> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return [];
  }
  return transport.invoke<SearchHit[]>('fs_search_files', { rootPath, query, limit });
}

export async function fsReadFile(
  rootPath: string,
  relPath: string,
  maxBytes?: number,
): Promise<ReadFileResult> {
  const transport = getActiveFsTransport();
  if (!transport) {
    throw new Error(`FS IPC unavailable outside Tauri runtime (path: ${relPath})`);
  }
  const args: Record<string, unknown> = { rootPath, relPath };
  if (maxBytes !== undefined) {
    args.maxBytes = maxBytes;
  }
  return transport.invoke<ReadFileResult>('fs_read_file', args);
}

export async function fsWatchProject(rootPath: string): Promise<void> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return;
  }
  await transport.invoke<void>('fs_watch_project', { rootPath });
}

export async function subscribeFsChanged(
  handler: (event: FsChangeEvent) => void,
): Promise<() => void> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return () => {};
  }
  return transport.listen<FsChangeEvent>('fs://changed', handler);
}

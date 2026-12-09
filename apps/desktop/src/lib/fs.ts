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
  /** Not valid UTF-8: `content` was decoded lossily and must never be saved back. */
  lossy: boolean;
  sizeBytes: number;
  /** Lowercase hex SHA-256 of the whole file on disk; `null` above the 16 MiB read ceiling. */
  hash: string | null;
}

export interface WriteFileResult {
  path: string;
  /** SHA-256 of the bytes now on disk. */
  hash: string;
  sizeBytes: number;
}

/** Stable codes of the Rust `fs_*` commands (ADR-0017, ADR-0022 §5). */
export const FS_ERROR_CODES = [
  'E_PATH_ESCAPES',
  'E_NOT_REGISTERED',
  'E_CORE_UNAVAILABLE',
  'E_RESERVED_NAME',
  'E_PROTECTED_PATH',
  'E_INVALID_NAME',
  'E_TOO_LARGE',
  'E_CONFLICT',
  'E_WRITE_RECOVERY',
  'E_EXISTS',
  'E_NOT_FOUND',
  'E_IS_DIRECTORY',
  'E_IO',
] as const;
export type FsErrorCode = (typeof FS_ERROR_CODES)[number];

/** A rejected `fs_*` command: `{ code, path?, detail? }` from Rust. */
export class FsError extends Error {
  readonly code: FsErrorCode;
  readonly path?: string;
  readonly detail?: string;

  constructor(code: FsErrorCode, path?: string, detail?: string) {
    super(detail ?? code);
    this.name = 'FsError';
    this.code = code;
    this.path = path;
    this.detail = detail;
  }
}

function isFsErrorCode(value: unknown): value is FsErrorCode {
  return (FS_ERROR_CODES as readonly unknown[]).includes(value);
}

/** Turns a rejected invoke payload into an `FsError` (unknown shapes become `E_IO`). */
export function toFsError(raw: unknown): FsError {
  if (raw instanceof FsError) {
    return raw;
  }
  if (typeof raw === 'object' && raw !== null && 'code' in raw) {
    const payload = raw as { code: unknown; path?: unknown; detail?: unknown };
    if (isFsErrorCode(payload.code)) {
      return new FsError(
        payload.code,
        typeof payload.path === 'string' ? payload.path : undefined,
        typeof payload.detail === 'string' ? payload.detail : undefined,
      );
    }
  }
  const detail = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : String(raw);
  return new FsError('E_IO', undefined, detail);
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

async function invokeFs<T>(
  transport: FsTransport,
  command: string,
  args: Record<string, unknown>,
): Promise<T> {
  try {
    return await transport.invoke<T>(command, args);
  } catch (error) {
    throw toFsError(error);
  }
}

export async function fsListFiles(rootPath: string): Promise<FileEntry[]> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return [];
  }
  return invokeFs<FileEntry[]>(transport, 'fs_list_files', { rootPath });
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
  return invokeFs<SearchHit[]>(transport, 'fs_search_files', { rootPath, query, limit });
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
  return invokeFs<ReadFileResult>(transport, 'fs_read_file', args);
}

export async function fsWatchProject(
  rootPath: string | null,
  projectId: string | null,
): Promise<void> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return;
  }
  await invokeFs<void>(transport, 'fs_watch_project', { rootPath, projectId });
}

export async function subscribeFsWatchDisconnected(
  handler: (projectId: string) => void,
): Promise<() => void> {
  const transport = getActiveFsTransport();
  if (!transport) {
    return () => {};
  }
  return transport.listen<string>('fs://watch-disconnected', handler);
}

/**
 * Saves a user edit (ADR-0017). `expectedHash` is the hash the editor read: a different file on
 * disk rejects with `E_CONFLICT`; `null` creates a new file only (`E_EXISTS` if it exists).
 */
export async function fsWriteFile(
  rootPath: string,
  relPath: string,
  content: string,
  expectedHash: string | null,
): Promise<WriteFileResult> {
  const transport = getActiveFsTransport();
  if (!transport) {
    throw new FsError('E_IO', relPath, 'FS IPC unavailable outside Tauri runtime');
  }
  return invokeFs<WriteFileResult>(transport, 'fs_write_file', {
    rootPath,
    relPath,
    content,
    expectedHash,
  });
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

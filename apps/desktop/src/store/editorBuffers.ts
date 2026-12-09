import { create } from 'zustand';
import { FsError, fsReadFile, fsWriteFile, type ReadFileResult, toFsError } from '../lib/fs';

/**
 * Editor buffers (ADR-0017 §7): one per open file, keyed by project root + relative path.
 * They live here, not in component state, so unsaved text survives a tab being unmounted by
 * the 8-tab cap or a project switch. Buffers hold LF text (what CodeMirror edits); the Rust
 * `fs_write_file` puts CRLF back for files that used it.
 */

/** Files above this open read-only (same limit as `fs_write_file`). */
export const EDITABLE_LIMIT_BYTES = 2 * 1024 * 1024;

export type ReadOnlyReason = 'binary' | 'tooLarge' | 'notUtf8';

export interface FileBuffer {
  rootPath: string;
  relPath: string;
  status: 'loading' | 'ready' | 'error';
  loadError: FsError | null;
  /** Text on disk at the last load/save (LF). */
  base: string;
  /** Hash on disk at the last load/save; sent as `expectedHash` on save. */
  hash: string | null;
  /** Current editor text (LF). */
  content: string;
  readOnly: ReadOnlyReason | null;
  sizeBytes: number;
  saving: boolean;
  saveError: FsError | null;
  /** The last save hit `E_CONFLICT`: the conflict dialog is open. */
  conflict: boolean;
  /** The watcher saw a different file on disk while the buffer was dirty. */
  changedOnDisk: boolean;
  /** Bumps whenever `content` is replaced from disk, so a mounted editor re-syncs. */
  revision: number;
}

/** A tab waiting for the "unsaved changes" confirmation. */
export interface PendingClose {
  tabId: string;
  key: string;
  projectId: string | null;
  saving: boolean;
}

/** The app window asked to close while buffers were dirty (I1). */
export interface PendingAppClose {
  /** "Salvar" was tried and at least one file did not save: the app stays open. */
  saveFailed: boolean;
  /** A save-all is running. */
  saving: boolean;
}

interface EditorBuffersState {
  buffers: Record<string, FileBuffer>;
  pendingClose: PendingClose | null;
  setPendingClose: (pending: PendingClose | null) => void;
  appClose: PendingAppClose | null;
  setAppClose: (appClose: PendingAppClose | null) => void;
  reset: () => void;
}

export const useEditorBuffers = create<EditorBuffersState>((set) => ({
  buffers: {},
  pendingClose: null,
  setPendingClose: (pendingClose) => set({ pendingClose }),
  appClose: null,
  setAppClose: (appClose) => set({ appClose }),
  reset: () => set({ buffers: {}, pendingClose: null, appClose: null }),
}));

export function bufferKey(rootPath: string, relPath: string): string {
  return `${rootPath}\u0000${relPath}`;
}

export function isDirty(buffer: FileBuffer | undefined | null): boolean {
  return (
    !!buffer &&
    buffer.status === 'ready' &&
    buffer.readOnly === null &&
    buffer.content !== buffer.base
  );
}

function getBuffer(key: string): FileBuffer | undefined {
  return useEditorBuffers.getState().buffers[key];
}

function patch(key: string, changes: Partial<FileBuffer>): void {
  useEditorBuffers.setState((state) => {
    const current = state.buffers[key];
    return current ? { buffers: { ...state.buffers, [key]: { ...current, ...changes } } } : {};
  });
}

function toLf(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function readOnlyReason(result: ReadFileResult): ReadOnlyReason | null {
  if (result.binary || result.content === null) {
    return 'binary';
  }
  if (result.truncated || result.hash === null) {
    return 'tooLarge';
  }
  return result.lossy ? 'notUtf8' : null;
}

function fromDisk(result: ReadFileResult, previous: FileBuffer): Partial<FileBuffer> {
  const text = toLf(result.content ?? '');
  return {
    status: 'ready',
    loadError: null,
    base: text,
    content: text,
    hash: result.hash,
    readOnly: readOnlyReason(result),
    sizeBytes: result.sizeBytes,
    saveError: null,
    conflict: false,
    changedOnDisk: false,
    revision: previous.revision + 1,
  };
}

function readForEditor(rootPath: string, relPath: string): Promise<ReadFileResult> {
  return fsReadFile(rootPath, relPath, EDITABLE_LIMIT_BYTES);
}

async function load(key: string): Promise<void> {
  const buffer = getBuffer(key);
  if (!buffer) {
    return;
  }
  try {
    const result = await readForEditor(buffer.rootPath, buffer.relPath);
    const current = getBuffer(key);
    if (current) {
      patch(key, fromDisk(result, current));
    }
  } catch (error) {
    patch(key, { status: 'error', loadError: toFsError(error) });
  }
}

/** Opens (or re-uses) the buffer of a file; a failed load is retried on the next open. */
export async function openBuffer(rootPath: string, relPath: string): Promise<void> {
  const key = bufferKey(rootPath, relPath);
  const existing = getBuffer(key);
  if (existing && existing.status !== 'error') {
    return;
  }
  const fresh: FileBuffer = {
    rootPath,
    relPath,
    status: 'loading',
    loadError: null,
    base: '',
    hash: null,
    content: '',
    readOnly: null,
    sizeBytes: 0,
    saving: false,
    saveError: null,
    conflict: false,
    changedOnDisk: false,
    revision: existing?.revision ?? 0,
  };
  useEditorBuffers.setState((state) => ({ buffers: { ...state.buffers, [key]: fresh } }));
  await load(key);
}

export function setBufferContent(key: string, content: string): void {
  const buffer = getBuffer(key);
  if (buffer && buffer.content !== content) {
    patch(key, { content });
  }
}

/** Forgets a buffer (tab closed or edits discarded). */
export function dropBuffer(key: string): void {
  useEditorBuffers.setState((state) => {
    if (!(key in state.buffers)) {
      return {};
    }
    const buffers = { ...state.buffers };
    delete buffers[key];
    return { buffers };
  });
}

export type SaveOutcome = 'saved' | 'conflict' | 'error' | 'noop';

async function write(key: string, expectedHash: string | null): Promise<SaveOutcome> {
  const buffer = getBuffer(key);
  if (buffer?.status !== 'ready' || buffer.readOnly !== null || buffer.saving) {
    return 'noop';
  }
  const sent = buffer.content;
  patch(key, { saving: true, saveError: null });
  try {
    const result = await fsWriteFile(buffer.rootPath, buffer.relPath, sent, expectedHash);
    patch(key, {
      saving: false,
      base: sent,
      hash: result.hash,
      sizeBytes: result.sizeBytes,
      conflict: false,
      changedOnDisk: false,
    });
    return 'saved';
  } catch (raw) {
    const error = toFsError(raw);
    if (error.code === 'E_CONFLICT') {
      patch(key, { saving: false, conflict: true });
      return 'conflict';
    }
    patch(key, { saving: false, saveError: error });
    return 'error';
  }
}

/** `Ctrl+S`: writes the buffer against the hash it was read with. */
export function saveBuffer(key: string): Promise<SaveOutcome> {
  return write(key, getBuffer(key)?.hash ?? null);
}

/** "Sobrescrever": re-reads the current hash on disk and writes the buffer over it. */
export async function overwriteWithMine(key: string): Promise<SaveOutcome> {
  const buffer = getBuffer(key);
  if (!buffer) {
    return 'noop';
  }
  let currentHash: string | null;
  try {
    currentHash = (await readForEditor(buffer.rootPath, buffer.relPath)).hash;
  } catch (raw) {
    const error = toFsError(raw);
    if (error.code !== 'E_NOT_FOUND') {
      patch(key, { saveError: error });
      return 'error';
    }
    // Deleted on disk: recreate it.
    currentHash = null;
  }
  return write(key, currentHash);
}

/** "Recarregar do disco": drops the edits and loads the file again. */
export async function reloadFromDisk(key: string): Promise<void> {
  const buffer = getBuffer(key);
  if (!buffer || buffer.saving) {
    return;
  }
  try {
    const result = await readForEditor(buffer.rootPath, buffer.relPath);
    const current = getBuffer(key);
    if (current === buffer) {
      patch(key, fromDisk(result, current));
    }
  } catch (error) {
    if (getBuffer(key) === buffer) {
      patch(key, { loadError: toFsError(error), conflict: false });
    }
  }
}

export function dismissConflict(key: string): void {
  patch(key, { conflict: false });
}

/**
 * The disk-changed banner's "Sobrescrever" never writes at once: it opens the same confirmation
 * as a save conflict (I3).
 */
export function requestOverwrite(key: string): void {
  patch(key, { conflict: true });
}

/**
 * "Comparar" from the conflict dialog: closes the dialog but keeps the file flagged as changed on
 * disk, so the banner (Recarregar / Sobrescrever) stays reachable while comparing.
 */
export function compareInsteadOfResolving(key: string): void {
  patch(key, { conflict: false, changedOnDisk: true });
}

/** The file's current text on disk (LF), or `null` when it was deleted. Other failures throw. */
export async function readDiskText(key: string): Promise<string | null> {
  const buffer = getBuffer(key);
  if (!buffer) {
    return null;
  }
  try {
    const result = await readForEditor(buffer.rootPath, buffer.relPath);
    return toLf(result.content ?? '');
  } catch (raw) {
    const error = toFsError(raw);
    if (error.code === 'E_NOT_FOUND') {
      return null;
    }
    throw error;
  }
}

/**
 * Watcher (`fs://changed`): a clean buffer whose file changed reloads silently; a dirty one is
 * flagged "changed on disk". Events whose hash matches the buffer (e.g. our own save) are no-ops.
 */
export async function diskChanged(
  rootPath: string,
  changedPaths: readonly string[],
): Promise<void> {
  const changed = new Set(changedPaths);
  const affected = Object.entries(useEditorBuffers.getState().buffers).filter(
    ([, buffer]) =>
      buffer.rootPath === rootPath && buffer.status === 'ready' && changed.has(buffer.relPath),
  );
  await Promise.all(
    affected.map(async ([key, buffer]) => {
      let result: ReadFileResult | null;
      try {
        result = await readForEditor(buffer.rootPath, buffer.relPath);
      } catch {
        result = null;
      }
      const current = getBuffer(key);
      if (current?.status !== 'ready' || result?.hash === current.hash) {
        return;
      }
      if (isDirty(current)) {
        patch(key, { changedOnDisk: true });
      } else if (result) {
        patch(key, fromDisk(result, current));
      } else {
        patch(key, { status: 'error', loadError: new FsError('E_NOT_FOUND', current.relPath) });
      }
    }),
  );
}

import type { Project, WorktreeInfo } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { expect, vi } from 'vitest';
import {
  type CoreNotificationPayload,
  type CoreStatus,
  coreCall,
  setCoreTransport,
} from '../lib/core';
import { type FileEntry, type FsChangeEvent, type ReadFileResult, setFsTransport } from '../lib/fs';
import { type NativeTransport, setNativeTransport } from '../lib/native';
import { layoutKeyFor, useLayoutStore } from '../store/layout';

/** Test-only helpers: a fake core transport (no Tauri, no CLI) and a fresh QueryClient. */

export const PROJECT_A: Project = {
  id: 'p1',
  name: 'alpha-repo',
  rootPath: 'C:\\work\\alpha-repo',
  allowedProviders: ['codex', 'antigravity', 'claude'],
  createdAt: '2026-12-01T00:00:00.000Z',
};

export const PROJECT_B: Project = {
  id: 'p2',
  name: 'beta-repo',
  rootPath: 'C:\\work\\beta-repo',
  allowedProviders: ['codex'],
  createdAt: '2026-12-02T00:00:00.000Z',
};

export const MAIN_WORKTREE: WorktreeInfo = {
  path: PROJECT_A.rootPath,
  headSha: 'abc1234',
  branch: 'feature/shell',
  isMain: true,
};

/** An RPC failure shaped like the core's: `data.code` plus optional `data.path`/`data.project`. */
export function rpcError(code: string, message: string, data: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), { data: { code, ...data } });
}

export interface FakeNative {
  pickFolder: ReturnType<typeof vi.fn>;
}

/** Fake native shell: `pickFolder` resolves the given path (or `null` = dialog cancelled). */
export function installFakeNative(picked: string | null): FakeNative {
  const pickFolder = vi.fn(async () => picked);
  setNativeTransport({
    async pickProject() {
      const rootPath = await pickFolder();
      return rootPath ? coreCall('projects.add', { rootPath, exactRoot: true }) : null;
    },
    openProjectFile: vi.fn(async () => {}),
  } satisfies NativeTransport);
  return { pickFolder };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export type RpcHandler = (params: Record<string, unknown>) => unknown;

export interface FakeCoreOptions {
  status?: CoreStatus;
  settings?: Record<string, unknown>;
  handlers?: Record<string, RpcHandler>;
}

export interface FakeCore {
  invoke: ReturnType<typeof vi.fn>;
  settings: Map<string, unknown>;
  emitStatus: (status: CoreStatus) => void;
  emitNotification: (notification: CoreNotificationPayload) => void;
  calls: (method: string) => Array<Record<string, unknown>>;
}

export function installFakeCore(options: FakeCoreOptions = {}): FakeCore {
  const settings = new Map<string, unknown>(Object.entries(options.settings ?? {}));
  const statusListeners = new Set<(status: CoreStatus) => void>();
  const notificationListeners = new Set<(notification: CoreNotificationPayload) => void>();
  const handlers: Record<string, RpcHandler> = {
    'settings.get': (params) => {
      const key = String(params.key);
      return settings.has(key) ? structuredClone(settings.get(key)) : null;
    },
    'settings.set': (params) => {
      settings.set(String(params.key), structuredClone(params.value));
      return {};
    },
    'projects.list': () => [PROJECT_A, PROJECT_B],
    'projects.setActive': () => ({}),
    'projects.recent': () => [PROJECT_A, PROJECT_B],
    'projects.open': (params) =>
      [PROJECT_A, PROJECT_B].find((project) => project.id === params.id) ?? PROJECT_A,
    'projects.add': () => PROJECT_B,
    'projects.clearRecent': () => ({}),
    'git.worktrees': () => [MAIN_WORKTREE],
    'git.status': () => [],
    'attestations.list': () => [],
    'attestations.set': () => ({}),
    'routing.get': () => null,
    'dispatch.options': () => [],
    'quota.list': () => [],
    'capabilities.list': () => [],
    ...options.handlers,
  };

  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    if (command === 'core_status') {
      return options.status ?? { state: 'ready' };
    }
    if (command === 'core_restart') {
      return undefined;
    }
    if (command !== 'core_call' || !args) {
      return {};
    }
    const method = String(args.method);
    const handler = handlers[method];
    if (!handler) {
      return {};
    }
    return handler((args.params ?? {}) as Record<string, unknown>);
  });

  setCoreTransport({
    invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
    listen: async <T>(event: string, handler: (payload: T) => void) => {
      if (event === 'core://status') {
        const listener = handler as unknown as (status: CoreStatus) => void;
        statusListeners.add(listener);
        return () => {
          statusListeners.delete(listener);
        };
      }
      if (event === 'core://notification') {
        const listener = handler as unknown as (notification: CoreNotificationPayload) => void;
        notificationListeners.add(listener);
        return () => {
          notificationListeners.delete(listener);
        };
      }
      return () => {};
    },
  });

  return {
    invoke,
    settings,
    emitNotification: (notification) => {
      for (const listener of notificationListeners) {
        listener(notification);
      }
    },
    emitStatus: (status) => {
      for (const listener of statusListeners) {
        listener(status);
      }
    },
    calls: (method) =>
      invoke.mock.calls
        .filter(([command, args]) => command === 'core_call' && args?.method === method)
        .map(([, args]) => (args?.params ?? {}) as Record<string, unknown>),
  };
}

export interface FakeFs {
  files: Map<string, Map<string, { content: string; hash: string }>>;
  invoke: ReturnType<typeof vi.fn>;
  /** Simulates another program writing a file (new hash) and the watcher reporting it. */
  externalWrite: (rootPath: string, path: string, content: string) => void;
  /** Fires `fs://changed` for the given paths. */
  emitChange: (rootPath: string, paths: string[]) => void;
  calls: (command: string) => Array<Record<string, unknown>>;
}

/**
 * Fake Rust fs commands over in-memory projects (no Tauri): list, read (with hashes), write
 * (hash check: `E_CONFLICT` / `E_EXISTS`, like `fs_write_file`), watch and `fs://changed`.
 */
export function installFakeFs(
  initial: Record<string, Record<string, string>>,
  beforeWrite?: () => Promise<void>,
): FakeFs {
  let counter = 0;
  const nextHash = () => {
    counter += 1;
    return `hash-${counter}`;
  };
  const files = new Map(
    Object.entries(initial).map(([rootPath, entries]) => [
      rootPath,
      new Map(
        Object.entries(entries).map(([path, content]) => [path, { content, hash: nextHash() }]),
      ),
    ]),
  );
  const listeners = new Set<(payload: FsChangeEvent) => void>();

  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    const relPath = String(args.relPath ?? '');
    const project = files.get(String(args.rootPath ?? ''));
    switch (command) {
      case 'fs_list_files': {
        const dirs = new Set<string>();
        for (const path of project?.keys() ?? []) {
          const parts = path.split('/');
          for (let i = 1; i < parts.length; i += 1) {
            dirs.add(parts.slice(0, i).join('/'));
          }
        }
        return [
          ...[...dirs].map((path) => ({ path, name: path, isDir: true, sizeBytes: 0 })),
          ...[...(project?.entries() ?? [])].map(([path, file]) => ({
            path,
            name: path.slice(path.lastIndexOf('/') + 1),
            isDir: false,
            sizeBytes: file.content.length,
          })),
        ] satisfies FileEntry[];
      }
      case 'fs_read_file': {
        const file = project?.get(relPath);
        if (!file) {
          throw { code: 'E_NOT_FOUND', path: relPath };
        }
        return {
          path: relPath,
          content: file.content,
          binary: false,
          truncated: false,
          lossy: false,
          sizeBytes: file.content.length,
          hash: file.hash,
        } satisfies ReadFileResult;
      }
      case 'fs_write_file': {
        if (!project) {
          throw { code: 'E_NOT_FOUND', path: relPath };
        }
        const file = project?.get(relPath);
        const expected = args.expectedHash ?? null;
        if (expected === null && file) {
          throw { code: 'E_EXISTS', path: relPath };
        }
        if (expected !== null && file?.hash !== expected) {
          throw { code: 'E_CONFLICT', path: relPath, detail: 'changed on disk' };
        }
        if (beforeWrite) {
          await beforeWrite();
        }
        const hash = nextHash();
        project.set(relPath, { content: String(args.content), hash });
        return { path: relPath, hash, sizeBytes: String(args.content).length };
      }
      default:
        return undefined;
    }
  });

  const emitChange = (rootPath: string, paths: string[]) => {
    for (const listener of listeners) {
      listener({ rootPath, changedPaths: paths });
    }
  };

  setFsTransport({
    invoke: invoke as unknown as <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
    listen: async <T>(event: string, handler: (payload: T) => void) => {
      if (event !== 'fs://changed') {
        return () => {};
      }
      const listener = handler as unknown as (payload: FsChangeEvent) => void;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });

  return {
    files,
    invoke,
    externalWrite: (rootPath, path, content) => {
      const project = files.get(rootPath);
      if (!project) {
        throw new Error('Missing fake project');
      }
      project.set(path, { content, hash: nextHash() });
    },
    emitChange,
    calls: (command) =>
      invoke.mock.calls
        .filter(([name]) => name === command)
        .map(([, args]) => (args ?? {}) as Record<string, unknown>),
  };
}

export function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    ...render(createElement(QueryClientProvider, { client }, ui)),
  };
}

/**
 * Waits until the shell has read `layout:<key>` from the fake core and applied it, so later
 * interactions are not replaced by the loaded layout.
 */
export async function waitForLayoutLoad(core: FakeCore, key = 'layout:_none'): Promise<void> {
  await waitFor(() => {
    expect(core.calls('settings.get').map((params) => params.key)).toContain(key);
    expect(layoutKeyFor(useLayoutStore.getState().layoutProjectId)).toBe(key);
  });
  await act(async () => {});
}

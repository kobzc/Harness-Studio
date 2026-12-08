import type { Project, WorktreeInfo } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { expect, vi } from 'vitest';
import { type CoreStatus, setCoreTransport } from '../lib/core';
import { type NativeTransport, setNativeTransport } from '../lib/native';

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
    pickFolder,
    openExternal: vi.fn(async () => {}),
    revealInFolder: vi.fn(async () => {}),
  } satisfies NativeTransport);
  return { pickFolder };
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
  calls: (method: string) => Array<Record<string, unknown>>;
}

export function installFakeCore(options: FakeCoreOptions = {}): FakeCore {
  const settings = new Map<string, unknown>(Object.entries(options.settings ?? {}));
  const statusListeners = new Set<(status: CoreStatus) => void>();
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
      return () => {};
    },
  });

  return {
    invoke,
    settings,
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
  await waitFor(() =>
    expect(core.calls('settings.get').map((params) => params.key)).toContain(key),
  );
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

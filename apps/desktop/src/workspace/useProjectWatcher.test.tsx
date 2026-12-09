import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { FsError, type FsTransport, setFsTransport } from '../lib/fs';
import { PROJECTS_KEY } from '../lib/projects';
import { useUiStore } from '../store/ui';
import { installFakeCore, PROJECT_A, PROJECT_B } from './test-utils';
import { useProjectWatcher } from './useProjectWatcher';

afterEach(() => {
  cleanup();
  setFsTransport(null);
  setCoreTransport(null);
  useUiStore.getState().reset();
  vi.useRealTimers();
});

function mountWatcher() {
  vi.useFakeTimers();
  installFakeCore();
  const ui = useUiStore.getState();
  ui.setCoreStatus({ state: 'ready' });
  ui.setActiveProjectId(PROJECT_A.id);
  const invoke = vi.fn<FsTransport['invoke']>();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(PROJECTS_KEY, [PROJECT_A, PROJECT_B]);
  setFsTransport({
    invoke: async <T,>(command: string, args?: Record<string, unknown>) =>
      (await invoke(command, args)) as T,
    listen: async () => () => {},
  });

  return {
    invoke,
    run: () =>
      act(async () => {
        renderHook(() => useProjectWatcher(), {
          wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
          ),
        });
      }),
  };
}

it('reauthorizes after the pipe dies before installation and stops retrying a revoked project', async () => {
  const { invoke, run } = mountWatcher();
  invoke
    .mockRejectedValueOnce(new FsError('E_CORE_UNAVAILABLE'))
    .mockRejectedValueOnce(new FsError('E_NOT_REGISTERED'));
  await run();
  expect(invoke).toHaveBeenCalledTimes(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });

  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith('fs_watch_project', {
    projectId: PROJECT_A.id,
    rootPath: PROJECT_A.rootPath,
  });
});

it('cancels transport retries from a project that lost selection', async () => {
  const { invoke, run } = mountWatcher();
  invoke.mockRejectedValueOnce(new FsError('E_CORE_UNAVAILABLE'));
  await run();

  await act(async () => useUiStore.getState().setActiveProjectId(PROJECT_B.id));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });

  expect(invoke.mock.calls).toEqual([
    ['fs_watch_project', { projectId: PROJECT_A.id, rootPath: PROJECT_A.rootPath }],
    ['fs_watch_project', { projectId: PROJECT_B.id, rootPath: PROJECT_B.rootPath }],
  ]);
});

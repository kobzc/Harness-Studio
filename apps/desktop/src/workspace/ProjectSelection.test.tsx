import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useProjectActions } from '../lib/projects';
import { useUiStore } from '../store/ui';
import { deferred, installFakeCore, PROJECT_A, PROJECT_B } from './test-utils';
import { useCoreBootstrap } from './useCoreBootstrap';

function renderSelection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(() => ({ hydrated: useCoreBootstrap(), ...useProjectActions() }), { wrapper }),
  };
}

beforeEach(() => {
  useUiStore.getState().reset();
});

afterEach(() => {
  cleanup();
  setCoreTransport(null);
});

it('does not let delayed bootstrap reselect an older registered project', async () => {
  const list = deferred<unknown>();
  const core = installFakeCore({
    settings: { active_project_id: PROJECT_A.id },
    handlers: { 'projects.list': () => list.promise },
  });
  const { result } = renderSelection();
  await waitFor(() => expect(core.calls('projects.list')).toHaveLength(1));
  await act(async () => expect(await result.current.openProject(PROJECT_B.id)).toBe(true));
  await act(async () => list.resolve([PROJECT_A, PROJECT_B]));
  expect(result.current.hydrated).toBe(true);
  expect(useUiStore.getState().activeProjectId).toBe(PROJECT_B.id);
});

it('does not persist a stale bootstrap cleanup after a new project has opened', async () => {
  const list = deferred<unknown>();
  const core = installFakeCore({
    settings: { active_project_id: 'removed-project' },
    handlers: { 'projects.list': () => list.promise },
  });
  const { result } = renderSelection();
  await waitFor(() => expect(core.calls('projects.list')).toHaveLength(1));
  await act(async () => expect(await result.current.openProject(PROJECT_B.id)).toBe(true));
  await act(async () => list.resolve([PROJECT_A, PROJECT_B]));
  expect(result.current.hydrated).toBe(true);
  expect(core.calls('settings.set')).toEqual([]);
  expect(useUiStore.getState().activeProjectId).toBe(PROJECT_B.id);
});

it('checks the selection again after refreshing the project queries', async () => {
  installFakeCore();
  const { client, result } = renderSelection();
  await waitFor(() => expect(result.current.hydrated).toBe(true));
  const refresh = deferred<void>();
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockReturnValueOnce(refresh.promise);
  let first: Promise<boolean> = Promise.resolve(false);
  await act(async () => {
    first = result.current.openProject(PROJECT_A.id);
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
  await act(async () => expect(await result.current.openProject(PROJECT_B.id)).toBe(true));
  await act(async () => refresh.resolve());
  expect.soft(await first).toBe(false);
  expect(useUiStore.getState().activeProjectId).toBe(PROJECT_B.id);
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CoreStatus, setCoreTransport } from '../lib/core';
import { useUiStore } from '../store/ui';
import { useCoreBootstrap } from './useCoreBootstrap';

/**
 * A fake supervisor whose `core://status` listener registration resolves only when the test says
 * so, to reproduce the startup race: the core becomes ready after the UI read the status but before
 * its listener is registered.
 */
function installRacyCore() {
  let state: CoreStatus = { state: 'starting' };
  const listeners = new Set<(status: CoreStatus) => void>();
  const pendingRegistrations: Array<() => void> = [];
  setCoreTransport({
    invoke: async <T,>(command: string) => {
      if (command === 'core_status') {
        return structuredClone(state) as T;
      }
      return null as T;
    },
    listen: <T,>(event: string, handler: (payload: T) => void) =>
      new Promise<() => void>((resolve) => {
        if (event !== 'core://status') {
          resolve(() => {});
          return;
        }
        pendingRegistrations.push(() => {
          const listener = handler as unknown as (status: CoreStatus) => void;
          listeners.add(listener);
          resolve(() => listeners.delete(listener));
        });
      }),
  });
  return {
    transition(next: CoreStatus) {
      state = next;
      for (const listener of listeners) {
        listener(next);
      }
    },
    registerListeners() {
      for (const register of pendingRegistrations.splice(0)) {
        register();
      }
    },
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

describe('useCoreBootstrap startup race (I2)', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
  });
  afterEach(() => {
    setCoreTransport(null);
  });

  it('does not stay on "starting" when ready is emitted before the status listener registers', async () => {
    const core = installRacyCore();
    renderHook(() => useCoreBootstrap(), { wrapper });

    // Let any status read issued at mount resolve with the "starting" snapshot.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // The core becomes ready while no listener is registered yet: that event reaches nobody.
    core.transition({ state: 'ready' });
    await act(async () => {
      core.registerListeners();
      await Promise.resolve();
    });

    await waitFor(() => expect(useUiStore.getState().coreStatus.state).toBe('ready'));
  });

  it('a status event received after the read was issued is not overwritten by the older snapshot', async () => {
    const core = installRacyCore();
    renderHook(() => useCoreBootstrap(), { wrapper });
    await act(async () => {
      core.registerListeners();
      await Promise.resolve();
    });
    await act(async () => {
      core.transition({ state: 'crashed', detail: 'restarts_exhausted' });
      await Promise.resolve();
    });
    await waitFor(() => expect(useUiStore.getState().coreStatus.state).toBe('crashed'));
  });
});

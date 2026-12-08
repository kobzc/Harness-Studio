import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useUiStore } from '../store/ui';
import { installFakeCore, rpcError } from '../workspace/test-utils';
import { quotaWindow } from './fixtures';
import { useQuotaFaultStore } from './quotaFault';
import {
  applyQuotaUpdate,
  mergeQuotaUpdate,
  useQuota,
  useQuotaFault,
  useQuotaRefresh,
} from './useQuota';

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('mergeQuotaUpdate', () => {
  const codex = quotaWindow();
  const claude = quotaWindow({ providerId: 'claude', plan: 'claude:pro', bucket: 'claude' });

  it('keeps the other window and bucket when a same-provider delta only updates 5h', () => {
    const fresh = quotaWindow({ remainingFraction: 0.1, usedPct: 90 });
    const weekly = quotaWindow({ window: '7d' });
    const otherBucket = quotaWindow({ bucket: 'codex-extra' });
    expect(
      mergeQuotaUpdate([codex, weekly, otherBucket, claude], {
        kind: 'delta',
        providerId: 'codex',
        windows: [fresh],
      }),
    ).toEqual([fresh, weekly, otherBucket, claude]);
  });

  it('merges an all-provider refresh and treats the empty result as no changes', () => {
    expect(mergeQuotaUpdate([codex], { kind: 'delta', windows: [claude] })).toEqual([
      codex,
      claude,
    ]);
    expect(mergeQuotaUpdate([codex, claude], { kind: 'delta', windows: [] })).toEqual([
      codex,
      claude,
    ]);
  });
});

describe('useQuota', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useQuotaFaultStore.getState().clear();
    setCoreTransport(null);
  });

  it('lists quota when the core is ready and does not call before', async () => {
    const core = installFakeCore({ handlers: { 'quota.list': () => [quotaWindow()] } });
    const client = newClient();
    const { result } = renderHook(() => useQuota(), { wrapper: wrapper(client) });
    expect(core.calls('quota.list')).toHaveLength(0);
    act(() => useUiStore.getState().setCoreStatus({ state: 'ready' }));
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(core.calls('quota.list')).toHaveLength(1);
  });

  it('applyQuotaUpdate updates the cache in place and clears a fault', async () => {
    installFakeCore({ handlers: { 'quota.list': () => [quotaWindow()] } });
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    const client = newClient();
    const { result } = renderHook(() => useQuota(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    useQuotaFaultStore.getState().set('scheduler_unavailable');
    act(() => {
      applyQuotaUpdate(client, {
        kind: 'delta',
        providerId: 'codex',
        windows: [quotaWindow({ remainingFraction: 0.15, usedPct: 85 })],
      });
    });
    await waitFor(() => expect(result.current.data?.[0]?.remainingFraction).toBe(0.15));
    expect(useQuotaFaultStore.getState().fault).toBeNull();
  });

  it('an update before the first list does not fabricate a partial cache', () => {
    const client = newClient();
    applyQuotaUpdate(client, { kind: 'delta', providerId: 'codex', windows: [quotaWindow()] });
    expect(client.getQueryData(['quota'])).toBeUndefined();
  });
});

describe('useQuotaRefresh', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useQuotaFaultStore.getState().clear();
    useUiStore.getState().setCoreStatus({ state: 'ready' });
  });

  it('calls quota.refresh for the provider and stores the answer', async () => {
    const core = installFakeCore({
      handlers: {
        'quota.list': () => [quotaWindow()],
        'quota.refresh': () => [quotaWindow({ remainingFraction: 0.5, usedPct: 50 })],
      },
    });
    const client = newClient();
    const { result } = renderHook(() => ({ q: useQuota(), r: useQuotaRefresh() }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.q.data).toHaveLength(1));
    await act(async () => {
      await result.current.r.refresh('codex');
    });
    expect(core.calls('quota.refresh')).toEqual([{ provider: 'codex' }]);
    await waitFor(() => expect(result.current.q.data?.[0]?.remainingFraction).toBe(0.5));
  });

  it('turns E_SCHEDULER_UNAVAILABLE into an explicit fault', async () => {
    installFakeCore({
      handlers: {
        'quota.list': () => [],
        'quota.refresh': () => {
          throw rpcError('E_SCHEDULER_UNAVAILABLE', 'no scheduler');
        },
      },
    });
    const client = newClient();
    const { result } = renderHook(() => ({ r: useQuotaRefresh(), f: useQuotaFault() }), {
      wrapper: wrapper(client),
    });
    await act(async () => {
      await result.current.r.refresh('codex');
    });
    expect(result.current.f).toBe('scheduler_unavailable');
  });

  it('other refresh failures become a generic fault', async () => {
    installFakeCore({
      handlers: {
        'quota.list': () => [],
        'quota.refresh': () => {
          throw new Error('boom');
        },
      },
    });
    const client = newClient();
    const { result } = renderHook(() => ({ r: useQuotaRefresh(), f: useQuotaFault() }), {
      wrapper: wrapper(client),
    });
    await act(async () => {
      await result.current.r.refresh();
    });
    expect(result.current.f).toBe('failed');
  });
});

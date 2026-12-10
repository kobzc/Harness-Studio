import {
  type ProviderId,
  type QuotaWindow,
  quotaAtTime,
  type RpcNotifications,
} from '@hs/protocol';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { coreCall, coreErrorInfo } from '../lib/core';
import { useUiStore } from '../store/ui';
import { type QuotaFault, useQuotaFaultStore } from './quotaFault';

export const QUOTA_QUERY_KEY = ['quota'] as const;

function faultOf(error: unknown): QuotaFault {
  return coreErrorInfo(error).code === 'E_SCHEDULER_UNAVAILABLE'
    ? 'scheduler_unavailable'
    : 'failed';
}

/** A delta only updates the named provider, bucket and window combinations. */
export function mergeQuotaUpdate(
  previous: readonly QuotaWindow[],
  update: RpcNotifications['quota.updated'],
): QuotaWindow[] {
  const keyOf = (window: QuotaWindow) =>
    JSON.stringify([window.providerId, window.bucket, window.window]);
  const merged = new Map(previous.map((window) => [keyOf(window), window]));
  const now = Date.now();
  for (const window of update.windows) {
    const key = keyOf(window);
    const current = merged.get(key);
    if (!current?.readAt || !window.readAt || current.readAt <= window.readAt) {
      merged.set(key, quotaAtTime(window, now));
    }
  }
  return [...merged.values()];
}

/**
 * Applies a `quota.updated` notification to the cache. Before the first `quota.list` answer there
 * is nothing to merge into, and a partial list must not pass for the full one, so it only refetches.
 */
export function applyQuotaUpdate(client: QueryClient, update: RpcNotifications['quota.updated']) {
  useQuotaFaultStore.getState().clear();
  const previous = client.getQueryData<QuotaWindow[]>(QUOTA_QUERY_KEY);
  if (previous === undefined) {
    void client.invalidateQueries({ queryKey: QUOTA_QUERY_KEY });
    return;
  }
  client.setQueryData(QUOTA_QUERY_KEY, mergeQuotaUpdate(previous, update));
}

/** `quota.list` once the core is ready; later changes arrive through `quota.updated`. */
export function useQuota() {
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery({
    queryKey: QUOTA_QUERY_KEY,
    enabled: coreReady,
    queryFn: async () => {
      try {
        const windows = await coreCall('quota.list', {});
        useQuotaFaultStore.getState().clear();
        const now = Date.now();
        return windows.map((window) => quotaAtTime(window, now));
      } catch (error) {
        useQuotaFaultStore.getState().set(faultOf(error));
        throw error;
      }
    },
  });
}

/** The explicit error state shared by the orbs (`E_SCHEDULER_UNAVAILABLE` or a failed refresh). */
export function useQuotaFault(): QuotaFault | null {
  return useQuotaFaultStore((s) => s.fault);
}

/** `quota.refresh` for one harness (or all) returns a delta, like `quota.updated`. */
export function useQuotaRefresh() {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (provider?: ProviderId) =>
      coreCall('quota.refresh', provider === undefined ? {} : { provider }),
    onSuccess: (windows, provider) => {
      applyQuotaUpdate(client, { kind: 'delta', providerId: provider, windows });
    },
    onError: (error) => {
      useQuotaFaultStore.getState().set(faultOf(error));
    },
  });
  return {
    refresh: (provider?: ProviderId) => mutation.mutateAsync(provider).catch(() => undefined),
    isRefreshing: mutation.isPending,
  };
}

import {
  type AttestationRow,
  PROVIDER_IDS,
  type Project,
  type ProviderId,
  type QuotaWindow,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { coreCall, subscribeCoreNotification } from '../../lib/core';
import { translate } from '../../lib/i18n';
import { useUiStore, VIEW_IDS } from '../../store/ui';
import { AttestationCard, type AttestationTogglePayload } from './AttestationCard';
import { QuotaCard } from './QuotaCard';

export interface OverviewViewProps {
  projects?: Project[];
  now?: Date | number | string;
}

function mergeQuotaWindows(
  prev: readonly QuotaWindow[],
  incoming: readonly QuotaWindow[],
  providerId?: ProviderId,
): QuotaWindow[] {
  if (providerId) {
    const others = prev.filter((w) => w.providerId !== providerId);
    return [...others, ...incoming];
  }

  const incomingByKey = new Map<string, QuotaWindow>();
  for (const win of incoming) {
    incomingByKey.set(`${win.providerId}::${win.bucket}::${win.window}`, win);
  }

  const merged: QuotaWindow[] = [];
  for (const win of prev) {
    const key = `${win.providerId}::${win.bucket}::${win.window}`;
    const replacement = incomingByKey.get(key);
    if (replacement) {
      merged.push(replacement);
      incomingByKey.delete(key);
    } else {
      merged.push(win);
    }
  }
  for (const remaining of incomingByKey.values()) {
    merged.push(remaining);
  }
  return merged;
}

export function OverviewView({ projects = [], now }: OverviewViewProps) {
  const queryClient = useQueryClient();
  const locale = useUiStore((s) => s.locale);
  const coreStatus = useUiStore((s) => s.coreStatus);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const t = (key: string) => translate(locale, key);

  const isCoreReady = coreStatus.state === 'ready';
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  const [refreshingTarget, setRefreshingTarget] = useState<'all' | ProviderId | null>(null);
  const [pendingAttestationKey, setPendingAttestationKey] = useState<string | null>(null);
  const perfMarkedRef = useRef(false);

  const quotaQuery = useQuery<QuotaWindow[]>({
    queryKey: ['quota'],
    queryFn: () => coreCall('quota.list', {}),
    enabled: isCoreReady,
  });

  const attestationsQuery = useQuery<AttestationRow[]>({
    queryKey: ['attestations'],
    queryFn: () => coreCall('attestations.list', {}),
    enabled: isCoreReady,
  });

  // Subscribe to core://notification for immediate live quota.updated cache updates.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void subscribeCoreNotification((notification) => {
      if (!active || notification.method !== 'quota.updated') {
        return;
      }
      queryClient.setQueryData<QuotaWindow[]>(['quota'], (prev) =>
        mergeQuotaWindows(prev ?? [], notification.params.windows, notification.params.providerId),
      );
    }).then((dispose) => {
      if (active) {
        unlisten = dispose;
      } else {
        dispose();
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [queryClient]);

  // Mark cold-start first-useful-data once after initial overview queries succeed.
  useEffect(() => {
    if (
      perfMarkedRef.current ||
      !isCoreReady ||
      !quotaQuery.isSuccess ||
      !attestationsQuery.isSuccess
    ) {
      return;
    }
    perfMarkedRef.current = true;
    const ms =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? Math.max(0, Math.round(performance.now()))
        : 0;
    void coreCall('perf.mark', { name: 'first-useful-data', ms }).catch(() => {});
  }, [isCoreReady, quotaQuery.isSuccess, attestationsQuery.isSuccess]);

  const refreshQuotaMutation = useMutation({
    mutationFn: (provider?: ProviderId) => coreCall('quota.refresh', provider ? { provider } : {}),
    onMutate: (provider) => {
      setRefreshingTarget(provider ?? 'all');
    },
    onSuccess: (updatedWindows, provider) => {
      queryClient.setQueryData<QuotaWindow[]>(['quota'], (prev) =>
        provider ? mergeQuotaWindows(prev ?? [], updatedWindows, provider) : updatedWindows,
      );
    },
    onSettled: () => {
      setRefreshingTarget(null);
    },
  });

  const setAttestationMutation = useMutation({
    mutationFn: (payload: AttestationTogglePayload) => coreCall('attestations.set', payload),
    onMutate: (payload) => {
      setPendingAttestationKey(`${payload.provider}:${payload.name}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attestations'] });
    },
    onSettled: () => {
      setPendingAttestationKey(null);
    },
  });

  const windows = quotaQuery.data ?? [];
  const attestations = attestationsQuery.data ?? [];

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            {t('nav.overview')}
          </h1>
          <p className="text-sm text-slate-400">{t('view.overview.description')}</p>
        </div>

        <button
          type="button"
          disabled={!isCoreReady || refreshQuotaMutation.isPending}
          onClick={() => refreshQuotaMutation.mutate(undefined)}
          className="inline-flex items-center gap-2 self-start rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshQuotaMutation.isPending ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {refreshQuotaMutation.isPending
            ? t('overview.quotaRefreshing')
            : t('overview.quotaRefreshAll')}
        </button>
      </header>

      {/* Core & Active Project Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium tracking-wide text-slate-400 uppercase">
            {t('overview.coreCardTitle')}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                coreStatus.state === 'ready'
                  ? 'bg-emerald-400'
                  : coreStatus.state === 'starting'
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
              }`}
            />
            <span className="font-mono text-sm text-slate-100">{coreStatus.state}</span>
          </div>
          {coreStatus.detail && (
            <p className="mt-1.5 text-xs text-slate-400">{coreStatus.detail}</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium tracking-wide text-slate-400 uppercase">
            {t('overview.projectCardTitle')}
          </div>
          {activeProject ? (
            <div className="mt-2 space-y-1">
              <div className="text-sm font-medium text-slate-100">{activeProject.name}</div>
              <div className="truncate font-mono text-xs text-slate-400">
                {activeProject.rootPath}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">{t('overview.noActiveProject')}</p>
          )}
        </div>
      </div>

      {/* Quota Radar */}
      <section className="space-y-3" aria-labelledby="hs-quota-radar-heading">
        <h2
          id="hs-quota-radar-heading"
          className="text-xs font-semibold tracking-wide text-slate-400 uppercase"
        >
          {t('overview.quotaSectionTitle')}
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {PROVIDER_IDS.map((providerId) => (
            <QuotaCard
              key={providerId}
              providerId={providerId}
              windows={windows.filter((w) => w.providerId === providerId)}
              isRefreshing={refreshingTarget === 'all' || refreshingTarget === providerId}
              disabled={!isCoreReady}
              onRefresh={(id) => refreshQuotaMutation.mutate(id)}
              now={now}
            />
          ))}
        </div>
      </section>

      {/* Billing Safety Attestations */}
      <AttestationCard
        attestations={attestations}
        isLoading={attestationsQuery.isLoading}
        disabled={!isCoreReady}
        pendingKey={pendingAttestationKey}
        onToggle={(payload) => setAttestationMutation.mutate(payload)}
        now={now}
      />

      {/* Quick Module Navigation */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
          {t('overview.quickNavTitle')}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {VIEW_IDS.filter((id) => id !== 'overview').map((viewId) => (
            <button
              key={viewId}
              type="button"
              onClick={() => setActiveView(viewId)}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left transition hover:border-indigo-500/40 hover:bg-slate-900"
            >
              <div className="text-sm font-medium text-slate-100">{t(`nav.${viewId}`)}</div>
              <p className="mt-1 text-xs text-slate-400">{t(`view.${viewId}.description`)}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default OverviewView;

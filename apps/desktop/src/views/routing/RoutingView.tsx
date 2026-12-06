import type { RoutingPolicy } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { coreCall, subscribeCoreNotification } from '../../lib/core';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import {
  countInvalidCells,
  DEFAULT_ROUTING_POLICY,
  MAX_ACTIVE_ROUTING_CHARS,
  previewActiveRoutingMd,
} from './catalog';
import { MatrixEditor } from './MatrixEditor';

export function RoutingView() {
  const locale = useUiStore((s) => s.locale);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const queryClient = useQueryClient();
  const t = (key: string) => translate(locale, key);

  const [draft, setDraft] = useState<RoutingPolicy | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [appliedBannerVersion, setAppliedBannerVersion] = useState<number | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  const routingQuery = useQuery({
    queryKey: ['routing.get', activeProjectId],
    enabled: activeProjectId !== null,
    queryFn: async () => {
      if (!activeProjectId) {
        throw new Error('No active project');
      }
      return coreCall('routing.get', { projectId: activeProjectId });
    },
  });

  // Reset local state when switching projects
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional reset when activeProjectId changes
  useEffect(() => {
    setDraft(null);
    setIsDirty(false);
    setAppliedBannerVersion(null);
    setApplyError(null);
  }, [activeProjectId]);

  // Synchronize query data into editable draft when not dirty
  useEffect(() => {
    if (routingQuery.data && !isDirty) {
      setDraft(structuredClone(routingQuery.data.policy));
    }
  }, [routingQuery.data, isDirty]);

  // Listen for live `policy.updated` notifications for the active project
  useEffect(() => {
    if (!activeProjectId) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void subscribeCoreNotification((notification) => {
      if (
        notification.method === 'policy.updated' &&
        notification.params.projectId === activeProjectId
      ) {
        setAppliedBannerVersion(null);
        void queryClient.invalidateQueries({ queryKey: ['routing.get', activeProjectId] });
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [activeProjectId, queryClient]);

  const applyMutation = useMutation({
    mutationFn: async (policyToApply: RoutingPolicy) => {
      if (!activeProjectId) {
        throw new Error('No active project');
      }
      return coreCall('routing.apply', {
        projectId: activeProjectId,
        policy: policyToApply,
      });
    },
    onSuccess: (result, appliedPolicy) => {
      const nextPolicy = structuredClone(appliedPolicy);
      setApplyError(null);
      if (activeProjectId) {
        void queryClient.cancelQueries({ queryKey: ['routing.get', activeProjectId] });
        queryClient.setQueryData(['routing.get', activeProjectId], {
          policyVersion: result.policyVersion,
          policy: nextPolicy,
          activeRoutingMd: result.activeRoutingMd,
        });
      }
      setDraft(nextPolicy);
      setIsDirty(false);
      setAppliedBannerVersion(result.policyVersion);
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : String(err);
      setApplyError(message);
    },
  });

  const effectivePolicy = draft ?? routingQuery.data?.policy ?? DEFAULT_ROUTING_POLICY;
  const currentVersion = routingQuery.data?.policyVersion ?? 0;
  const previewVersion = isDirty ? currentVersion + 1 : Math.max(1, currentVersion);

  const previewMd = useMemo(
    () => previewActiveRoutingMd(effectivePolicy, previewVersion),
    [effectivePolicy, previewVersion],
  );

  const invalidCount = useMemo(() => countInvalidCells(effectivePolicy), [effectivePolicy]);

  if (!activeProjectId) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">
          {t('routing.noActiveProject')}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 p-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              {t('nav.routing')}
            </h1>
            <span
              data-testid="routing-version-badge"
              className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-300"
            >
              v{currentVersion}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">{t('view.routing.description')}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={applyMutation.isPending}
            onClick={() => {
              setDraft(structuredClone(DEFAULT_ROUTING_POLICY));
              setIsDirty(true);
              setApplyError(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-60"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('routing.resetDefault')}
          </button>

          <button
            type="button"
            disabled={applyMutation.isPending || routingQuery.isLoading}
            onClick={() => {
              setApplyError(null);
              applyMutation.mutate(effectivePolicy);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {applyMutation.isPending ? t('routing.applying') : t('routing.apply')}
          </button>
        </div>
      </header>

      {/* Banners */}
      {invalidCount > 0 && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-500/50 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            {t('routing.invalidCellsWarning')} ({invalidCount})
          </span>
        </div>
      )}

      {applyError && (
        <div
          role="alert"
          data-testid="routing-apply-error"
          className="flex items-center gap-2 rounded-lg border border-rose-500/60 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-100"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{applyError}</span>
        </div>
      )}

      {appliedBannerVersion !== null && !isDirty && !applyError && (
        <div
          data-testid="routing-apply-success"
          className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3.5 py-2 text-xs text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {t('routing.appliedSuccess')} v{appliedBannerVersion}
          </span>
        </div>
      )}

      {/* Matrix Editor */}
      {routingQuery.isLoading && !draft ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">
          {t('routing.loading')}
        </div>
      ) : (
        <MatrixEditor
          policy={effectivePolicy}
          disabled={applyMutation.isPending}
          onChange={(next) => {
            setDraft(next);
            setIsDirty(true);
            setApplyError(null);
          }}
        />
      )}

      {/* Live Preview of active-routing.md */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">{t('routing.previewTitle')}</h2>
          <span
            data-testid="routing-preview-counter"
            className={`font-mono text-xs ${
              previewMd.length > MAX_ACTIVE_ROUTING_CHARS ? 'text-rose-400' : 'text-slate-400'
            }`}
          >
            {previewMd.length} / {MAX_ACTIVE_ROUTING_CHARS}
          </span>
        </div>
        <pre
          data-testid="routing-preview-md"
          className="mt-3 max-h-64 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200"
        >
          {previewMd}
        </pre>
      </section>
    </div>
  );
}

export default RoutingView;

import type { RoutingPolicy } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, subscribeCoreNotification } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import {
  countInvalidCells,
  DEFAULT_ROUTING_POLICY,
  MAX_ACTIVE_ROUTING_CHARS,
  previewActiveRoutingMd,
} from './catalog';
import { MatrixEditor } from './MatrixEditor';

export function RoutingView() {
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const queryClient = useQueryClient();
  const { t } = useT();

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
        <div className="rounded-xl border border-line bg-panel/50 p-6 text-sm text-muted">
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
            <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.routing')}</h1>
            <span
              data-testid="routing-version-badge"
              className="rounded-full border border-info/40 bg-surface-2 px-2.5 py-0.5 font-code text-xs font-semibold text-info"
            >
              v{currentVersion}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">{t('view.routing.description')}</p>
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-panel px-3 py-2 text-xs font-medium text-fg transition hover:bg-hover disabled:opacity-60"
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition hover:brightness-110 disabled:opacity-60"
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
          className="flex items-center gap-2 rounded-lg border border-crit/50 bg-crit-soft px-3.5 py-2.5 text-xs text-fg"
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
          className="flex items-center gap-2 rounded-lg border border-crit/60 bg-crit-soft px-3.5 py-2.5 text-xs text-fg"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-crit" />
          <span>{applyError}</span>
        </div>
      )}

      {appliedBannerVersion !== null && !isDirty && !applyError && (
        <div
          data-testid="routing-apply-success"
          className="flex items-center gap-2 rounded-lg border border-ok/40 bg-ok-soft px-3.5 py-2 text-xs text-fg"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {t('routing.appliedSuccess')} v{appliedBannerVersion}
          </span>
        </div>
      )}

      {/* Matrix Editor */}
      {routingQuery.isLoading && !draft ? (
        <div className="rounded-xl border border-line bg-panel/50 p-6 text-sm text-muted">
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
      <section className="rounded-xl border border-line bg-panel/50 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-fg">{t('routing.previewTitle')}</h2>
          <span
            data-testid="routing-preview-counter"
            className={`font-code text-xs ${
              previewMd.length > MAX_ACTIVE_ROUTING_CHARS ? 'text-crit' : 'text-muted'
            }`}
          >
            {previewMd.length} / {MAX_ACTIVE_ROUTING_CHARS}
          </span>
        </div>
        <pre
          data-testid="routing-preview-md"
          className="mt-3 max-h-64 overflow-auto rounded-lg border border-line bg-ground p-3 font-code text-[11px] leading-relaxed text-fg"
        >
          {previewMd}
        </pre>
      </section>

      {/* Routing Studio v1 (schema v2, role × class matrix, simulator): labeled, never simulated. */}
      <section
        aria-labelledby="routing-v1-title"
        aria-disabled="true"
        data-testid="routing-v1-notice"
        className="rounded-xl border border-dashed border-line bg-panel/30 p-4 opacity-80"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="routing-v1-title" className="text-sm font-semibold text-fg">
            {t('routing.v1.title')}
          </h2>
          <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-muted">
            {t('workspace.unavailable', { version: '0.3' })}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-muted">{t('routing.v1.body')}</p>
      </section>
    </div>
  );
}

export default RoutingView;

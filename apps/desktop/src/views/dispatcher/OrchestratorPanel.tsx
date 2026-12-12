import { activeCoordinator, type DispatchTarget, PROVIDER_IDS } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDashed, Workflow } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { HARNESS_COLOR, QuotaOrb } from '../../indicators/QuotaOrb';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ModelRecommendations } from '../runs/Intelligence';
import { OperationalLaunch } from '../runs/OperationalRuns';
import { openRunInDock, runKey } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import type { OrchestratorSelection } from './Composer';

/**
 * What the coordinator will see before delegating (ADR-0021 §7). Disabled structure: the chips
 * carry only the real quota orb of each harness; warmth has no source yet ("sem dado").
 */
function PeersStrip() {
  const { t } = useT();
  return (
    <fieldset
      aria-label={t('dispatcher.orch.peers')}
      aria-disabled="true"
      className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 border-b border-line px-3 py-2"
    >
      <span className="text-xs font-medium text-muted">{t('dispatcher.orch.peers')}</span>
      {PROVIDER_IDS.map((provider) => (
        <span
          key={provider}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-fg"
        >
          <span
            className="size-2 rounded-full"
            style={{ background: HARNESS_COLOR[provider] }}
            aria-hidden="true"
          />
          {formatProviderName(provider)}
          <QuotaOrb provider={provider} />
          <span className="inline-flex items-center gap-1 rounded border border-dashed border-line-strong px-1.5 py-px text-[11px] text-muted">
            <CircleDashed className="size-3" aria-hidden="true" />
            {t('dispatcher.orch.warmth')}
          </span>
        </span>
      ))}
    </fieldset>
  );
}

/** Orchestrator view: the delegation plan area (an honest empty state) plus the peers strip. */
export function OrchestratorPanel({
  projectId,
  objective,
  onSelection,
}: {
  projectId: string;
  objective: string;
  onSelection?: (selection: OrchestratorSelection | null) => void;
}) {
  const { t } = useT();
  const [role, setRole] = useState<
    'planning' | 'analysis' | 'research' | 'tests' | 'review' | 'coordinator'
  >('analysis');
  const [target, setTarget] = useState<DispatchTarget | null>(null);
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const config = useQuery({
    queryKey: ['routing', 'bridge', projectId],
    enabled: ready && role === 'coordinator',
    queryFn: () => coreCall('routing.studio.get', { projectId }),
  });
  const resolve = (provider: DispatchTarget['provider']) =>
    config.data && activeCoordinator(config.data.policy, provider);
  const coordinator = target && resolve(target.provider);
  const bridgeTarget =
    role === 'coordinator' &&
    target?.provider === coordinator?.provider &&
    target?.model === coordinator?.model &&
    (!coordinator?.effort || target?.effort === coordinator.effort)
      ? target
      : null;
  const delegatedRole = role === 'coordinator' ? 'implementation' : role;
  return (
    <section
      aria-label={t('dispatcher.orch.plan')}
      className="overflow-hidden rounded-xl border border-line bg-panel/60"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Workflow className="size-4 text-accent" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-fg">{t('dispatcher.orch.plan')}</h2>
      </div>
      <PeersStrip />
      <div className="space-y-2 p-3 text-xs">
        <label className="flex flex-wrap items-center gap-2">
          {t('next.delegateRole')}
          <select
            value={role}
            className="rounded border border-line bg-ground p-1"
            onChange={(event) => {
              setRole(event.currentTarget.value as typeof role);
              setTarget(null);
              onSelection?.(null);
            }}
          >
            {(['planning', 'analysis', 'research', 'tests', 'review'] as const).map((item) => (
              <option key={item} value={item}>
                {t(`next.delegate.${item}`)}
              </option>
            ))}
            <option value="coordinator">{t('bridge.coordinator')}</option>
          </select>
        </label>
        <ModelRecommendations
          projectId={projectId}
          role={delegatedRole}
          onSelect={(selection) => {
            setTarget(selection);
            if (role === 'coordinator') {
              const coordinator = resolve(selection.provider);
              onSelection?.(
                coordinator?.mode === 'copilot' &&
                  selection.provider === coordinator.provider &&
                  selection.model === coordinator.model &&
                  (!coordinator.effort || selection.effort === coordinator.effort)
                  ? { target: selection, coordinator: 'copilot' }
                  : null,
              );
            } else onSelection?.({ target: selection, role });
          }}
        />
        {target && (
          <p className="text-muted">
            {formatProviderName(target.provider)} · {target.model} · {target.effort ?? '—'}
          </p>
        )}
        {role === 'coordinator' && (
          <p className="text-muted">
            {coordinator ? t(`bridge.mode.${coordinator.mode}`) : t('bridge.selectPolicy')}
          </p>
        )}
        <OperationalLaunch
          key={role}
          projectId={projectId}
          target={role === 'coordinator' ? bridgeTarget : target}
          role={delegatedRole}
          coordinator={role === 'coordinator' ? coordinator?.mode : undefined}
          prompt={objective}
        />
        <DelegationPlan projectId={projectId} ready={ready} />
      </div>
    </section>
  );
}

function DelegationPlan({ projectId, ready }: { projectId: string; ready: boolean }) {
  const { t } = useT();
  const client = useQueryClient();
  const key = ['orchestrator', projectId];
  const tickets = useQuery({
    queryKey: key,
    enabled: ready,
    refetchInterval: ready ? 2500 : false,
    queryFn: () => coreCall('orchestrator.requests', { projectId }),
  });
  const review = useMutation({
    mutationFn: async ({ id, decline }: { id: string; decline: boolean }) => {
      if (decline) {
        await coreCall('orchestrator.decline', { projectId, id });
        return;
      }
      const proposal = await coreCall('orchestrator.prepare', { projectId, id });
      if (proposal.authorization !== 'requires_confirmation')
        throw new Error(t('ops.admission.awaiting_native_evidence'));
      const run = await coreCall('dispatch.operation.confirm', {
        projectId,
        proposalId: proposal.id,
      });
      openRunInDock(run);
      void client.invalidateQueries({ queryKey: runKey(projectId) });
    },
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  if (!tickets.data?.length) return null;
  return (
    <ul className="space-y-2">
      {tickets.data.map((ticket) => (
        <li key={ticket.id} className="space-y-2 rounded border border-line bg-ground p-2">
          <p className="font-medium">
            {t(
              ticket.role === 'implementation'
                ? 'next.isolatedWrite'
                : `next.delegate.${ticket.role}`,
            )}{' '}
            · {formatProviderName(ticket.target.provider)} · {ticket.target.model}
          </p>
          <p className="whitespace-pre-wrap break-words">{ticket.prompt}</p>
          <p className="text-muted">{t(`bridge.state.${ticket.state}`)}</p>
          {ticket.state === 'pending' && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={runButton}
                disabled={review.isPending}
                onClick={() => review.mutate({ id: ticket.id, decline: false })}
              >
                {t('ops.confirm')}
              </button>
              <button
                type="button"
                className={runButton}
                disabled={review.isPending}
                onClick={() => review.mutate({ id: ticket.id, decline: true })}
              >
                {t('bridge.decline')}
              </button>
            </div>
          )}
        </li>
      ))}
      {review.error && (
        <li className="text-crit" role="alert">
          {coreErrorInfo(review.error).message}
        </li>
      )}
    </ul>
  );
}

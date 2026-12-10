import { type DispatchTarget, PROVIDER_IDS } from '@hs/protocol';
import { CircleDashed, Workflow } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { HARNESS_COLOR, QuotaOrb } from '../../indicators/QuotaOrb';
import { ModelRecommendations } from '../runs/Intelligence';
import { OperationalLaunch } from '../runs/OperationalRuns';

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
}: {
  projectId: string;
  objective: string;
}) {
  const { t } = useT();
  const [role, setRole] = useState<'planning' | 'analysis' | 'research' | 'tests' | 'review'>(
    'analysis',
  );
  const [target, setTarget] = useState<DispatchTarget | null>(null);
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
            }}
          >
            {(['planning', 'analysis', 'research', 'tests', 'review'] as const).map((item) => (
              <option key={item} value={item}>
                {t(`next.delegate.${item}`)}
              </option>
            ))}
          </select>
        </label>
        <ModelRecommendations projectId={projectId} role={role} onSelect={setTarget} />
        {target && (
          <p className="text-muted">
            {formatProviderName(target.provider)} · {target.model} · {target.effort ?? '—'}
          </p>
        )}
        <OperationalLaunch
          key={role}
          projectId={projectId}
          target={target}
          role={role}
          prompt={objective}
        />
      </div>
    </section>
  );
}

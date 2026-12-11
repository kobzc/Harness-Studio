import type {
  DispatchTarget,
  OperationalAttempt,
  RoutingRole,
  TaskClass,
  TaskNature,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { openRunInDock, runKey } from './queries';
import { runButton } from './RunDetails';

const natures = ['localized_change', 'investigation', 'cross_module', 'review'] as const;

export function ModelRecommendations({
  projectId,
  taskClass = 'N1',
  role,
  selectedScope,
  onSelect,
}: {
  projectId: string;
  taskClass?: TaskClass;
  role?: RoutingRole;
  selectedScope?: 'localized' | 'cross_module';
  onSelect?: (target: DispatchTarget, scope: 'localized' | 'cross_module') => void;
}) {
  const { t, fmt } = useT();
  const id = useId();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const [open, setOpen] = useState(false);
  const [nature, setNature] = useState<TaskNature>('localized_change');
  const [estimate, setEstimate] = useState(true);
  const request = {
    projectId,
    taskClass,
    role: role ?? (nature === 'review' ? 'review' : 'implementation'),
    nature,
    scope:
      nature === 'cross_module'
        ? ('cross_module' as const)
        : (selectedScope ?? ('localized' as const)),
    inputTokens: estimate ? 4000 : undefined,
    outputTokens: estimate ? 1000 : undefined,
  };
  const query = useQuery({
    queryKey: ['recommendation', request],
    enabled: open && ready,
    queryFn: () => coreCall('dispatch.recommend', request),
  });
  return (
    <details
      className="rounded-lg border border-line px-3 py-2 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">{t('intel.recommend')}</summary>
      <div className="mt-2 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={id}>{t('intel.nature')}</label>
          <select
            id={id}
            className="rounded border border-line bg-ground p-1"
            value={nature}
            onChange={(event) => setNature(event.currentTarget.value as TaskNature)}
          >
            {natures.map((value) => (
              <option key={value} value={value}>
                {t(`intel.nature.${value}`)}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={estimate}
              onChange={(event) => setEstimate(event.currentTarget.checked)}
            />
            {t('intel.estimate')}
          </label>
        </div>
        {query.isError && (
          <p role="alert" className="text-crit">
            {t('ops.readError')}
          </p>
        )}
        {query.data?.candidates.length === 0 && (
          <p className="text-muted">{t('dispatcher.preview.no_route')}</p>
        )}
        <ul className="max-h-72 divide-y divide-line overflow-y-auto">
          {query.data?.candidates.map(
            ({ option, capability, remainingPct, quotaResetsAt, benchmark, apiCost, personal }) => (
              <li className="space-y-1 py-2" key={JSON.stringify(option.target)}>
                <div className="flex flex-wrap justify-between gap-1">
                  <strong>
                    {formatProviderName(option.target.provider)} · {option.target.model} ·{' '}
                    {option.target.effort ?? '—'}
                  </strong>
                  {onSelect && option.availability !== 'blocked' && (
                    <button
                      className={runButton}
                      type="button"
                      onClick={() => onSelect(option.target, request.scope)}
                    >
                      {t('intel.select')}
                    </button>
                  )}
                </div>
                <p className="text-muted">
                  {t(`dispatcher.preview.${option.reason}`)} · {t(`intel.capability.${capability}`)}
                </p>
                <p className="text-muted">
                  {t('intel.quota')} {remainingPct === null ? '—' : fmt.percent(remainingPct / 100)}
                  {quotaResetsAt ? ` · ${new Date(quotaResetsAt).toLocaleString()}` : ''}
                </p>
                <p className="text-muted">
                  {benchmark ? (
                    <span title={benchmark.source}>
                      {benchmark.metric} · {fmt.percent(benchmark.percent / 100)} ±{' '}
                      {fmt.number(benchmark.uncertaintyPct)} pp · {benchmark.setup} /{' '}
                      {benchmark.effort}
                      {' · '}
                      {benchmark.capturedOn}
                      {!benchmark.sameEffort && <span> · {t('intel.otherEffort')}</span>}
                    </span>
                  ) : (
                    t('intel.noBenchmark')
                  )}
                </p>
                {estimate && (
                  <p className="break-all text-muted">
                    {apiCost
                      ? `USD ${apiCost.usd.toPrecision(3)} · ${apiCost.versions.join(', ')} · ${apiCost.sources.join(', ')}`
                      : t('intel.noPrice')}
                  </p>
                )}
                {personal && personal.positive + personal.negative > 0 && (
                  <p className="text-muted">
                    {t('next.signal', {
                      positive: personal.positive,
                      negative: personal.negative,
                      adjustment: fmt.percent(personal.adjustment, {
                        maximumFractionDigits: 1,
                        signDisplay: 'always',
                      }),
                    })}
                  </p>
                )}
              </li>
            ),
          )}
        </ul>
      </div>
    </details>
  );
}

export function QuotaContinuation({ run }: { run: OperationalAttempt }) {
  const { t } = useT();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const { projectId, id: runId } = run;
  const params = { projectId, runId };
  const plan = useQuery({
    queryKey: [...runKey(projectId), 'continuation', runId],
    enabled: open,
    refetchInterval: open ? 15000 : false,
    queryFn: () => coreCall('operations.continuation', params),
  });
  const prepare = useMutation({
    mutationFn: (provider: DispatchTarget['provider']) =>
      coreCall('operations.prepareResume', { ...params, provider }),
  });
  const confirm = useMutation({
    mutationFn: (proposalId: string) =>
      coreCall('dispatch.operation.confirm', { projectId, proposalId }),
    onSuccess: (next) => {
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
      openRunInDock(next);
    },
  });
  const schedule = useMutation({
    mutationFn: (target: DispatchTarget) =>
      coreCall('operations.autoGrant', {
        ...params,
        target,
        mode: target.provider === run.provider ? 'native' : 'transfer',
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  const revoke = useMutation({
    mutationFn: () => coreCall('operations.autoRevoke', params),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  if (!run.queue || run.continuedByRunId) return null;
  return (
    <details
      className="rounded border border-line p-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">{t('intel.continue')}</summary>
      {plan.data && (
        <div className="mt-2 space-y-2">
          <p role="status">{t(`intel.continuation.${plan.data.state}`)}</p>
          {run.queue.auto === 'granted' && (
            <button
              className={runButton}
              type="button"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate()}
            >
              {t('next.revokeAuto')}
            </button>
          )}
          <p className="text-muted">
            {t('intel.contextSize', { count: plan.data.contextCharacters })}
          </p>
          {plan.data.context && (
            <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-code">
              {plan.data.context}
            </pre>
          )}
          <ul className="space-y-1">
            {plan.data.alternatives.map(({ option }, index) => (
              <li key={JSON.stringify(option.target)} className="flex flex-wrap items-center gap-2">
                <span>
                  {formatProviderName(option.target.provider)} · {option.target.model} ·{' '}
                  {option.target.effort ?? '—'}
                  {' · '}
                  {t(`dispatcher.preview.${option.reason}`)}
                </span>
                {plan.data?.context &&
                  plan.data.state !== 'expired' &&
                  (option.target.provider !== run.provider ||
                    Date.parse(plan.data.nextCheckAt) <= Date.now()) &&
                  ['ok', 'unverified'].includes(option.availability) &&
                  plan.data.alternatives.findIndex(
                    (item) =>
                      item.option.target.provider === option.target.provider &&
                      ['ok', 'unverified'].includes(item.option.availability),
                  ) === index && (
                    <button
                      className={runButton}
                      type="button"
                      disabled={prepare.isPending || confirm.isPending}
                      onClick={() => {
                        confirm.reset();
                        prepare.mutate(option.target.provider);
                      }}
                    >
                      {t('ops.prepare')}
                    </button>
                  )}
                {run.queue?.auto !== 'granted' &&
                  run.queue?.auto !== 'consumed' &&
                  option.target.serviceTier === 'standard' &&
                  ['target_verified', 'quota_exhausted', 'quota_floor'].includes(option.reason) && (
                    <button
                      className={runButton}
                      type="button"
                      disabled={schedule.isPending}
                      onClick={() => schedule.mutate(option.target)}
                    >
                      {t('next.authorizeAuto')}
                    </button>
                  )}
              </li>
            ))}
          </ul>
          {prepare.data?.authorization === 'requires_confirmation' && !confirm.isSuccess && (
            <button
              className={runButton}
              type="button"
              disabled={confirm.isPending}
              onClick={() => {
                if (prepare.data) confirm.mutate(prepare.data.id);
              }}
            >
              {t('ops.confirm')}
            </button>
          )}
        </div>
      )}
      {(plan.error || prepare.error || confirm.error || schedule.error || revoke.error) && (
        <p role="alert" className="text-crit">
          {
            coreErrorInfo(
              plan.error ?? prepare.error ?? confirm.error ?? schedule.error ?? revoke.error,
            ).message
          }
        </p>
      )}
    </details>
  );
}

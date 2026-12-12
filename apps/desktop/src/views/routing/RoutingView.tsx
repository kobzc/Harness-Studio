import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import {
  type DispatchOption,
  migrateRoutingPolicy,
  PROVIDER_IDS,
  type ProviderId,
  type RoutingClass,
  type RoutingPolicyV2,
  RoutingPolicyV2Schema,
  type RoutingRole,
  type RoutingScenario,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo, subscribeCoreNotification } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { hsEditorTheme } from '../../theme/codemirror';
import { ModelRecommendations } from '../runs/Intelligence';
import { RecentRuns } from '../runs/RecentRuns';
import { DEFAULT_ROUTING_POLICY, MAX_ACTIVE_ROUTING_CHARS } from './catalog';
import { RoutingStudioEditor, routingFieldClass } from './RoutingStudioEditor';

const buttonClass =
  'inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-panel px-3 py-2 text-xs font-medium text-fg hover:bg-hover disabled:opacity-60';

function VersionDiff({ before, after }: { before: string; after: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parent = ref.current;
    if (!parent) return;
    const extensions = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      lineNumbers(),
      hsEditorTheme,
    ];
    const view = new MergeView({
      a: { doc: before, extensions },
      b: { doc: after, extensions },
      parent,
      gutter: true,
    });
    return () => view.destroy();
  }, [before, after]);
  return <div ref={ref} className="max-h-96 overflow-auto rounded-md border border-line" />;
}

function PolicyHistory({ projectId, version }: { projectId: string; version: number }) {
  const { locale, t } = useT();
  const [open, setOpen] = useState(false);
  const [compare, setCompare] = useState<[number, number] | null>(null);
  const history = useQuery({
    queryKey: ['routing', projectId, 'history', version],
    enabled: open,
    queryFn: () => coreCall('routing.history', { projectId }),
  });
  const diff = useQuery({
    queryKey: ['routing', projectId, 'diff', compare],
    enabled: open && compare !== null,
    queryFn: async () => {
      if (!compare) return null;
      const [before, after] = await Promise.all(
        compare.map((policyVersion) => coreCall('routing.version', { projectId, policyVersion })),
      );
      return before && after ? { before: before.yaml, after: after.yaml } : null;
    },
  });

  return (
    <details
      className="space-y-3 rounded-xl border border-line bg-panel/50 p-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-semibold">
        {t('routing.studio.history')}
      </summary>
      {history.isError || diff.isError ? <p role="alert">{t('routing.studio.error')}</p> : null}
      {history.isLoading || diff.isLoading ? (
        <p className="text-xs text-muted">{t('dispatcher.preview.loading')}</p>
      ) : null}
      {history.data?.length === 0 ? (
        <p className="text-xs text-muted">{t('routing.studio.noVersions')}</p>
      ) : null}
      <ul className="divide-y divide-line">
        {history.data?.map((entry, index, all) => (
          <li key={entry.policyVersion} className="flex flex-wrap items-center gap-2 py-2 text-xs">
            <span className="font-code">v{entry.policyVersion}</span>
            <time dateTime={entry.appliedAt} className="text-muted">
              {new Date(entry.appliedAt).toLocaleString(locale)}
            </time>
            <code className="text-subtle" title={entry.yamlSha256}>
              {entry.yamlSha256.slice(0, 12)}
            </code>
            {index > 0 && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  const previous = all[index - 1];
                  if (previous) setCompare([previous.policyVersion, entry.policyVersion]);
                }}
              >
                {t('routing.studio.diffPrevious')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {compare && diff.data && (
        <div>
          <div className="grid grid-cols-2 px-2 py-1 font-code text-xs text-muted">
            <span>v{compare[0]}</span>
            <span>v{compare[1]}</span>
          </div>
          <VersionDiff before={diff.data.before} after={diff.data.after} />
        </div>
      )}
    </details>
  );
}

function DecisionOption({ option }: { option: DispatchOption }) {
  const { t } = useT();
  return (
    <li className="text-xs text-muted">
      <span className="font-medium text-fg">
        {formatProviderName(option.target.provider)} · {option.target.model}
      </span>
      {option.target.effort && <span> · {option.target.effort}</span>}
      {' · '}
      {t(`dispatcher.availability.${option.availability}`)}
      {' · '}
      {t(`dispatcher.preview.${option.reason}`)}
    </li>
  );
}

function CacheCalibrationControl({ projectId }: { projectId: string }) {
  const { t, fmt } = useT();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const key = ['cache-calibration', projectId];
  const status = useQuery({
    queryKey: key,
    queryFn: () => coreCall('cache.status', { projectId }),
    enabled: open,
  });
  const calibration = useMutation({
    mutationFn: () => coreCall('cache.calibrate', { projectId }),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
    },
  });
  const affinity = useMutation({
    mutationFn: (enabled: boolean) => coreCall('cache.affinity', { projectId, enabled }),
    onSuccess: (result) => client.setQueryData(key, result),
  });
  const threshold = useMutation({
    mutationFn: (thresholdPercent: number) =>
      coreCall('cache.threshold', { projectId, thresholdPercent }),
    onSuccess: (result) => client.setQueryData(key, result),
  });
  const error = status.error ?? calibration.error ?? affinity.error ?? threshold.error;
  return (
    <details
      className="space-y-2 rounded-xl border border-line bg-panel/50 p-4 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-semibold">{t('cache.calibration')}</summary>
      {open && (
        <>
          <button
            type="button"
            className={buttonClass}
            disabled={calibration.isPending}
            onClick={() => calibration.mutate()}
          >
            {t('cache.evaluate')}
          </button>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={status.data?.enabled ?? false}
              disabled={affinity.isPending || !status.data?.profiles.some((p) => p.result.passed)}
              onChange={(e) => affinity.mutate(e.currentTarget.checked)}
            />
            {t('cache.affinity')}
          </label>
          {status.data && (
            <label className="flex items-center gap-2">
              {t('cache.threshold')}
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                key={status.data.thresholdPercent}
                className="w-16 rounded border border-line bg-ground px-2 py-1"
                defaultValue={status.data.thresholdPercent}
                disabled={threshold.isPending}
                onBlur={(event) => {
                  if (
                    event.currentTarget.validity.valid &&
                    event.currentTarget.valueAsNumber !== status.data?.thresholdPercent
                  )
                    threshold.mutate(event.currentTarget.valueAsNumber);
                }}
                required
              />
            </label>
          )}
          {status.data?.profiles.length === 0 && <p className="text-muted">{t('cache.noPairs')}</p>}
          <ul className="space-y-1">
            {status.data?.profiles.map(({ provider, model, result }) => (
              <li key={`${provider}:${model}:${result.seed}`}>
                {model} ·{' '}
                {t('cache.interval', {
                  count: result.pairs,
                  low: fmt.number(result.lower * 100),
                  high: fmt.number(result.upper * 100),
                  seed: result.seed,
                })}
              </li>
            ))}
          </ul>
          {error && (
            <p className="text-crit" role="alert">
              {coreErrorInfo(error).message}
            </p>
          )}
        </>
      )}
    </details>
  );
}

function Simulator({
  projectId,
  policy,
  role,
  taskClass,
}: {
  projectId: string;
  policy: RoutingPolicyV2;
  role: RoutingRole;
  taskClass: RoutingClass;
}) {
  const { t } = useT();
  const [scope, setScope] = useState<'localized' | 'cross_module'>('localized');
  const [access, setAccess] = useState<'read_only' | 'write'>('read_only');
  const [scenario, setScenario] = useState<RoutingScenario>({
    concurrentSessions: 0,
    depth: 0,
    delegations: 0,
    independentReview: true,
  });
  const simulation = useQuery({
    queryKey: [
      'routing',
      projectId,
      'simulation',
      policy,
      role,
      taskClass,
      access,
      scope,
      scenario,
    ],
    queryFn: () =>
      coreCall('routing.simulate', { projectId, policy, role, taskClass, access, scope, scenario }),
    enabled: false,
  });
  const result = simulation.data;
  return (
    <section className="space-y-3 rounded-xl border border-line bg-panel/50 p-4">
      <h2 className="text-sm font-semibold">{t('routing.studio.simulator')}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t('routing.studio.access')}
          <select
            className={routingFieldClass}
            value={access}
            onChange={(event) =>
              setAccess(event.currentTarget.value === 'write' ? 'write' : 'read_only')
            }
          >
            <option value="read_only">{t('routing.studio.readOnly')}</option>
            <option value="write">{t('routing.studio.write')}</option>
          </select>
        </label>
        {taskClass === 'N2+' && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            {t('dispatcher.preview.scope')}
            <select
              className={routingFieldClass}
              value={scope}
              onChange={(event) =>
                setScope(
                  event.currentTarget.value === 'cross_module' ? 'cross_module' : 'localized',
                )
              }
            >
              <option value="localized">{t('dispatcher.preview.localized')}</option>
              <option value="cross_module">{t('dispatcher.preview.crossModule')}</option>
            </select>
          </label>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={simulation.isFetching || !RoutingPolicyV2Schema.safeParse(policy).success}
          onClick={() => void simulation.refetch()}
        >
          {t('routing.studio.simulate')}
        </button>
      </div>
      <details className="space-y-2 text-xs text-muted">
        <summary className="cursor-pointer">{t('routing.studio.scenario')}</summary>
        <div className="flex flex-wrap gap-3">
          {(['concurrentSessions', 'depth', 'delegations'] as const).map((key) => (
            <label className="flex flex-col gap-1" key={key}>
              {t(`routing.studio.scenario.${key}`)}
              <input
                type="number"
                min={0}
                step={1}
                className={`${routingFieldClass} w-24`}
                value={scenario[key]}
                onChange={(event) => {
                  const number = event.currentTarget.valueAsNumber;
                  if (Number.isInteger(number) && number >= 0)
                    setScenario({ ...scenario, [key]: number });
                }}
              />
            </label>
          ))}
          {role === 'review' && (
            <>
              <label className="flex flex-col gap-1">
                {t('routing.studio.scenario.implementationProvider')}
                <select
                  className={routingFieldClass}
                  value={scenario.implementationProvider ?? ''}
                  onChange={(event) =>
                    setScenario({
                      ...scenario,
                      implementationProvider:
                        (event.currentTarget.value as ProviderId) || undefined,
                    })
                  }
                >
                  <option value="">{t('dispatcher.target.choose')}</option>
                  {PROVIDER_IDS.map((provider) => (
                    <option value={provider} key={provider}>
                      {formatProviderName(provider)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={scenario.independentReview}
                  onChange={(event) =>
                    setScenario({ ...scenario, independentReview: event.currentTarget.checked })
                  }
                />
                {t('routing.studio.scenario.independentReview')}
              </label>
            </>
          )}
        </div>
      </details>
      {simulation.isFetching && (
        <p className="text-xs text-muted">{t('dispatcher.preview.loading')}</p>
      )}
      {simulation.isError && (
        <p role="alert" className="text-xs text-crit">
          {t('routing.studio.error')}
        </p>
      )}
      {result && (
        <div aria-live="polite" className="space-y-2">
          {result.target ? (
            <ul>
              <DecisionOption option={result.target} />
            </ul>
          ) : (
            <p className="text-xs text-muted">{t(`dispatcher.preview.${result.reason}`)}</p>
          )}
          {result.alternatives.length > 0 && (
            <>
              <h3 className="text-xs font-semibold">{t('routing.studio.alternatives')}</h3>
              <ul className="space-y-1">
                {result.alternatives.map((option, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: decision output is a stateless ranked list
                  <DecisionOption key={`${option.target.provider}-${index}`} option={option} />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function ProjectRouting({ projectId }: { projectId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ baseVersion: number; policy: RoutingPolicyV2 } | null>(
    null,
  );
  const [role, setRole] = useState<RoutingRole>('implementation');
  const [taskClass, setTaskClass] = useState<RoutingClass>('N1');
  const key = ['routing', projectId, 'studio'] as const;
  const current = useQuery({
    queryKey: key,
    queryFn: () => coreCall('routing.studio.get', { projectId }),
  });
  const applied = useMutation({
    mutationFn: (request: { baseVersion: number; policy: RoutingPolicyV2 }) =>
      coreCall('routing.studio.apply', { projectId, ...request }),
    onSuccess: async (result, { policy }) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData(key, { ...result, policy });
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ['routing', 'bridge', projectId] });
      void qc.invalidateQueries({ queryKey: ['dispatch', projectId] });
    },
  });
  useEffect(() => {
    let dispose: (() => void) | undefined;
    let active = true;
    void subscribeCoreNotification((notification) => {
      if (notification.method === 'policy.updated' && notification.params.projectId === projectId) {
        void qc.invalidateQueries({ queryKey: ['routing', projectId, 'studio'] });
      }
    }).then((unlisten) => {
      if (active) dispose = unlisten;
      else unlisten();
    });
    return () => {
      active = false;
      dispose?.();
    };
  }, [projectId, qc]);
  const policy = editing?.policy ?? current.data?.policy;
  const version = current.data?.policyVersion ?? 0;
  const hasNewerPolicy = editing !== null && editing.baseVersion !== version;
  const setDraft = (edit: (draft: RoutingPolicyV2) => void) => {
    if (!policy) return;
    const next = structuredClone(policy);
    edit(next);
    setEditing({ baseVersion: editing?.baseVersion ?? version, policy: next });
    if (applied.isError) applied.reset();
  };
  return (
    <div className="mx-auto max-w-[1050px] space-y-4 p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight">{t('nav.routing')}</h1>
            <span
              data-testid="routing-version-badge"
              className="rounded-full border border-info/40 bg-surface-2 px-2.5 py-0.5 font-code text-xs text-info"
            >
              v{version}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={!policy || applied.isPending}
            onClick={() => {
              setEditing({
                baseVersion: version,
                policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
              });
              applied.reset();
            }}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            {t('routing.resetDefault')}
          </button>
          {hasNewerPolicy && (
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setEditing(null);
                applied.reset();
              }}
            >
              {t('routing.studio.useCurrent')}
            </button>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg hover:brightness-110 disabled:opacity-60"
            disabled={
              !policy ||
              !RoutingPolicyV2Schema.safeParse(policy).success ||
              applied.isPending ||
              hasNewerPolicy
            }
            onClick={() => {
              if (policy) applied.mutate({ baseVersion: editing?.baseVersion ?? version, policy });
            }}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            {t(applied.isPending ? 'routing.applying' : 'routing.apply')}
          </button>
        </div>
      </header>
      {hasNewerPolicy && (
        <p role="alert" className="text-sm text-warn">
          {t('routing.studio.changed')}
        </p>
      )}
      {current.isError && (
        <p role="alert" className="text-sm text-crit">
          {t('routing.studio.error')}
        </p>
      )}
      {applied.isError && (
        <p role="alert" className="text-sm text-crit">
          {applied.error.message}
        </p>
      )}
      {applied.isSuccess &&
        !editing &&
        !hasNewerPolicy &&
        applied.data.policyVersion === version && (
          <p className="flex items-center gap-2 text-sm text-ok">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            {t('routing.studio.saved', { version })}
          </p>
        )}
      {current.isLoading && <p className="text-sm text-muted">{t('dispatcher.preview.loading')}</p>}
      {policy && (
        <>
          <fieldset disabled={applied.isPending} className="min-w-0 space-y-5">
            <RoutingStudioEditor
              policy={policy}
              change={setDraft}
              role={role}
              setRole={setRole}
              taskClass={taskClass}
              setTaskClass={setTaskClass}
            />
          </fieldset>
          <details className="space-y-3 rounded-xl border border-line p-4">
            <summary className="cursor-pointer text-sm font-semibold">{t('studio.tools')}</summary>
            <Simulator projectId={projectId} policy={policy} role={role} taskClass={taskClass} />
            <ModelRecommendations projectId={projectId} role={role} taskClass={taskClass} />
            <CacheCalibrationControl projectId={projectId} />
          </details>
          <PolicyHistory projectId={projectId} version={version} />
          <RecentRuns routing />
        </>
      )}
      {current.data?.activeRoutingMd && (
        <details className="space-y-2 rounded-xl border border-line bg-panel/50 p-4">
          <summary className="cursor-pointer text-sm font-semibold">
            {t('routing.previewTitle')}
          </summary>
          <span data-testid="routing-preview-counter" className="font-code text-xs text-muted">
            {current.data.activeRoutingMd.length} / {MAX_ACTIVE_ROUTING_CHARS}
          </span>
          <pre className="whitespace-pre-wrap font-code text-xs text-muted">
            {current.data.activeRoutingMd}
          </pre>
        </details>
      )}
    </div>
  );
}

export function RoutingView() {
  const projectId = useUiStore((state) => state.activeProjectId);
  const { t } = useT();
  if (!projectId)
    return <div className="p-6 text-sm text-muted">{t('routing.noActiveProject')}</div>;
  return <ProjectRouting key={projectId} projectId={projectId} />;
}

export default RoutingView;

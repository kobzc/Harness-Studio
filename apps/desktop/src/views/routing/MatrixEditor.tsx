import {
  ORCHESTRATOR_MODES,
  type OrchestratorMode,
  type PlanId,
  PROVIDER_IDS,
  type ProviderId,
  type RouteTarget,
  type RoutingPolicy,
} from '@hs/protocol';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import {
  evaluateCellCoverage,
  isSplitTarget,
  PROVIDER_MODEL_CATALOG,
  PROVIDER_PLAN_OPTIONS,
} from './catalog';

export interface MatrixEditorProps {
  policy: RoutingPolicy;
  onChange: (next: RoutingPolicy) => void;
  disabled?: boolean;
}

const EDITABLE_CLASSES = ['N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;
type EditableClassKey = (typeof EDITABLE_CLASSES)[number];

const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = {
  codex: 'Codex',
  antigravity: 'Antigravity',
  claude: 'Claude',
};

const ALL_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

function getModelOptions(provider: ProviderId, currentModel: string): readonly string[] {
  const base = PROVIDER_MODEL_CATALOG[provider].map((m) => m.id);
  if (currentModel && !base.includes(currentModel)) {
    return [...base, currentModel];
  }
  return base;
}

function getEffortOptions(provider: ProviderId, model: string): readonly (string | null)[] {
  const match = PROVIDER_MODEL_CATALOG[provider].find((m) => m.id === model);
  return match ? match.efforts : [null, ...ALL_EFFORTS];
}

interface TargetCellEditorProps {
  testId: string;
  provider: ProviderId;
  plan: PlanId | undefined;
  target: RouteTarget;
  labelPrefix?: string;
  disabled?: boolean;
  t: (key: string) => string;
  onUpdate: (next: RouteTarget) => void;
}

function TargetCellEditor({
  testId,
  provider,
  plan,
  target,
  labelPrefix,
  disabled,
  t,
  onUpdate,
}: TargetCellEditorProps) {
  const assessment = evaluateCellCoverage(provider, plan, target.model, target.speed ?? 'standard');
  const modelOptions = getModelOptions(provider, target.model);
  const effortOptions = getEffortOptions(provider, target.model);
  const currentEffortValue = target.effort ?? '';

  const cellClasses = !assessment.valid
    ? 'rounded-lg border border-rose-500/80 bg-rose-950/30 p-2 ring-1 ring-rose-500/60'
    : assessment.warningCode !== null
      ? 'rounded-lg border border-amber-500/40 bg-slate-900/70 p-2'
      : 'rounded-lg border border-slate-800 bg-slate-900/60 p-2';

  return (
    <div
      data-testid={testId}
      data-invalid={assessment.valid ? 'false' : 'true'}
      data-warning={assessment.warningCode ?? undefined}
      className={`space-y-1.5 ${cellClasses}`}
    >
      {labelPrefix && (
        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          {labelPrefix}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <select
          aria-label={`${labelPrefix ? `${labelPrefix} ` : ''}${t('routing.modelLabel')}`}
          disabled={disabled}
          value={target.model}
          onChange={(e) => {
            const nextModel = e.target.value;
            const allowedEfforts = getEffortOptions(provider, nextModel);
            const nextEffort = allowedEfforts.includes(target.effort)
              ? target.effort
              : (allowedEfforts[0] ?? null);
            onUpdate({ ...target, model: nextModel, effort: nextEffort });
          }}
          className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-60"
        >
          {modelOptions.map((modelId) => (
            <option key={modelId} value={modelId}>
              {modelId}
            </option>
          ))}
        </select>
        <select
          aria-label={`${labelPrefix ? `${labelPrefix} ` : ''}${t('routing.effortLabel')}`}
          disabled={disabled}
          value={currentEffortValue}
          onChange={(e) => {
            const val = e.target.value;
            onUpdate({ ...target, effort: val.length > 0 ? val : null });
          }}
          className="w-full rounded border border-slate-700/80 bg-slate-950/90 px-2 py-1 text-[11px] text-slate-300 focus:border-sky-500 focus:outline-none disabled:opacity-60"
        >
          {effortOptions.map((effort) => (
            <option key={effort ?? '__none__'} value={effort ?? ''}>
              {effort ?? '—'}
            </option>
          ))}
        </select>
      </div>

      {!assessment.valid && assessment.errorCode && (
        <div className="flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-medium text-rose-200">
          <ShieldAlert className="h-3 w-3 shrink-0" />
          <span>{assessment.errorCode}</span>
        </div>
      )}

      {assessment.valid && assessment.warningCode === 'codex_default_priority_model' && (
        <div
          className="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200"
          title={t('routing.codexPriorityHint')}
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>priority→standard</span>
        </div>
      )}
    </div>
  );
}

export function MatrixEditor({ policy, onChange, disabled }: MatrixEditorProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const toggleAllowedProvider = (provider: ProviderId) => {
    const exists = policy.allowed_providers.includes(provider);
    const nextAllowed = exists
      ? policy.allowed_providers.filter((p) => p !== provider)
      : [...policy.allowed_providers, provider];
    onChange({
      ...policy,
      allowed_providers: nextAllowed,
    });
  };

  const updatePlan = (provider: ProviderId, plan: PlanId) => {
    onChange({
      ...policy,
      plans: {
        ...policy.plans,
        [provider]: plan,
      },
    });
  };

  const updateOrchestrator = (patch: Partial<RoutingPolicy['orchestrator']>) => {
    const nextProvider = patch.provider ?? policy.orchestrator.provider;
    let nextModel = patch.model ?? policy.orchestrator.model;
    if (patch.provider && patch.provider !== policy.orchestrator.provider && !patch.model) {
      nextModel = PROVIDER_MODEL_CATALOG[nextProvider][0]?.id ?? nextModel;
    }
    const allowedEfforts = getEffortOptions(nextProvider, nextModel);
    const rawEffort = patch.effort !== undefined ? patch.effort : policy.orchestrator.effort;
    const nextEffort = allowedEfforts.includes(rawEffort) ? rawEffort : (allowedEfforts[0] ?? null);

    onChange({
      ...policy,
      orchestrator: {
        ...policy.orchestrator,
        ...patch,
        provider: nextProvider,
        model: nextModel,
        effort: nextEffort,
      },
    });
  };

  const updateClassTarget = (
    classKey: EditableClassKey,
    provider: ProviderId,
    nextTarget: RouteTarget,
    splitSlot?: 'localized' | 'cross_module',
  ) => {
    if (classKey === 'N2+' && provider === 'codex' && splitSlot) {
      const existing = policy.classes['N2+'].codex;
      const fallbackSingle: RouteTarget = isSplitTarget(existing)
        ? existing.localized
        : (existing ?? { model: 'gpt-6.1-terra', effort: 'xhigh' });
      const currentSplit = isSplitTarget(existing)
        ? existing
        : { localized: fallbackSingle, cross_module: { model: 'gpt-6.2-sol', effort: 'medium' } };

      onChange({
        ...policy,
        classes: {
          ...policy.classes,
          'N2+': {
            ...policy.classes['N2+'],
            codex: {
              ...currentSplit,
              [splitSlot]: nextTarget,
            },
          },
        },
      });
      return;
    }

    onChange({
      ...policy,
      classes: {
        ...policy.classes,
        [classKey]: {
          ...policy.classes[classKey],
          [provider]: nextTarget,
        },
      },
    });
  };

  const orchAssessment = evaluateCellCoverage(
    policy.orchestrator.provider,
    policy.plans[policy.orchestrator.provider],
    policy.orchestrator.model,
  );

  return (
    <div className="space-y-4">
      {/* Plans & Allowed Providers */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <h2 className="text-sm font-semibold text-slate-100">{t('routing.plansTitle')}</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          {PROVIDER_IDS.map((provider) => {
            const isAllowed = policy.allowed_providers.includes(provider);
            const currentPlan = policy.plans[provider] ?? PROVIDER_PLAN_OPTIONS[provider][0];
            return (
              <div
                key={provider}
                className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3"
              >
                <label className="flex items-center justify-between text-xs font-medium text-slate-200">
                  <span>{PROVIDER_LABELS[provider]}</span>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={isAllowed}
                    onChange={() => toggleAllowedProvider(provider)}
                    aria-label={`${t('routing.allowProvider')} ${PROVIDER_LABELS[provider]}`}
                    className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-sky-500"
                  />
                </label>
                <select
                  aria-label={`${t('routing.planLabel')} ${PROVIDER_LABELS[provider]}`}
                  disabled={disabled}
                  value={currentPlan}
                  onChange={(e) => updatePlan(provider, e.target.value as PlanId)}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-60"
                >
                  {PROVIDER_PLAN_OPTIONS[provider].map((planId) => (
                    <option key={planId} value={planId}>
                      {planId}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </section>

      {/* Orchestrator Config */}
      <section
        data-testid="matrix-cell-orchestrator"
        data-invalid={orchAssessment.valid ? 'false' : 'true'}
        data-warning={orchAssessment.warningCode ?? undefined}
        className={`rounded-xl border p-4 ${
          !orchAssessment.valid
            ? 'border-rose-500/80 bg-rose-950/25 ring-1 ring-rose-500/60'
            : orchAssessment.warningCode !== null
              ? 'border-amber-500/40 bg-slate-900/50'
              : 'border-slate-800 bg-slate-900/50'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">{t('routing.orchestratorTitle')}</h2>
          {!orchAssessment.valid && orchAssessment.errorCode && (
            <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-xs font-medium text-rose-200">
              <ShieldAlert className="h-3.5 w-3.5" />
              {orchAssessment.errorCode}
            </span>
          )}
          {orchAssessment.valid &&
            orchAssessment.warningCode === 'codex_default_priority_model' && (
              <span
                className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200"
                title={t('routing.codexPriorityHint')}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                priority→standard
              </span>
            )}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>{t('routing.providerLabel')}</span>
            <select
              disabled={disabled}
              value={policy.orchestrator.provider}
              onChange={(e) => updateOrchestrator({ provider: e.target.value as ProviderId })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            >
              {PROVIDER_IDS.map((provider) => (
                <option key={provider} value={provider}>
                  {PROVIDER_LABELS[provider]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>{t('routing.modelLabel')}</span>
            <select
              disabled={disabled}
              value={policy.orchestrator.model}
              onChange={(e) => updateOrchestrator({ model: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            >
              {getModelOptions(policy.orchestrator.provider, policy.orchestrator.model).map(
                (modelId) => (
                  <option key={modelId} value={modelId}>
                    {modelId}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>{t('routing.effortLabel')}</span>
            <select
              disabled={disabled}
              value={policy.orchestrator.effort ?? ''}
              onChange={(e) =>
                updateOrchestrator({ effort: e.target.value.length > 0 ? e.target.value : null })
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            >
              {getEffortOptions(policy.orchestrator.provider, policy.orchestrator.model).map(
                (effort) => (
                  <option key={effort ?? '__none__'} value={effort ?? ''}>
                    {effort ?? '—'}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>{t('routing.modeLabel')}</span>
            <select
              disabled={disabled}
              value={policy.orchestrator.mode}
              onChange={(e) => updateOrchestrator({ mode: e.target.value as OrchestratorMode })}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            >
              {ORCHESTRATOR_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* Routing Matrix Table */}
      <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-300">
              <th className="px-3 py-2.5 font-semibold">{t('routing.classColumn')}</th>
              {PROVIDER_IDS.map((provider) => (
                <th key={provider} className="px-3 py-2.5 font-semibold">
                  {PROVIDER_LABELS[provider]}
                  <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                    ({policy.plans[provider] ?? 'unknown'})
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {/* N0 row (Script Registry, 0 LLM) */}
            <tr className="bg-slate-950/30">
              <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300">N0</td>
              <td colSpan={3} className="px-3 py-2.5 text-slate-400">
                {t('routing.n0Description')}
              </td>
            </tr>

            {EDITABLE_CLASSES.map((classKey) => {
              const row = policy.classes[classKey];
              if (!row) {
                return null;
              }
              return (
                <tr key={classKey} className="align-top">
                  <td className="px-3 py-3 font-mono font-semibold text-slate-100">{classKey}</td>
                  {PROVIDER_IDS.map((provider) => {
                    const cellEntry = row[provider];
                    const plan = policy.plans[provider];

                    if (classKey === 'N2+' && provider === 'codex' && isSplitTarget(cellEntry)) {
                      return (
                        <td key={provider} className="min-w-[210px] px-3 py-2.5">
                          <div className="space-y-2">
                            <TargetCellEditor
                              testId="matrix-cell-N2+-codex-localized"
                              provider="codex"
                              plan={plan}
                              target={cellEntry.localized}
                              labelPrefix={t('routing.splitLocalized')}
                              disabled={disabled}
                              t={t}
                              onUpdate={(next) =>
                                updateClassTarget('N2+', 'codex', next, 'localized')
                              }
                            />
                            <TargetCellEditor
                              testId="matrix-cell-N2+-codex-cross_module"
                              provider="codex"
                              plan={plan}
                              target={cellEntry.cross_module}
                              labelPrefix={t('routing.splitCrossModule')}
                              disabled={disabled}
                              t={t}
                              onUpdate={(next) =>
                                updateClassTarget('N2+', 'codex', next, 'cross_module')
                              }
                            />
                          </div>
                        </td>
                      );
                    }

                    const simpleTarget: RouteTarget =
                      cellEntry && !isSplitTarget(cellEntry)
                        ? cellEntry
                        : {
                            model: PROVIDER_MODEL_CATALOG[provider][0]?.id ?? '',
                            effort: 'medium',
                          };

                    return (
                      <td key={provider} className="min-w-[195px] px-3 py-2.5">
                        <TargetCellEditor
                          testId={`matrix-cell-${classKey}-${provider}`}
                          provider={provider}
                          plan={plan}
                          target={simpleTarget}
                          disabled={disabled}
                          t={t}
                          onUpdate={(next) => updateClassTarget(classKey, provider, next)}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

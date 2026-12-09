import {
  MODEL_SPEEDS,
  type PlanId,
  PROVIDER_IDS,
  type ProviderId,
  ROUTING_CLASSES,
  ROUTING_ROLES,
  type RouteTarget,
  type RoutingCell,
  type RoutingChoice,
  type RoutingClass,
  type RoutingPolicyV2,
  type RoutingRole,
} from '@hs/protocol';
import { Lock } from 'lucide-react';
import { cloneElement, type ReactElement, useId, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { PROVIDER_PLAN_OPTIONS } from './catalog';

export const routingFieldClass =
  'rounded-md border border-line-strong bg-panel px-2 py-1 text-xs text-fg';
const cardClass = 'rounded-xl border border-line bg-panel/50 p-4';
const actionClass =
  'rounded-md border border-line px-2 py-1 text-xs text-fg hover:bg-hover disabled:opacity-60';

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-w-0 flex-col gap-1 text-xs text-muted">
      {label}
      {cloneElement(children, { id })}
    </label>
  );
}

function TargetFields({
  target,
  onChange,
}: {
  target: RouteTarget;
  onChange: (target: RouteTarget) => void;
}) {
  const { t } = useT();
  return (
    <div className="flex flex-wrap gap-3">
      <Field label={t('dispatcher.target.effort')}>
        <input
          className={routingFieldClass}
          size={8}
          value={target.effort ?? ''}
          onChange={(event) => onChange({ ...target, effort: event.currentTarget.value || null })}
        />
      </Field>
      <Field label={t('routing.studio.speed')}>
        <select
          className={routingFieldClass}
          value={target.speed ?? 'standard'}
          onChange={(event) =>
            onChange({ ...target, speed: event.currentTarget.value as RouteTarget['speed'] })
          }
        >
          {MODEL_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <input
          type="checkbox"
          checked={target.requires_justification ?? false}
          onChange={(event) =>
            onChange({ ...target, requires_justification: event.currentTarget.checked })
          }
        />
        {t('routing.studio.justification')}
      </label>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <input
          type="checkbox"
          checked={target.requires_confirmation ?? false}
          onChange={(event) =>
            onChange({ ...target, requires_confirmation: event.currentTarget.checked })
          }
        />
        {t('routing.studio.confirmation')}
      </label>
    </div>
  );
}

function ModelFields({
  target,
  models,
  onChange,
}: {
  target: RouteTarget;
  models: readonly string[];
  onChange: (target: RouteTarget) => void;
}) {
  const { t } = useT();
  return (
    <>
      <Field label={t('dispatcher.target.model')}>
        <select
          className={routingFieldClass}
          value={target.model}
          onChange={(event) =>
            onChange({ ...target, model: event.currentTarget.value, effort: null })
          }
        >
          {!models.includes(target.model) && <option value={target.model}>{target.model}</option>}
          {models.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
      </Field>
      <TargetFields target={target} onChange={onChange} />
    </>
  );
}

function ChoiceEditor({
  choice,
  allowed,
  taskClass,
  onChange,
}: {
  choice: RoutingChoice;
  allowed: RoutingPolicyV2['allowed'];
  taskClass: RoutingClass;
  onChange: (choice: RoutingChoice) => void;
}) {
  const { t } = useT();
  const { provider, target } = choice;
  const models = allowed[provider] ?? [];
  const split = 'localized' in target;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('dispatcher.target.harness')}>
          <select
            className={routingFieldClass}
            value={provider}
            onChange={(event) => {
              const next = event.currentTarget.value as ProviderId;
              const model = allowed[next]?.[0];
              if (model) onChange({ provider: next, target: { model, effort: null } });
            }}
          >
            {PROVIDER_IDS.filter((id) => id === provider || (allowed[id]?.length ?? 0) > 0).map(
              (id) => (
                <option key={id} value={id}>
                  {formatProviderName(id)}
                </option>
              ),
            )}
          </select>
        </Field>
        {taskClass === 'N2+' && (
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input
              type="checkbox"
              checked={split}
              onChange={(event) => {
                const current = split ? target.localized : target;
                onChange({
                  provider,
                  target: event.currentTarget.checked
                    ? { localized: current, cross_module: current }
                    : current,
                });
              }}
            />
            {t('routing.studio.split')}
          </label>
        )}
      </div>
      {split ? (
        (['localized', 'cross_module'] as const).map((scope) => (
          <fieldset
            key={scope}
            className="flex flex-wrap items-end gap-2 rounded-md border border-line p-2"
          >
            <legend className="px-1 text-xs text-muted">
              {t(
                scope === 'localized'
                  ? 'dispatcher.preview.localized'
                  : 'dispatcher.preview.crossModule',
              )}
            </legend>
            <ModelFields
              target={target[scope]}
              models={models}
              onChange={(next) => onChange({ provider, target: { ...target, [scope]: next } })}
            />
          </fieldset>
        ))
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <ModelFields
            target={target}
            models={models}
            onChange={(next) => onChange({ provider, target: next })}
          />
        </div>
      )}
    </div>
  );
}

export function RoutingStudioEditor({
  policy,
  change,
  role,
  setRole,
  taskClass,
  setTaskClass,
}: {
  policy: RoutingPolicyV2;
  change: (edit: (draft: RoutingPolicyV2) => void) => void;
  role: RoutingRole;
  setRole: (role: RoutingRole) => void;
  taskClass: RoutingClass;
  setTaskClass: (taskClass: RoutingClass) => void;
}) {
  const { t } = useT();
  const [modelInput, setModelInput] = useState<Partial<Record<ProviderId, string>>>({});
  const [selectedAlternative, setSelectedAlternative] = useState(0);
  const cell: RoutingCell = policy.roles[role][taskClass] ?? { prefer: null, alternatives: [] };
  const firstProvider = PROVIDER_IDS.find((provider) => policy.allowed[provider]?.length);
  const createChoice = () => {
    const model = firstProvider && policy.allowed[firstProvider]?.[0];
    return firstProvider && model
      ? { provider: firstProvider, target: { model, effort: null } }
      : null;
  };
  const editCell = (next: RoutingCell) =>
    change((draft) => {
      draft.roles[role][taskClass] = next;
    });
  const alternative = cell.alternatives[selectedAlternative];
  const moveAlternative = (step: number) => {
    const otherIndex = selectedAlternative + step;
    const other = cell.alternatives[otherIndex];
    if (!other || !alternative) return;
    const alternatives = [...cell.alternatives];
    alternatives[otherIndex] = alternative;
    alternatives[selectedAlternative] = other;
    editCell({ ...cell, alternatives });
    setSelectedAlternative(otherIndex);
  };
  return (
    <>
      <section className={cardClass}>
        <h2 className="mb-3 text-sm font-semibold text-fg">{t('routing.studio.allowlist')}</h2>
        <div className="grid gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {PROVIDER_IDS.map((provider) => {
            const models = policy.allowed[provider] ?? [];
            const input = modelInput[provider] ?? '';
            return (
              <div key={provider} className="min-w-0 space-y-2 rounded-md border border-line p-3">
                <h3 className="text-xs font-medium">{formatProviderName(provider)}</h3>
                <Field label={t('routing.studio.plan')}>
                  <select
                    value={policy.plans[provider] ?? 'unknown'}
                    className={routingFieldClass}
                    onChange={(event) => {
                      const next = event.currentTarget.value as PlanId;
                      change((draft) => {
                        draft.plans[provider] = next;
                      });
                    }}
                  >
                    <option value="unknown">{t('routing.studio.unknown')}</option>
                    {PROVIDER_PLAN_OPTIONS[provider]
                      .filter((plan) => plan !== 'unknown')
                      .map((plan) => (
                        <option key={plan} value={plan}>
                          {plan}
                        </option>
                      ))}
                  </select>
                </Field>
                <ul className="space-y-1">
                  {models.map((model) => (
                    <li key={model} className="flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 break-words">{model}</span>
                      <button
                        className={actionClass}
                        type="button"
                        aria-label={t('routing.studio.removeModel', { model })}
                        onClick={() =>
                          change((draft) => {
                            draft.allowed[provider] = models.filter((value) => value !== model);
                          })
                        }
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
                <Field label={t('routing.studio.modelId')}>
                  <input
                    className={routingFieldClass}
                    value={input}
                    maxLength={160}
                    onChange={(event) =>
                      setModelInput({ ...modelInput, [provider]: event.currentTarget.value })
                    }
                  />
                </Field>
                <button
                  className={actionClass}
                  type="button"
                  disabled={!input.trim() || models.includes(input.trim())}
                  onClick={() => {
                    change((draft) => {
                      draft.allowed[provider] = [...models, input.trim()];
                    });
                    setModelInput({ ...modelInput, [provider]: '' });
                  }}
                >
                  {t('routing.studio.addModel')}
                </button>
              </div>
            );
          })}
        </div>
      </section>
      <section className={cardClass}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <h2 className="mr-auto text-sm font-semibold text-fg">{t('routing.studio.matrix')}</h2>
          <Field label={t('routing.studio.role')}>
            <select
              value={role}
              className={routingFieldClass}
              onChange={(event) => {
                setRole(event.currentTarget.value as RoutingRole);
                setSelectedAlternative(0);
              }}
            >
              {ROUTING_ROLES.map((id) => (
                <option key={id} value={id}>
                  {t(`routing.studio.role.${id}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('dispatcher.preview.class')}>
            <select
              value={taskClass}
              className={routingFieldClass}
              onChange={(event) => {
                setTaskClass(event.currentTarget.value as RoutingClass);
                setSelectedAlternative(0);
              }}
            >
              {ROUTING_CLASSES.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <fieldset className="mb-3 space-y-2 rounded-md border border-line p-3">
          <legend className="px-1 text-xs font-semibold">{t('routing.studio.preferred')}</legend>
          {cell.prefer && (
            <ChoiceEditor
              choice={cell.prefer}
              allowed={policy.allowed}
              taskClass={taskClass}
              onChange={(prefer) => editCell({ ...cell, prefer })}
            />
          )}
          <button
            type="button"
            className={actionClass}
            disabled={!cell.prefer && !firstProvider}
            onClick={() => editCell({ ...cell, prefer: cell.prefer ? null : createChoice() })}
          >
            {t(cell.prefer ? 'routing.studio.removeRoute' : 'routing.studio.addRoute')}
          </button>
        </fieldset>
        <fieldset className="space-y-2 rounded-md border border-line p-3">
          <legend className="px-1 text-xs font-semibold">{t('routing.studio.alternatives')}</legend>
          {cell.alternatives.length > 0 && (
            <Field label={t('routing.studio.alternative')}>
              <select
                className={routingFieldClass}
                value={selectedAlternative}
                onChange={(event) => setSelectedAlternative(Number(event.currentTarget.value))}
              >
                {cell.alternatives.map(({ provider, target }, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: alternatives are ordered positions with no component state
                  <option key={`${provider}-${index}`} value={index}>
                    {index + 1} · {formatProviderName(provider)} ·{' '}
                    {'localized' in target ? target.localized.model : target.model}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {alternative && (
            <ChoiceEditor
              choice={alternative}
              allowed={policy.allowed}
              taskClass={taskClass}
              onChange={(next) =>
                editCell({
                  ...cell,
                  alternatives: cell.alternatives.map((item, index) =>
                    index === selectedAlternative ? next : item,
                  ),
                })
              }
            />
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={actionClass}
              disabled={!firstProvider}
              onClick={() => {
                const added = createChoice();
                if (added) {
                  editCell({ ...cell, alternatives: [...cell.alternatives, added] });
                  setSelectedAlternative(cell.alternatives.length);
                }
              }}
            >
              {t('routing.studio.addRoute')}
            </button>
            <button
              type="button"
              className={actionClass}
              disabled={!alternative}
              onClick={() => {
                const alternatives = cell.alternatives.filter(
                  (_, index) => index !== selectedAlternative,
                );
                editCell({ ...cell, alternatives });
                setSelectedAlternative(Math.max(0, selectedAlternative - 1));
              }}
            >
              {t('routing.studio.removeRoute')}
            </button>
            <button
              type="button"
              className={actionClass}
              disabled={!alternative || selectedAlternative === 0}
              onClick={() => moveAlternative(-1)}
            >
              {t('routing.studio.moveUp')}
            </button>
            <button
              type="button"
              className={actionClass}
              disabled={!alternative || selectedAlternative >= cell.alternatives.length - 1}
              onClick={() => moveAlternative(1)}
            >
              {t('routing.studio.moveDown')}
            </button>
          </div>
        </fieldset>
      </section>
      <section className={cardClass}>
        <h2 className="mb-3 text-sm font-semibold text-fg">{t('routing.studio.limits')}</h2>
        <div className="flex flex-wrap gap-3">
          {(Object.keys(policy.budget) as Array<keyof RoutingPolicyV2['budget']>).map((key) => (
            <Field key={key} label={t(`routing.studio.budget.${key}`)}>
              <input
                type="number"
                className={`${routingFieldClass} w-24`}
                value={policy.budget[key]}
                min={key === 'max_concurrent_sessions' ? 1 : 0}
                max={key === 'quota_floor_pct' ? 100 : undefined}
                step={key === 'quota_floor_pct' ? 'any' : 1}
                onChange={(event) => {
                  const value = event.currentTarget.valueAsNumber;
                  if (Number.isFinite(value))
                    change((draft) => {
                      draft.budget[key] = value;
                    });
                }}
              />
            </Field>
          ))}
          <Field label={t('routing.studio.differentProvider')}>
            <select
              className={routingFieldClass}
              value={policy.review.different_provider}
              onChange={(event) => {
                const value = event.currentTarget.value === 'required' ? 'required' : 'preferred';
                change((draft) => {
                  draft.review.different_provider = value;
                });
              }}
            >
              <option value="preferred">{t('routing.studio.preferred')}</option>
              <option value="required">{t('routing.studio.required')}</option>
            </select>
          </Field>
        </div>
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {(['reviewLock', 'writerLock', 'approvalLock', 'worktreeLock'] as const).map((item) => (
            <li key={item} className="flex items-center gap-1.5">
              <Lock className="size-3" aria-hidden="true" />
              {t(`routing.studio.${item}`)}
            </li>
          ))}
        </ul>
      </section>
      <section className={cardClass}>
        <h2 className="mb-3 text-sm font-semibold text-fg">{t('routing.studio.coordinator')}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('dispatcher.target.harness')}>
            <select
              className={routingFieldClass}
              value={policy.orchestrator.provider}
              onChange={(event) => {
                const provider = event.currentTarget.value as ProviderId;
                change((draft) => {
                  draft.orchestrator.provider = provider;
                  draft.orchestrator.model =
                    draft.allowed[provider]?.[0] ?? draft.orchestrator.model;
                  draft.orchestrator.effort = null;
                });
              }}
            >
              {PROVIDER_IDS.map((provider) => (
                <option key={provider} value={provider}>
                  {formatProviderName(provider)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('dispatcher.target.model')}>
            <input
              className={routingFieldClass}
              value={policy.orchestrator.model}
              onChange={(event) => {
                const value = event.currentTarget.value;
                change((draft) => {
                  draft.orchestrator.model = value;
                });
              }}
            />
          </Field>
          <Field label={t('dispatcher.target.effort')}>
            <input
              className={routingFieldClass}
              size={8}
              value={policy.orchestrator.effort ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                change((draft) => {
                  draft.orchestrator.effort = value || null;
                });
              }}
            />
          </Field>
          <Field label={t('routing.studio.mode')}>
            <select
              className={routingFieldClass}
              value={policy.orchestrator.mode}
              onChange={(event) => {
                const mode =
                  event.currentTarget.value === 'semi_autonomous' ? 'semi_autonomous' : 'copilot';
                change((draft) => {
                  draft.orchestrator.mode = mode;
                });
              }}
            >
              <option value="copilot">{t('routing.studio.copilot')}</option>
              <option value="semi_autonomous">{t('routing.studio.semiAutonomous')}</option>
            </select>
          </Field>
        </div>
      </section>
    </>
  );
}

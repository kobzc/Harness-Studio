import type { PlanId } from '@hs/protocol';
import {
  type DirectProvider,
  type DispatchTarget,
  PlanIdSchema,
  PROVIDER_IDS,
  type ProviderId,
  ROUTING_CLASSES,
  ROUTING_ROLES,
  type RouteTarget,
  type RoutingChoice,
  type RoutingClass,
  type RoutingPolicyV2,
  type RoutingRole,
} from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronRight,
  Cpu,
  LayoutGrid,
  Lock,
  Network,
  Orbit,
  SlidersHorizontal,
  Star,
  Sun,
  Terminal,
  Workflow,
} from 'lucide-react';
import { cloneElement, type ReactElement, useId, useState } from 'react';
import { StudioDialog } from '../../components/StudioDialog';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall } from '../../lib/core';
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

type Edit = (edit: (draft: RoutingPolicyV2) => void) => void;
type Profile = Pick<RouteTarget, 'model' | 'effort'>;
const icons = { codex: Terminal, claude: Sun, antigravity: Orbit };
const colors = { codex: 'text-codex', antigravity: 'text-antigravity', claude: 'text-claude' };

function Profiles({
  value,
  targets,
  update,
}: {
  value: Profile;
  targets: DispatchTarget[];
  update: (target: Profile) => void;
}) {
  const { t } = useT();
  const models = [...new Set(targets.map((target) => target.model))];
  const efforts = targets.filter((target) => target.model === value.model);
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
      <Field label={t('dispatcher.target.model')}>
        <select
          disabled={!models.length}
          className={routingFieldClass}
          value={value.model}
          onChange={(event) => {
            const next = targets.find((item) => item.model === event.currentTarget.value);
            if (next) update({ model: next.model, effort: next.effort });
          }}
        >
          {!models.includes(value.model) && (
            <option disabled value={value.model}>
              {value.model || '—'}
            </option>
          )}
          {models.map((model) => (
            <option key={model}>{model}</option>
          ))}
        </select>
      </Field>
      <Field label={t('dispatcher.target.effort')}>
        <select
          disabled={!efforts.length}
          className={routingFieldClass}
          value={value.effort ?? ''}
          onChange={(event) => update({ ...value, effort: event.currentTarget.value || null })}
        >
          {!efforts.some((item) => item.effort === value.effort) && (
            <option disabled value={value.effort ?? ''}>
              {value.effort ?? '—'}
            </option>
          )}
          {efforts.map(({ effort }) => (
            <option key={effort} value={effort ?? ''}>
              {effort ?? '—'}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function authorize(draft: RoutingPolicyV2, account: DirectProvider, model: string) {
  const { provider, plan } = account.connection;
  const observed = PlanIdSchema.safeParse(plan);
  if (observed.success && observed.data !== 'unknown') draft.plans[provider] = observed.data;
  draft.allowed[provider] ??= [];
  const allowed = draft.allowed[provider];
  if (!allowed.includes(model)) allowed.push(model);
}

function Coordinator({
  policy,
  change,
  accounts,
  provider,
}: {
  policy: RoutingPolicyV2;
  change: Edit;
  accounts: DirectProvider[];
  provider: ProviderId;
}) {
  const { t } = useT();
  const mode = policy.coordination ?? 'global';
  const global = mode === 'global';
  const id = global ? policy.orchestrator.provider : provider;
  const account = accounts.find((item) => item.connection.provider === id);
  const current = global ? policy.orchestrator : policy.individual?.[id];
  const select = (
    account: DirectProvider,
    profile: Profile,
    behavior = current?.mode ?? 'copilot',
  ) =>
    change((draft) => {
      const { provider } = account.connection;
      authorize(draft, account, profile.model);
      const config = { model: profile.model, effort: profile.effort, mode: behavior };
      if (global) draft.orchestrator = { provider, ...config };
      else {
        draft.individual ??= {};
        draft.individual[provider] = config;
      }
    });
  return (
    <div className="studio-coordinator">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Workflow size={16} className="text-accent-2" />
        <select
          className={routingFieldClass}
          aria-label={t('routing.studio.coordinator')}
          value={mode}
          onChange={(e) => {
            const value = e.currentTarget.value as typeof mode;
            change((d) => {
              d.coordination = value;
            });
          }}
        >
          {(['none', 'individual', 'global'] as const).map((key) => (
            <option key={key} value={key}>
              {t(`studio.${key}`)}
            </option>
          ))}
        </select>
        {mode !== 'none' && (
          <b className="font-head text-sm">
            {global ? t('routing.studio.coordinator') : formatProviderName(id)}
          </b>
        )}
        {mode === 'individual' && (
          <input
            type="checkbox"
            aria-label={t('studio.enabled')}
            checked={!!current}
            disabled={!current && !account?.targets.length}
            onChange={() => {
              if (current)
                change((d) => {
                  if (d.individual) delete d.individual[id];
                });
              else if (account?.targets[0]) select(account, account.targets[0]);
            }}
          />
        )}
      </div>
      {mode !== 'none' && current && (
        <details className="mt-1">
          <summary className="cursor-pointer text-center text-xs text-muted hover:text-accent">
            {global && `${formatProviderName(id)} · `}
            {current.model} · {current.effort ?? '—'}
          </summary>
          <div className="mt-3 grid gap-3">
            {global && (
              <select
                className={routingFieldClass}
                aria-label={t('dispatcher.target.harness')}
                value={id}
                onChange={(e) => {
                  const next = accounts.find(
                    (a) => a.connection.provider === e.currentTarget.value,
                  );
                  if (next?.targets[0]) select(next, next.targets[0]);
                }}
              >
                {PROVIDER_IDS.map((p) => (
                  <option
                    key={p}
                    value={p}
                    disabled={!accounts.find((a) => a.connection.provider === p)?.targets.length}
                  >
                    {formatProviderName(p)}
                  </option>
                ))}
              </select>
            )}
            <Profiles
              value={current}
              targets={account?.targets ?? []}
              update={(next) => account && select(account, next)}
            />
            <Field label={t('routing.studio.mode')}>
              <select
                className={routingFieldClass}
                disabled={!account?.targets.length}
                value={current.mode}
                onChange={(e) =>
                  account &&
                  select(
                    account,
                    current,
                    e.currentTarget.value === 'copilot' ? 'copilot' : 'semi_autonomous',
                  )
                }
              >
                <option value="copilot">{t('routing.studio.copilot')}</option>
                <option value="semi_autonomous">{t('routing.studio.semiAutonomous')}</option>
              </select>
            </Field>
          </div>
        </details>
      )}
    </div>
  );
}

function choices(policy: RoutingPolicyV2, role: RoutingRole, level: RoutingClass) {
  const cell = policy.roles[role][level];
  return [cell?.prefer, ...(cell?.alternatives ?? [])].filter(
    (item): item is RoutingChoice => !!item,
  );
}
function describe(target?: RoutingChoice['target']): Profile | undefined {
  if (!target) return;
  if ('localized' in target)
    return {
      model: [target.localized.model, target.cross_module.model].join(' / '),
      effort: [target.localized.effort, target.cross_module.effort].join(' / '),
    };
  return target;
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

  const [layout, setLayout] = useState(() =>
    localStorage.getItem('hs.routing.layout') === 'canvas' ? 'canvas' : 'cards',
  );
  const [selected, pick] = useState<ProviderId>();
  const [open, show] = useState(false);
  const catalog = useQuery({
    queryKey: ['direct', 'providers'],
    queryFn: () => coreCall('direct.providers', {}),
  });
  const accounts = Array.isArray(catalog.data) ? catalog.data : [];
  const provider =
    selected ?? accounts.find((a) => a.targets.length)?.connection.provider ?? 'codex';
  const account = accounts.find((a) => a.connection.provider === provider);
  const targets = account?.targets ?? [];
  const all = choices(policy, role, taskClass);
  const index = all.findIndex((choice) => choice.provider === provider);
  const current = all[index];
  const target = current?.target;
  const setChoice = (next?: RoutingChoice['target'], position = index) => {
    const list = all.slice();
    if (index >= 0) list.splice(index, 1);
    if (next) list.splice(position < 0 ? list.length : position, 0, { provider, target: next });
    change((d) => {
      if (next && account)
        for (const item of 'localized' in next ? [next.localized, next.cross_module] : [next])
          authorize(d, account, item.model);
      d.roles[role][taskClass] = { prefer: list[0] ?? null, alternatives: list.slice(1) };
    });
  };
  const editProfile = (profile: RouteTarget, send: (target: RouteTarget) => void) => (
    <div className="space-y-3">
      <Profiles
        targets={targets}
        value={profile}
        update={(next) => send({ ...profile, ...next, speed: 'standard' })}
      />
      <details>
        <summary className="cursor-pointer text-xs text-muted">{t('studio.advanced')}</summary>
        {(['requires_justification', 'requires_confirmation'] as const).map((key) => (
          <label key={key} className="mt-2 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={!!profile[key]}
              onChange={(e) => send({ ...profile, [key]: e.currentTarget.checked })}
            />
            {t(
              key === 'requires_justification'
                ? 'routing.studio.justification'
                : 'routing.studio.confirmation',
            )}
          </label>
        ))}
      </details>
    </div>
  );
  return (
    <div className="studio-routes">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="studio-switch">
          {(['cards', 'canvas'] as const).map((key) => {
            const Icon = key === 'cards' ? LayoutGrid : Network;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={layout === key}
                onClick={() => {
                  setLayout(key);
                  localStorage.setItem('hs.routing.layout', key);
                }}
              >
                <Icon size={15} />
                {t(`studio.${key}`)}
              </button>
            );
          })}
        </div>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <Cpu size={14} />
          {t('studio.local')}
        </span>
      </div>
      <div className={layout === 'canvas' ? 'studio-map' : 'studio-cards'}>
        <Coordinator policy={policy} change={change} accounts={accounts} provider={provider} />
        <div className="studio-harnesses">
          {PROVIDER_IDS.map((id) => {
            const Icon = icons[id];
            const item = accounts.find((a) => a.connection.provider === id);
            return (
              <button
                type="button"
                key={id}
                aria-pressed={id === provider}
                onClick={() => pick(id)}
              >
                <Icon size={20} className={colors[id]} />
                <span>
                  <strong>{formatProviderName(id)}</strong>
                  <small>
                    {item?.targets.length
                      ? (item.connection.plan ?? t('studio.enabled'))
                      : t('studio.disconnected')}
                  </small>
                </span>
                {id === provider && <Check size={15} className="ml-auto text-accent" />}
              </button>
            );
          })}
        </div>
        {!targets.length && (
          <p className="studio-help my-2 text-center text-xs text-muted">{t('studio.noCatalog')}</p>
        )}
        <div className="studio-role mb-3 mt-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-head text-base font-semibold">{t('studio.profiles')}</h2>
          <select
            className={routingFieldClass}
            aria-label={t('routing.studio.role')}
            value={role}
            onChange={(e) => setRole(e.currentTarget.value as RoutingRole)}
          >
            {ROUTING_ROLES.map((id) => (
              <option value={id} key={id}>
                {t(`routing.studio.role.${id}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="studio-levels">
          {ROUTING_CLASSES.map((level) => {
            const list = choices(policy, role, level);
            const route = list.find((item) => item.provider === provider);
            const profile = describe(route?.target);
            return (
              <button
                type="button"
                key={level}
                data-level={level}
                aria-label={[level, t(`studio.${level}`), profile?.model, profile?.effort].join(
                  ' ',
                )}
                aria-pressed={taskClass === level}
                onClick={() => {
                  pick(provider);
                  setTaskClass(level);
                  show(true);
                }}
              >
                <span className="flex items-center gap-2">
                  <b className="font-code text-accent">{level}</b>
                  <span className="text-xs text-muted">{t(`studio.${level}`)}</span>
                  {route && list[0] === route && (
                    <Star
                      size={12}
                      className="ml-auto text-warn"
                      aria-label={t('routing.studio.preferred')}
                    />
                  )}
                  <ChevronRight size={13} className="text-muted" />
                </span>
                <strong title={profile?.model}>
                  {profile?.model ? (
                    <>
                      <span aria-hidden="true">
                        {profile.model
                          .replace(
                            /gpt-6(?:\.\d+)?-(\w+)/g,
                            (_, name: string) => name[0]?.toUpperCase() + name.slice(1),
                          )
                          .replace(
                            /gemini-4-(\w+)/g,
                            (_, name: string) => name[0]?.toUpperCase() + name.slice(1),
                          )
                          .replace(
                            /claude-(\w+)-(\d+)-(\d+)/g,
                            (_, name: string, major: string, minor: string) =>
                              [name[0]?.toUpperCase() + name.slice(1), `${major}.${minor}`].join(
                                ' ',
                              ),
                          )}
                      </span>
                      <span className="sr-only">{profile.model}</span>
                    </>
                  ) : (
                    t('studio.empty')
                  )}
                </strong>
                <small>{profile?.effort ?? '—'}</small>
              </button>
            );
          })}
        </div>
      </div>
      {open && (
        <StudioDialog
          title={`${formatProviderName(provider)} · ${taskClass} · ${t(`studio.${taskClass}`)}`}
          onClose={() => show(false)}
        >
          <div className="space-y-4">
            {target ? (
              <>
                <fieldset className="space-y-3">
                  <legend className="mb-2 text-sm font-semibold text-accent">
                    {t(index === 0 ? 'routing.studio.preferred' : 'routing.studio.alternative')}
                  </legend>
                  {provider === 'codex' && taskClass === 'N2+' && (
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={'localized' in target}
                        onChange={() =>
                          setChoice(
                            'localized' in target
                              ? target.localized
                              : { localized: target, cross_module: target },
                          )
                        }
                      />
                      {t('routing.studio.split')}
                    </label>
                  )}
                  {'localized' in target
                    ? (['localized', 'cross_module'] as const).map((scope) => (
                        <section key={scope}>
                          <h3 className="mb-2 text-xs">
                            {t(
                              scope === 'localized'
                                ? 'dispatcher.preview.localized'
                                : 'dispatcher.preview.crossModule',
                            )}
                          </h3>
                          {editProfile(target[scope], (next) =>
                            setChoice({ ...target, [scope]: next }),
                          )}
                        </section>
                      ))
                    : editProfile(target, setChoice)}
                </fieldset>
                <div className="flex flex-wrap gap-2">
                  {index > 0 && (
                    <button
                      type="button"
                      className={actionClass}
                      onClick={() => setChoice(target, index - 1)}
                    >
                      {t('routing.studio.moveUp')}
                    </button>
                  )}
                  {index < all.length - 1 && (
                    <button
                      type="button"
                      className={actionClass}
                      onClick={() => setChoice(target, index + 1)}
                    >
                      {t('routing.studio.moveDown')}
                    </button>
                  )}
                  <button type="button" className={actionClass} onClick={() => setChoice()}>
                    {t('routing.studio.removeRoute')}
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                disabled={!targets.length}
                className={actionClass}
                onClick={() => {
                  const first = targets[0];
                  if (first) setChoice({ model: first.model, effort: first.effort });
                }}
              >
                {t('routing.studio.addRoute')}
              </button>
            )}
            <p className="text-xs text-muted">
              {t(targets.length ? 'studio.extra' : 'studio.noCatalog')}
            </p>
            <button
              className="rounded-lg bg-accent px-4 py-2 text-sm text-accent-fg"
              type="button"
              onClick={() => show(false)}
            >
              {t('workspace.window.close')}
            </button>
          </div>
        </StudioDialog>
      )}
      <details className="mt-5 space-y-3">
        <summary className="cursor-pointer text-sm text-muted">
          <SlidersHorizontal className="mr-2 inline" size={14} />
          {t('studio.advanced')}
        </summary>
        <section className={cardClass}>
          <h2 className="mb-3 text-sm font-semibold text-fg">{t('routing.studio.allowlist')}</h2>
          <div className="grid gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
            {PROVIDER_IDS.map((provider) => {
              const models = policy.allowed[provider] ?? [];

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
                </div>
              );
            })}
          </div>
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
      </details>
    </div>
  );
}

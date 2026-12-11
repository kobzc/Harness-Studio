import {
  type DispatchOption,
  type DispatchReason,
  type DispatchTarget,
  PROVIDER_IDS,
  type ProviderId,
  TASK_CLASSES,
  type TaskClass,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { REQUIRED_ATTESTATION_DEFINITIONS } from '../../components/AttestationCard';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { HARNESS_COLOR } from '../../indicators/QuotaOrb';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ModelRecommendations } from '../runs/Intelligence';
import { runButton } from '../runs/RunDetails';

const selectClass =
  'rounded-md border border-line-strong bg-panel px-2 py-1 text-xs text-fg disabled:opacity-60';

const sameChoice = (a: DispatchTarget, b: DispatchTarget | null | undefined) =>
  b &&
  a.provider === b.provider &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.speed === b.speed &&
  (a.serviceTier ?? 'standard') === (b.serviceTier ?? 'standard');

function OptionStatus({ option }: { option: DispatchOption }) {
  const { t } = useT();
  return (
    <p className="text-[11px] text-muted">
      <strong>{t(`dispatcher.availability.${option.availability}`)}</strong>
      {' · '}
      <span>{t(`dispatcher.preview.${option.reason}`)}</span>
    </p>
  );
}

export interface TargetPickerProps {
  projectId: string;
  provider: ProviderId;
  onProviderChange: (provider: ProviderId) => void;
  target: DispatchTarget | null;
  onTargetChange: (target: DispatchTarget | null) => void;
  blockReason?: DispatchReason;
}

export function TargetPicker({
  projectId,
  provider,
  onProviderChange,
  target,
  onTargetChange,
  blockReason,
}: TargetPickerProps) {
  const { t } = useT();
  const client = useQueryClient();
  const coreReady = useUiStore((state) => state.coreStatus.state === 'ready');
  const options = useQuery({
    queryKey: ['dispatch', projectId, 'options'],
    queryFn: () => coreCall('dispatch.options', { projectId }),
    enabled: coreReady,
  });
  const [modelDraft, setModelDraft] = useState('');
  const [taskClass, setTaskClass] = useState<TaskClass>('N1');
  const [scope, setScope] = useState<'localized' | 'cross_module'>('localized');
  const providerOptions = (options.data ?? []).filter(
    (option) => option.target.provider === provider,
  );
  const models = [...new Set(providerOptions.map((option) => option.target.model))];
  const model = target?.model ?? modelDraft;
  const viableModel = models.includes(model) ? model : '';
  const selected = providerOptions.find(({ target: choice }) => sameChoice(choice, target));
  const readProfile = (choice: DispatchTarget) =>
    coreCall('dispatch.setup.check', {
      projectId,
      target: { ...choice, serviceTier: choice.serviceTier ?? 'standard' },
    });
  const check = useMutation({
    mutationFn: readProfile,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['dispatch', projectId] });
    },
  });
  const attest = useMutation({
    mutationFn: async ({ choice, name }: { choice: DispatchTarget; name: string }) => {
      await coreCall('attestations.set', { provider: choice.provider, name, value: true });
      await check.mutateAsync(choice);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['attestations'] });
    },
  });
  const preview = useQuery({
    queryKey: ['dispatch', projectId, 'preview', taskClass, scope, selected?.target],
    queryFn: () =>
      coreCall('dispatch.preview', { projectId, taskClass, scope, target: selected?.target }),
    enabled: coreReady && selected !== undefined,
  });
  const verdict =
    selected && sameChoice(selected.target, check.variables) ? check.data?.reason : undefined;
  const assessment = verdict ?? blockReason;
  const attestation =
    assessment === 'attestation_required' &&
    selected &&
    REQUIRED_ATTESTATION_DEFINITIONS.find((item) => item.provider === selected.target.provider);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="radiogroup"
          aria-label={t('dispatcher.target.harness')}
          className="flex flex-wrap items-center gap-1"
        >
          {PROVIDER_IDS.filter((id) =>
            options.data?.some((option) => option.target.provider === id),
          ).map((id) => (
            <label
              key={id}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium focus-within:ring-2 focus-within:ring-accent ${
                id === provider ? 'border-accent/45 bg-accent-soft' : 'border-line hover:bg-hover'
              }`}
            >
              <input
                type="radio"
                name="dispatcher-direct-harness"
                value={id}
                checked={id === provider}
                onChange={() => {
                  onProviderChange(id);
                  onTargetChange(null);
                  setModelDraft('');
                }}
                className="sr-only"
              />
              <span
                className="size-2 rounded-full"
                style={{ background: HARNESS_COLOR[id] }}
                aria-hidden="true"
              />
              {formatProviderName(id)}
            </label>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          {t('dispatcher.target.model')}
          <select
            value={viableModel}
            disabled={models.length === 0}
            onChange={(event) => {
              setModelDraft(event.currentTarget.value);
              onTargetChange(null);
            }}
            className={selectClass}
          >
            <option value="">{t('dispatcher.target.choose')}</option>
            {models.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          {t('dispatcher.target.effort')}
          <select
            value={selected ? JSON.stringify(selected.target) : ''}
            disabled={viableModel === ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onTargetChange(
                providerOptions.find((option) => JSON.stringify(option.target) === value)?.target ??
                  null,
              );
            }}
            className={selectClass}
          >
            <option value="">{t('dispatcher.target.choose')}</option>
            {providerOptions
              .filter((option) => option.target.model === viableModel)
              .map((option) => {
                const key = JSON.stringify(option.target);
                return (
                  <option key={key} value={key}>
                    {option.target.effort ?? t('dispatcher.target.default')}
                    {option.target.speed === 'standard' ? '' : ` · ${option.target.speed}`}
                    {option.target.serviceTier ? ` · ${option.target.serviceTier}` : ''}
                    {' · '}
                    {t(`dispatcher.availability.${option.availability}`)}
                  </option>
                );
              })}
          </select>
        </label>
        {selected && (
          <>
            <label className="inline-flex items-center gap-1.5 text-xs text-muted">
              {t('dispatcher.preview.class')}
              <select
                value={taskClass}
                onChange={(event) => setTaskClass(event.currentTarget.value as TaskClass)}
                className={selectClass}
              >
                {TASK_CLASSES.filter((value) => value !== 'N0').map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            {taskClass === 'N2+' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-muted">
                {t('dispatcher.preview.scope')}
                <select
                  value={scope}
                  onChange={(event) =>
                    setScope(
                      event.currentTarget.value === 'cross_module' ? 'cross_module' : 'localized',
                    )
                  }
                  className={selectClass}
                >
                  <option value="localized">{t('dispatcher.preview.localized')}</option>
                  <option value="cross_module">{t('dispatcher.preview.crossModule')}</option>
                </select>
              </label>
            )}
          </>
        )}
      </div>
      {options.isError || preview.isError ? (
        <p className="text-[11px] text-crit">{t('dispatcher.preview.error')}</p>
      ) : options.isPending || (selected && preview.isPending) ? (
        <p className="text-[11px] text-muted">{t('dispatcher.preview.loading')}</p>
      ) : options.data?.length === 0 ? (
        <p className="text-[11px] text-muted">{t('dispatcher.preview.no_route')}</p>
      ) : preview.data?.target && !assessment ? (
        <OptionStatus option={preview.data.target} />
      ) : null}
      {selected && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
          {assessment && (
            <span role="status" data-dispatch-check-reason={assessment}>
              {assessment === 'zero_credit_confirmation'
                ? t('dispatcher.setup.confirmZero')
                : t(`dispatcher.preview.${assessment}`)}
            </span>
          )}
          <button
            type="button"
            className={runButton}
            disabled={check.isPending || attest.isPending}
            onClick={() => check.mutate(selected.target)}
          >
            {t('dispatcher.setup.check')}
          </button>
          {attestation && (
            <button
              type="button"
              className={runButton}
              disabled={attest.isPending || check.isPending}
              onClick={() => attest.mutate({ choice: selected.target, name: attestation.name })}
            >
              {t(attestation.titleKey)}
            </button>
          )}
          {(check.error || attest.error) && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(check.error ?? attest.error).message}
            </p>
          )}
        </div>
      )}
      <ModelRecommendations
        projectId={projectId}
        taskClass={taskClass}
        selectedScope={scope}
        onSelect={(selection, routeScope) => {
          setScope(routeScope);
          onProviderChange(selection.provider);
          onTargetChange(selection);
        }}
      />
    </div>
  );
}

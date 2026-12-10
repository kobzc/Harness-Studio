import type { OperationalAttempt, TaskNature } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runButton } from './RunDetails';

const natures = ['localized_change', 'investigation', 'cross_module', 'review'] as const;
export function DeliveryRating({ run }: { run: OperationalAttempt }) {
  const { t } = useT();
  const client = useQueryClient();
  const id = useId();
  const [selected, setSelected] = useState<TaskNature | null>(null);
  const params = { projectId: run.projectId, taskId: run.taskId };
  const enabled = run.status === 'done' && !!run.effectiveModel;
  const key = ['feedback', run.projectId, run.taskId];
  const current = useQuery({
    queryKey: key,
    enabled,
    queryFn: () => coreCall('feedback.get', params),
  });
  const nature = selected ?? current.data?.nature ?? 'localized_change';
  const vote = useMutation({
    mutationFn: (value: -1 | 0 | 1) =>
      coreCall('feedback.vote', {
        ...params,
        runId: run.id,
        vote: value,
        nature,
        revision: current.data?.revision ?? 0,
      }),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ['recommendation'] });
    },
  });
  if (!enabled || !current.isSuccess) return null;
  return (
    <div className="space-y-1 rounded border border-line p-2">
      <p className="font-medium">
        {t('next.rate')} · {run.effectiveModel}
      </p>
      <label htmlFor={id}>{t('intel.nature')}</label>{' '}
      <select
        id={id}
        value={nature}
        className="rounded border border-line bg-ground p-1"
        onChange={(event) => setSelected(event.currentTarget.value as TaskNature)}
      >
        {natures.map((item) => (
          <option key={item} value={item}>
            {t(`intel.nature.${item}`)}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1">
        {([1, -1, 0] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={current.data?.runId === run.id && current.data?.vote === value}
            className={runButton}
            disabled={
              vote.isPending ||
              (value === 0 && (current.data?.runId !== run.id || current.data.vote === 0))
            }
            onClick={() => vote.mutate(value)}
          >
            {t(value === 1 ? 'next.like' : value === -1 ? 'next.dislike' : 'next.withdraw')}
          </button>
        ))}
      </div>
      {vote.error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(vote.error).message}
        </p>
      )}
    </div>
  );
}

export function CatalogSettings({ projectId }: { projectId: string | null }) {
  const { t } = useT();
  const client = useQueryClient();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const [open, setOpen] = useState(false);
  const [reset, setReset] = useState(false);
  const catalog = useQuery({
    queryKey: ['catalog-status'],
    enabled: ready && open,
    queryFn: () => coreCall('catalog.status', {}),
  });
  const scope = useQuery({
    queryKey: ['feedback-scope', projectId],
    enabled: ready && open && !!projectId,
    queryFn: () => coreCall('feedback.scope', { projectId: projectId ?? '' }),
  });
  const auto = useMutation({
    mutationFn: (automatic: boolean) => coreCall('catalog.preference', { automatic }),
    onSuccess: (result) => client.setQueryData(['catalog-status'], result),
  });
  const refresh = useMutation({
    mutationFn: () => coreCall('catalog.refresh', { projectId: projectId ?? '' }),
    onSuccess: (result) => {
      client.setQueryData(['catalog-status'], result);
      void client.invalidateQueries({ queryKey: ['provider-connections'] });
      void client.invalidateQueries({ queryKey: ['recommendation'] });
    },
  });
  const profile = useMutation({
    mutationFn: (scope: 'off' | 'project' | 'profile') =>
      coreCall('feedback.preference', { projectId: projectId ?? '', scope }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['feedback-scope', projectId] });
      void client.invalidateQueries({ queryKey: ['recommendation'] });
    },
  });
  const prices = useMutation({
    mutationFn: (version: string) => coreCall('catalog.usePrices', { version }),
    onSuccess: (result) => {
      client.setQueryData(['catalog-status'], result);
      void client.invalidateQueries({ queryKey: ['recommendation'] });
    },
  });
  const resetVotes = useMutation({
    mutationFn: () => coreCall('feedback.reset', { projectId: projectId ?? '' }),
    onSuccess: () => {
      setReset(false);
      void client.invalidateQueries({ queryKey: ['feedback', projectId] });
      void client.invalidateQueries({ queryKey: ['recommendation'] });
    },
  });
  const error =
    catalog.error ??
    scope.error ??
    auto.error ??
    refresh.error ??
    prices.error ??
    profile.error ??
    resetVotes.error;
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-lg border border-line p-3 text-xs"
    >
      <summary className="cursor-pointer font-medium">{t('next.catalog')}</summary>
      {open && (
        <div className="mt-2 space-y-2">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={catalog.data?.automatic ?? false}
              disabled={!catalog.data || auto.isPending}
              onChange={(event) => auto.mutate(event.currentTarget.checked)}
            />
            {t('next.catalogAuto')}
          </label>
          <button
            className={runButton}
            type="button"
            disabled={!ready || !projectId || refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {t('next.catalogRead')}
          </button>
          <ul className="space-y-1">
            {catalog.data?.snapshots.map((row) => (
              <li key={row.provider}>
                {row.provider} · {row.version} · {t('next.catalogModels', { count: row.models })} ·{' '}
                {new Date(row.observedAt).toLocaleString()}
              </li>
            ))}
          </ul>
          {catalog.data?.prices && (
            <div className="space-y-1">
              <label className="flex flex-wrap items-center gap-2">
                {t('prices.version')}
                <select
                  className="rounded border border-line bg-ground p-1"
                  disabled={prices.isPending}
                  value={catalog.data.prices.activeVersion}
                  onChange={(event) => prices.mutate(event.currentTarget.value)}
                >
                  {catalog.data.prices.versions.map((version) => (
                    <option key={version}>{version}</option>
                  ))}
                </select>
              </label>
              {catalog.data.prices.lastCheck && (
                <p className="text-muted">
                  {t(`prices.${catalog.data.prices.lastCheck.status}`)} ·{' '}
                  {new Date(catalog.data.prices.lastCheck.at).toLocaleString()}
                </p>
              )}
              {catalog.data.prices.publicCheck && (
                <ul className="text-muted">
                  {catalog.data.prices.publicCheck.sources.map(({ url, status }) => (
                    <li key={url} title={url}>
                      {new URL(url).hostname} ·{' '}
                      {t(status === 'verified' ? 'tasks.spec.done_verified' : 'quota.unavailable')}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {projectId && scope.data && (
            <>
              <label className="flex flex-wrap items-center gap-2">
                {t('next.personalization')}
                <select
                  value={scope.data}
                  className="rounded border border-line bg-ground p-1"
                  disabled={profile.isPending}
                  onChange={(e) =>
                    profile.mutate(e.currentTarget.value as 'profile' | 'project' | 'off')
                  }
                >
                  {(['profile', 'project', 'off'] as const).map((value) => (
                    <option key={value} value={value}>
                      {t(`next.scope.${value}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={reset}
                  onChange={(event) => setReset(event.currentTarget.checked)}
                />
                {t('next.resetConsent')}
              </label>
              <button
                type="button"
                className={runButton}
                disabled={!reset || resetVotes.isPending}
                onClick={() => resetVotes.mutate()}
              >
                {t('next.reset')}
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
        </div>
      )}
    </details>
  );
}

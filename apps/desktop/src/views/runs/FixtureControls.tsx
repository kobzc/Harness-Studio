import {
  type DispatchTarget,
  type FixtureRunSummary,
  type FixtureScenario,
  PROVIDER_IDS,
  type ProviderId,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { openRunInDock, runKey, useFixtureRuns } from './queries';
import { RunIdentity, runButton } from './RunDetails';

const inputClass =
  'min-w-0 max-w-full rounded border border-line bg-ground px-2 py-1.5 text-xs text-fg focus-visible:outline-2 focus-visible:outline-accent';

export function FixtureControls({
  projectId,
  taskId,
  target,
}: {
  projectId: string;
  taskId: string;
  target?: DispatchTarget | null;
}) {
  const { t } = useT();
  const id = useId();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const runs = useFixtureRuns(projectId, taskId);
  const [provider, setProvider] = useState<ProviderId | ''>('');
  const [scenario, setScenario] = useState<FixtureScenario>('success');
  const request = useRef<{ key: string; id: string } | null>(null);
  const [latest] = runs.data ?? [];
  const checkpoint = latest?.checkpoint?.continuedByRunId === null ? latest.checkpoint : null;
  const choices = PROVIDER_IDS.filter((value) => value !== checkpoint?.capsule.fromProvider);
  const targetEnabled = target && choices.includes(target.provider);
  const selected =
    provider && choices.includes(provider)
      ? provider
      : targetEnabled
        ? target.provider
        : checkpoint
          ? choices[0]
          : '';
  const running = latest?.status === 'running';

  const start = useMutation({
    mutationFn: () => {
      const params = {
        projectId,
        taskId,
        scenario,
        ...(selected ? { provider: selected } : {}),
        ...(selected && target?.provider === selected ? { target } : {}),
        ...(checkpoint ? { checkpointId: checkpoint.id } : {}),
      };
      const key = JSON.stringify(params);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      return coreCall('dispatch.runFixture', { ...params, requestId: request.current.id });
    },
    onSuccess: (run) => {
      request.current = null;
      client.setQueryData([...runKey(projectId), run.id], run);
      client.setQueryData<FixtureRunSummary[]>(
        [...runKey(projectId), 'list', taskId, 10],
        (previous) =>
          [run, ...(previous ?? []).filter((entry) => entry.id !== run.id)].slice(0, 10),
      );
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['tasks', projectId] });
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
      openRunInDock(run);
    },
    onError: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });

  return (
    <section aria-label={t('runs.fixture')} className="space-y-2 border-t border-line py-2">
      {latest && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span>
            <RunIdentity run={latest} />
          </span>
          <button type="button" className={runButton} onClick={() => openRunInDock(latest)}>
            {t('runs.openDock')}
          </button>
        </div>
      )}
      {checkpoint && (
        <p className="text-xs text-muted">
          {t('runs.checkpointReady', {
            harness: formatProviderName(checkpoint.capsule.fromProvider),
          })}
        </p>
      )}
      {checkpoint && (
        <code className="block break-all text-[11px] text-muted">{checkpoint.id}</code>
      )}
      {!running && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted" htmlFor={`${id}-provider`}>
            {t('runs.adapter')}
            <select
              id={`${id}-provider`}
              className={inputClass}
              value={selected}
              onChange={(e) => setProvider(e.target.value as ProviderId | '')}
            >
              {!checkpoint && <option value="">{t('runs.useRouting')}</option>}
              {choices.map((value) => (
                <option key={value} value={value}>
                  {formatProviderName(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted" htmlFor={`${id}-scenario`}>
            {t('runs.scenario')}
            <select
              id={`${id}-scenario`}
              className={inputClass}
              value={scenario}
              onChange={(e) => setScenario(e.target.value as FixtureScenario)}
            >
              {(['success', 'extended', 'failure'] as const).map((value) => (
                <option key={value} value={value}>
                  {t(`runs.scenario.${value}`)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={runButton}
            data-testid="run-fixture-start"
            disabled={!ready || runs.isPending || runs.isError || start.isPending}
            onClick={() => start.mutate()}
          >
            {start.isPending
              ? t('runs.loading')
              : checkpoint
                ? t('runs.continue')
                : t('runs.start')}
          </button>
        </div>
      )}
      {runs.isError && (
        <p role="alert" className="text-xs text-crit">
          {t('runs.loadError')}
        </p>
      )}
      {start.isError && (
        <p role="alert" className="text-xs text-crit">
          {coreErrorInfo(start.error).message}
        </p>
      )}
    </section>
  );
}

export function DispatcherFixtures({
  projectId,
  target,
}: {
  projectId: string;
  target: DispatchTarget | null;
}) {
  const { t } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const [open, setOpen] = useState(false);
  const [taskId, setTaskId] = useState('');
  const tasks = useQuery({
    queryKey: ['tasks', projectId],
    enabled: open && ready,
    queryFn: () => coreCall('tasks.list', { projectId }),
  });
  const selected = tasks.data?.find((task) => task.id === taskId);
  return (
    <details
      className="space-y-2 border-t border-line px-3 py-2 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium text-fg">{t('runs.fixture')}</summary>
      <p className="text-muted">{t('runs.offline')}</p>
      {tasks.isError && (
        <p role="alert" className="text-crit">
          {t('runs.loadError')}
        </p>
      )}
      {tasks.data?.length === 0 && <p className="text-muted">{t('runs.createTaskFirst')}</p>}
      {!!tasks.data?.length && (
        <label className="flex flex-wrap items-center gap-2 text-muted">
          {t('runs.task')}
          <select
            className={inputClass}
            value={taskId}
            onChange={(event) => setTaskId(event.target.value)}
          >
            <option value="">{t('runs.chooseTask')}</option>
            {tasks.data.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {open && selected && (
        <FixtureControls
          key={selected.id}
          projectId={projectId}
          taskId={selected.id}
          target={target}
        />
      )}
    </details>
  );
}

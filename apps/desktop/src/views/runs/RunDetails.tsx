import { type FixtureRunSummary, RunProgressSchema } from '@hs/protocol';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { type MessageKey, useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runKey } from './queries';

export const runButton =
  'rounded border border-line-strong bg-panel px-2.5 py-1.5 text-xs font-medium text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

export function RunIdentity({ run }: { run: FixtureRunSummary }) {
  const { t } = useT();
  return (
    <>
      <span className="font-medium text-fg">{formatProviderName(run.provider)}</span>
      {' · '}
      <span className="text-muted">{t(`runs.status.${run.status}`)}</span>
    </>
  );
}

export function RunDetails({ projectId, runId }: { projectId: string; runId: string }) {
  const { t, locale } = useT();
  const key = useId();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const run = useQuery({
    queryKey: [...runKey(projectId), runId],
    enabled: ready,
    queryFn: () => coreCall('runs.get', { projectId, runId }),
  });
  const events = useInfiniteQuery({
    queryKey: [...runKey(projectId), runId, 'events'],
    enabled: ready && run.isSuccess,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      coreCall('runs.events', {
        projectId,
        runId,
        after: pageParam ?? undefined,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const stop = useMutation({
    mutationFn: (action: 'pause' | 'cancel') => coreCall('runs.stop', { projectId, runId, action }),
    onSuccess: (update) => {
      client.setQueryData([...runKey(projectId), runId], update);
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['tasks', projectId] });
    },
  });

  if (run.isError)
    return (
      <p role="alert" className="p-3 text-xs text-crit">
        {t('runs.loadError')}
      </p>
    );
  if (!run.data) return <p className="p-3 text-xs text-muted">{t('runs.loading')}</p>;
  const current = run.data;
  return (
    <div
      className="min-h-0 space-y-3 overflow-y-auto break-words p-3 text-xs"
      data-testid="fixture-run-detail"
    >
      <div className="space-y-1">
        <p aria-live="polite">
          <RunIdentity run={current} /> · {t('runs.fixture')}
        </p>
        <p className="font-code text-muted">
          {current.effectiveModel ?? current.requestedModel} · {current.runtimeId}{' '}
          {current.cliVersion}
        </p>
        {current.requestedModel !== current.effectiveModel && (
          <p className="text-muted">{t('runs.requested', { model: current.requestedModel })}</p>
        )}
        <p className="text-muted">
          {t('runs.route', { version: current.policyVersion })} ·{' '}
          {t(`dispatcher.preview.${current.route.reason}` as MessageKey)}
        </p>
        {current.specRef && <p className="text-muted">Spec · {current.specRef}</p>}
      </div>
      <div className="space-y-1">
        <label htmlFor={key} className="text-muted">
          {t('runs.progress', {
            completed: current.progress.completed,
            total: current.progress.total,
          })}
        </label>
        <progress
          id={key}
          value={current.progress.completed}
          max={current.progress.total}
          className="block h-2 w-full accent-accent"
        />
      </div>
      {current.stopReason && <p className="text-warn">{t(`runs.stop.${current.stopReason}`)}</p>}
      {current.result && (
        <p className="text-fg" data-testid="fixture-result">
          {current.result}
        </p>
      )}
      {current.error && (
        <p role="alert" className="text-crit">
          {current.error}
        </p>
      )}
      {current.status === 'running' && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={runButton}
            disabled={!ready || stop.isPending}
            onClick={() => stop.mutate('pause')}
          >
            {t('runs.pause')}
          </button>
          <button
            type="button"
            className={runButton}
            disabled={!ready || stop.isPending}
            onClick={() => stop.mutate('cancel')}
          >
            {t('runs.cancel')}
          </button>
        </div>
      )}
      {stop.isError && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(stop.error).message}
        </p>
      )}
      {current.sourceCheckpointId && (
        <p className="text-muted">
          {t('runs.fromCheckpoint')} <code>{current.sourceCheckpointId}</code>
        </p>
      )}
      {current.checkpoint && (
        <details className="space-y-2 border-t border-line pt-2">
          <summary className="cursor-pointer font-medium">{t('runs.checkpoint')}</summary>
          <p className="text-muted">{current.checkpoint.capsule.objective}</p>
          <dl className="space-y-1 font-code text-muted">
            <div>
              <dt className="inline">ID </dt>
              <dd className="inline">{current.checkpoint.id}</dd>
            </div>
            <div>
              <dt className="inline">{t('runs.head')} </dt>
              <dd className="inline">{current.checkpoint.capsule.headSha}</dd>
            </div>
            <div>
              <dt className="inline">{t('runs.hash')} </dt>
              <dd className="inline">{current.checkpoint.capsule.treeStateHash}</dd>
            </div>
            <div>
              <dt className="inline">{t('runs.checkpointEvidence')} </dt>
              <dd className="inline">{current.checkpoint.capsule.eventId}</dd>
            </div>
          </dl>
          {current.checkpoint.continuedByRunId && (
            <p className="text-muted">
              {t('runs.continuedBy')} <code>{current.checkpoint.continuedByRunId}</code>
            </p>
          )}
        </details>
      )}
      <section className="space-y-2 border-t border-line pt-2">
        <h3 className="font-medium text-fg">{t('runs.events')}</h3>
        {events.isError && (
          <p role="alert" className="text-crit">
            {t('runs.loadError')}
          </p>
        )}
        <ol className="space-y-1">
          {events.data?.pages
            .flatMap((page) => page.events)
            .map((event) => {
              const parsed = RunProgressSchema.safeParse(event.payload);
              const payload =
                typeof event.payload === 'object' && event.payload !== null ? event.payload : {};
              const status =
                'status' in payload && typeof payload.status === 'string' ? payload.status : null;
              return (
                <li
                  key={event.eventId}
                  className="rounded border border-line bg-ground/50 px-2 py-1 text-muted"
                >
                  <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString(locale)}</time>{' '}
                  <span className="text-fg">{t(`runs.event.${event.type}` as MessageKey)}</span>{' '}
                  {status && <span>{status}</span>}
                  {parsed.success && (
                    <p>{parsed.data.detail ?? t(`runs.stage.${parsed.data.stage}`)}</p>
                  )}
                </li>
              );
            })}
        </ol>
        {events.hasNextPage && (
          <button
            type="button"
            className={runButton}
            disabled={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
          >
            {t('runs.moreEvents')}
          </button>
        )}
      </section>
    </div>
  );
}

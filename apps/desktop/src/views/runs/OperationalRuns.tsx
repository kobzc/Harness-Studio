import type { DispatchTarget, OperationalAttempt } from '@hs/protocol';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ContextResources } from './ContextResources';
import { QuotaContinuation } from './Intelligence';
import { openRunInDock, runKey } from './queries';
import { runButton } from './RunDetails';

function useOperations(projectId: string, taskId?: string, enabled = true) {
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery({
    queryKey: [...runKey(projectId), 'operational', taskId],
    enabled: ready && projectId !== '' && enabled,
    queryFn: () => coreCall('operations.list', { projectId, taskId }),
  });
}

export function OperationalLaunch({
  projectId,
  target,
  prompt,
}: {
  projectId: string;
  target: DispatchTarget | null;
  prompt: string;
}) {
  const { t } = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [taskId, setTaskId] = useState('');
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const tasks = useQuery({
    queryKey: ['tasks', projectId],
    enabled: ready && open,
    queryFn: () => coreCall('tasks.list', { projectId }),
  });
  const latest = useOperations(projectId, taskId, open && taskId !== '');
  const checkpointId = Array.isArray(latest.data)
    ? (latest.data.find((run) => run.checkpointId && !run.continuedByRunId)?.checkpointId ??
      undefined)
    : undefined;
  const prepare = useMutation({
    mutationFn: async () => {
      if (!target?.effort) throw new Error(t('ops.selectTarget'));
      return coreCall('dispatch.operation.prepare', {
        projectId,
        taskId,
        prompt,
        checkpointId,
        target: { ...target, serviceTier: 'standard' },
      });
    },
  });
  const confirm = useMutation({
    mutationFn: (proposalId: string) =>
      coreCall('dispatch.operation.confirm', { projectId, proposalId }),
    onSuccess: (run) => {
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
      void client.invalidateQueries({ queryKey: ['tasks', projectId] });
      openRunInDock(run);
    },
  });
  const proposal = prepare.data;
  const sameDraft =
    proposal &&
    proposal.taskId === taskId &&
    proposal.target.provider === target?.provider &&
    proposal.target.model === target?.model &&
    proposal.target.effort === target?.effort &&
    proposal.prompt === prompt.trim() &&
    (proposal.checkpointId ?? undefined) === checkpointId;
  const error = prepare.error ?? confirm.error;

  return (
    <details
      className="space-y-2 border-t border-line px-3 py-2 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium text-fg">{t('ops.launch')}</summary>
      <p className="text-muted">{t('ops.launchHelp')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-muted">
          {t('runs.task')}
        </label>
        <select
          id={id}
          value={taskId}
          onChange={(e) => setTaskId(e.target.value)}
          className="max-w-full rounded border border-line bg-ground px-2 py-1.5"
        >
          <option value="">{t('runs.chooseTask')}</option>
          {Array.isArray(tasks.data) &&
            tasks.data.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
        </select>
        <button
          type="button"
          className={runButton}
          disabled={
            !ready ||
            !taskId ||
            !target?.effort ||
            !prompt.trim() ||
            prepare.isPending ||
            confirm.isPending
          }
          onClick={() => {
            confirm.reset();
            prepare.mutate();
          }}
        >
          {t('ops.prepare')}
        </button>
      </div>
      {checkpointId && (
        <p className="break-words text-muted">
          {t('runs.fromCheckpoint')} <code>{checkpointId}</code>
        </p>
      )}
      {sameDraft && (
        <div className="space-y-1.5" aria-live="polite">
          <p className="text-muted">{t(`ops.admission.${proposal.authorization}`)}</p>
          {proposal.authorization === 'requires_confirmation' && !confirm.isSuccess && (
            <button
              type="button"
              className={runButton}
              disabled={confirm.isPending}
              onClick={() => confirm.mutate(proposal.id)}
            >
              {t('ops.confirm')}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </p>
      )}
    </details>
  );
}

export function OperationalDetails({ projectId, runId }: { projectId: string; runId: string }) {
  const { t, locale } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const run = useQuery({
    queryKey: [...runKey(projectId), 'operational', runId],
    enabled: ready,
    queryFn: () => coreCall('operations.get', { projectId, runId }),
  });
  const events = useInfiniteQuery({
    queryKey: [...runKey(projectId), 'operational', runId, 'events'],
    enabled: ready && run.isSuccess,
    queryFn: ({ pageParam }) =>
      coreCall('runs.events', { projectId, runId, after: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const stop = useMutation({
    mutationFn: () => coreCall('operations.stop', { projectId, runId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  const verify = useMutation({
    mutationFn: (taskId: string) =>
      coreCall('verify.run', { projectId, taskId, operationalRunId: runId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  if (run.isError)
    return (
      <p className="p-3 text-xs text-crit" role="alert">
        {t('ops.readError')}
      </p>
    );
  if (!run.data) return <p className="p-3 text-xs text-muted">{t('runs.loading')}</p>;
  const row = run.data;
  return (
    <div className="min-h-0 space-y-2 overflow-y-auto break-words p-3 text-xs">
      <p>
        {formatProviderName(row.provider)} · {row.model} · {t(`ops.status.${row.status}`)}
      </p>
      <p className="font-code text-muted">
        {row.runtime} · {row.worktree}
      </p>
      {row.result && <p className="whitespace-pre-wrap">{row.result}</p>}
      {row.error && (
        <p className="text-crit" role="alert">
          {row.error}
        </p>
      )}
      {row.checkpointId && (
        <p className="text-muted">
          {t('runs.checkpoint')} · {row.checkpointId}
        </p>
      )}
      {row.queue && (
        <p className="text-muted">
          {t(`ops.queue.${row.queue.state}`)} ·{' '}
          {new Date(row.queue.nextCheckAt).toLocaleString(locale)}
        </p>
      )}
      <QuotaContinuation run={row} />
      <ContextResources projectId={projectId} taskId={row.taskId} sessionId={row.sessionId} />
      {(row.status === 'running' || row.status === 'starting') && (
        <button
          type="button"
          className={runButton}
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          {t('ops.stop')}
        </button>
      )}
      {row.status === 'done' && (
        <button
          type="button"
          className={runButton}
          disabled={verify.isPending}
          onClick={() => verify.mutate(row.taskId)}
        >
          {t('tasks.verifyRun')}
        </button>
      )}
      {verify.data && <p role="status">{verify.data.status}</p>}
      {(stop.error || verify.error) && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(stop.error ?? verify.error).message}
        </p>
      )}
      <h3 className="font-medium">{t('runs.events')}</h3>
      <ul className="space-y-1 text-muted">
        {events.data?.pages
          .flatMap((page) => page.events)
          .map((event) => (
            <li key={event.eventId}>
              {new Date(event.ts).toLocaleTimeString(locale)} · {event.type}
            </li>
          ))}
      </ul>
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
    </div>
  );
}

export function OperationalHistory({ projectId, taskId }: { projectId: string; taskId?: string }) {
  const { t } = useT();
  const entries = useOperations(projectId, taskId);
  if (!Array.isArray(entries.data) || !entries.data.length) return null;
  const open = (run: OperationalAttempt) => openRunInDock(run);
  return (
    <section className="space-y-2 rounded-lg border border-line bg-panel/50 p-3 text-xs">
      <h3 className="font-semibold">{t('ops.history')}</h3>
      <ul className="space-y-2">
        {entries.data.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-2">
            <span>
              {formatProviderName(row.provider)} · {row.model} · {t(`ops.status.${row.status}`)}
            </span>
            <button type="button" className={runButton} onClick={() => open(row)}>
              {t('runs.openDock')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { runButton } from '../runs/RunDetails';

export function ManualTurns({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const { t } = useT();
  const client = useQueryClient();
  const [taskId, setTaskId] = useState('');
  const [summary, setSummary] = useState('');
  const key = ['sessions', 'manualTurns', projectId, sessionId];
  const tasks = useQuery({
    queryKey: ['tasks', projectId],
    queryFn: () => coreCall('tasks.list', { projectId }),
  });
  const list = useQuery({
    queryKey: key,
    queryFn: () => coreCall('sessions.manualTurns', { projectId, sessionId }),
  });
  const update = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({ queryKey: ['tasks', projectId] }),
      client.invalidateQueries({ queryKey: ['verify'] }),
    ]);
  };
  const record = useMutation({
    mutationFn: () => coreCall('sessions.recordTurn', { projectId, sessionId, taskId, summary }),
    onSuccess: async () => {
      setSummary('');
      await update();
    },
  });
  const verify = useMutation({
    mutationFn: ({ id, taskId }: { id: string; taskId: string }) =>
      coreCall('verify.run', { projectId, taskId, manualTurnId: id }),
    onSuccess: update,
  });
  const error = record.error ?? verify.error ?? list.error ?? tasks.error;
  return (
    <section
      className="space-y-2 border-t border-line p-3 text-xs"
      aria-label={t('sessions.manualTurns')}
    >
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!record.isPending && taskId && summary.trim()) record.mutate();
        }}
      >
        <label className="flex flex-wrap items-center gap-2">
          {t('sessions.turnTask')}
          <select
            className="max-w-full rounded border border-line bg-ground p-1"
            value={taskId}
            onChange={(event) => setTaskId(event.currentTarget.value)}
            required
          >
            <option value="">—</option>
            {tasks.data?.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          {t('sessions.turnSummary')}
          <textarea
            className="mt-1 block w-full rounded border border-line bg-ground p-2"
            rows={2}
            value={summary}
            maxLength={1200}
            required
            onChange={(event) => setSummary(event.currentTarget.value)}
          />
        </label>
        <button
          type="submit"
          className={runButton}
          disabled={!taskId || !summary.trim() || record.isPending}
        >
          {t('sessions.recordTurn')}
        </button>
      </form>
      <ul className="space-y-2">
        {list.data?.map((turn) => (
          <li key={turn.id} className="space-y-1 rounded border border-line p-2">
            <p className="whitespace-pre-wrap break-words">{turn.summary}</p>
            <p className="text-muted">
              {tasks.data?.find((task) => task.id === turn.taskId)?.title ?? turn.taskId} ·{' '}
              {turn.headSha.slice(0, 8)}
            </p>
            {turn.verificationStatus && (
              <p className="text-muted">Verify · {turn.verificationStatus}</p>
            )}
            <button
              type="button"
              className={runButton}
              disabled={verify.isPending}
              onClick={() => verify.mutate({ id: turn.id, taskId: turn.taskId })}
            >
              {t('sessions.verifyTurn')}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </p>
      )}
    </section>
  );
}

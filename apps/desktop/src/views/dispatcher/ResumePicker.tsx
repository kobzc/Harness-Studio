import type { OperationalAttempt, ProviderId } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runKey } from '../runs/queries';

export function ResumePicker({
  projectId,
  provider,
  selected,
  onSelect,
}: {
  projectId: string;
  provider: ProviderId;
  selected: OperationalAttempt | null;
  onSelect: (run: OperationalAttempt | null) => void;
}) {
  const { t } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const enabled = Boolean(projectId && ready);
  const runs = useQuery({
    queryKey: [...runKey(projectId), 'operational', undefined],
    queryFn: () => coreCall('operations.list', { projectId }),
    enabled,
  });
  const sessions = useQuery({
    queryKey: ['sessions', 'list', projectId],
    queryFn: () => coreCall('sessions.list', { projectId }),
    enabled,
  });
  const options = (Array.isArray(runs.data) ? runs.data : []).filter(
    (run) =>
      run.provider === provider &&
      ((run.status === 'done' && !runs.data?.some((child) => child.previousRunId === run.id)) ||
        (run.checkpointId && run.status !== 'reconciliation_required')) &&
      !run.continuedByRunId &&
      run.queue?.state !== 'expired_needs_review',
  );
  return (
    <select
      aria-label={t('dispatcher.resume.label')}
      className="max-w-full rounded border border-line bg-ground px-2 py-1 text-xs"
      disabled={!options.length}
      value={selected?.provider === provider ? selected.id : ''}
      onChange={(e) => onSelect(options.find((run) => run.id === e.currentTarget.value) ?? null)}
    >
      <option value="">{t('dispatcher.resume.label')}</option>
      {options.map((run) => {
        const current = Array.isArray(sessions.data)
          ? sessions.data.find((entry) => entry.id === run.sessionId)
          : undefined;
        return (
          <option key={run.id} value={run.id}>
            {run.model} · {run.capsule?.objective ?? run.taskId} ·{' '}
            {t(`sessions.heat.${current?.warmth.state ?? 'unknown'}`)}
          </option>
        );
      })}
    </select>
  );
}

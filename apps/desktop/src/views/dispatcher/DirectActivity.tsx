import { useQuery } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { ApprovalCards } from '../runs/OperationalRuns';

export function useDirectHistory(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['direct', 'history', projectId],
    queryFn: () => coreCall('direct.history', { projectId }),
    enabled,
    refetchInterval: ({ state }) =>
      state.data?.turns?.some(({ status }) => status === 'running') ? 350 : false,
  });
}

export function DirectActivity({ projectId, id }: { projectId: string | null; id: string }) {
  const { t } = useT();
  const history = useDirectHistory(projectId);
  const chat = history.data?.conversations?.find((entry) => entry.id === id);
  const turns = history.data?.turns?.filter(({ conversationId }) => conversationId === id);
  if (!chat) return <p className="p-3 text-xs text-muted">{t('direct.history')}</p>;
  return (
    <section className="space-y-3 overflow-y-auto p-3 text-xs" aria-label={t('direct.history')}>
      <p className="font-medium text-fg">{chat.title}</p>
      <p className="text-muted">
        {chat.target.model} / {chat.target.effort}
      </p>
      {turns
        ?.slice()
        .reverse()
        .map((turn) => (
          <article key={turn.id} className="space-y-1 border-t border-line pt-2">
            <p className="font-medium">{turn.prompt}</p>
            <p role="status" className="text-muted">
              {turn.error ? t(`direct.reason.${turn.error}`) : t(`ops.status.${turn.status}`)}
            </p>
            {turn.response && <p className="whitespace-pre-wrap break-words">{turn.response}</p>}
            {turn.tools?.map(({ id, name, state }) => (
              <p className="break-all font-code text-muted" key={id}>
                {state === 'file' ? t('direct.changedFile') : state === 'started' ? '▶' : '✓'}{' '}
                {name}
              </p>
            ))}
            {projectId && turn.status === 'running' && (
              <ApprovalCards projectId={projectId} runId={turn.id} active />
            )}
          </article>
        ))}
    </section>
  );
}

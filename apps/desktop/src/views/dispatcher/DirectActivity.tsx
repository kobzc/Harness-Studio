import type { ProviderId } from '@hs/protocol';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { ApprovalCards } from '../runs/OperationalRuns';

type Selection = { projectId: string | null; id: string; provider: ProviderId };
export const useDirectSelection = create<{ current: Selection | null }>(() => ({ current: null }));

export function resumeDirectChat(selection: Selection) {
  useDirectSelection.setState({ current: selection });
  const layout = useLayoutStore.getState();
  layout.setDispatcherMode('direct');
  layout.focusDispatcher();
}

export function useDirectHistory(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['direct', 'history', projectId, 'index'],
    queryFn: () => coreCall('direct.history', { projectId, indexOnly: true }),
    enabled,
  });
}

export function activityLabel(name: string, t: ReturnType<typeof useT>['t']) {
  const [operation, state] = name.split(' · ');
  if (operation !== 'project_patch' && operation !== 'project_command') return name;
  const label = operation === 'project_patch' ? t('direct.projectPatch') : t('direct.command');
  const decision =
    state === 'pending'
      ? t('bridge.state.pending')
      : state === 'approved'
        ? t('direct.approved')
        : t('bridge.state.declined');
  return `${label} · ${decision}`;
}

export function useDirectThread(projectId: string | null, conversationId: string) {
  return useInfiniteQuery({
    queryKey: ['direct', 'history', projectId, 'thread', conversationId],
    enabled: !!conversationId,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      coreCall('direct.history', { projectId, conversationId, before: pageParam }),
    getNextPageParam: (page) => (page.hasOlder ? page.turns[0]?.id : undefined),
    refetchInterval: ({ state }) =>
      state.data?.pages[0]?.turns.some((turn) => turn.status === 'running') ? 350 : false,
  });
}

export function DirectActivity({ projectId, id }: { projectId: string | null; id: string }) {
  const { t } = useT();
  const history = useDirectThread(projectId, id);
  const chat = history.data?.pages[0]?.conversations?.find((entry) => entry.id === id);
  const turns = history.data?.pages[0]?.turns?.filter(
    ({ conversationId }) => conversationId === id,
  );
  if (!chat) return <p className="p-3 text-xs text-muted">{t('direct.history')}</p>;
  return (
    <section className="space-y-3 overflow-y-auto p-3 text-xs" aria-label={t('direct.history')}>
      <p className="font-medium text-fg">{chat.title}</p>
      <button
        type="button"
        className="text-accent hover:underline"
        onClick={() => resumeDirectChat({ projectId, id, provider: chat.target.provider })}
      >
        {t('direct.resume')}
      </button>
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
                {activityLabel(name, t)}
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

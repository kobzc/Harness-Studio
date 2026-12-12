import { skipToken, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { resumeDirectChat, useDirectHistory } from '../dispatcher/DirectActivity';
import { ContextResources } from '../runs/ContextResources';
import { OperationalDetails } from '../runs/OperationalRuns';
import { openRunInDock } from '../runs/queries';
import { RunDetails, runButton } from '../runs/RunDetails';
import { ManualTurns } from './ManualTurns';
import { SessionsList } from './SessionsList';

export function SessionsView() {
  const { t } = useT();
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const projectId = useUiStore((s) => s.activeProjectId);
  const [selection, setSelection] = useState<{ projectId: string; runId: string } | null>(null);
  const [manual, setManual] = useState<{ projectId: string; sessionId: string } | null>(null);
  const sessions = useQuery({
    queryKey: ['sessions', 'list', projectId],
    enabled: coreReady && projectId !== null,
    refetchInterval: coreReady && projectId !== null ? 3000 : false,
    queryFn: projectId === null ? skipToken : () => coreCall('sessions.list', { projectId }),
  });
  const direct = useDirectHistory(projectId, coreReady);
  const chats = direct.data?.conversations ?? [];
  const chatHistory = chats.length > 0 && (
    <section aria-label={t('direct.history')} className="space-y-1 p-2">
      <p className="text-xs font-medium text-muted">{t('direct.history')}</p>
      {chats.map(({ id, target, title }) => (
        <button
          type="button"
          className={`${runButton} block w-full truncate rounded-lg py-2 text-left`}
          key={id}
          onClick={() => {
            openRunInDock({ projectId, id: `direct_${id}`, provider: target.provider });
            resumeDirectChat({ projectId, id, provider: target.provider });
          }}
        >
          <span className="mb-1 block text-[11px] text-accent">
            {formatProviderName(target.provider)} · {target.model}
          </span>
          <span>{title}</span>
        </button>
      ))}
    </section>
  );

  if (sessions.isError) {
    return (
      <p role="alert" className="p-4 text-xs text-crit">
        {t('sessions.error')}
      </p>
    );
  }
  if (sessions.data !== undefined && sessions.data.length > 0) {
    const selected =
      selection?.projectId === projectId
        ? sessions.data.find((session) => session.runId === selection.runId)
        : undefined;
    return (
      <div className="space-y-2 overflow-auto">
        {chatHistory}
        <SessionsList
          sessions={sessions.data}
          onOpen={(runId) => {
            if (projectId) {
              setManual(null);
              setSelection({ projectId, runId });
            }
          }}
          onManual={(sessionId) => {
            if (projectId) {
              setSelection(null);
              setManual({ projectId, sessionId });
            }
          }}
        />
        {manual && projectId === manual.projectId && (
          <ManualTurns key={manual.sessionId} projectId={projectId} sessionId={manual.sessionId} />
        )}
        {projectId && selected?.runId && (
          <div className="border-t border-line">
            <div className="p-3 pb-0">
              <button
                type="button"
                className={runButton}
                onClick={() => {
                  if (selected.runId)
                    openRunInDock({ projectId, id: selected.runId, provider: selected.provider });
                }}
              >
                {t('runs.openDock')}
              </button>
            </div>
            {selected.runId.startsWith('op_') ? (
              <OperationalDetails
                key={selected.runId}
                projectId={projectId}
                runId={selected.runId}
              />
            ) : (
              <>
                <RunDetails key={selected.runId} projectId={projectId} runId={selected.runId} />
                <ContextResources key={selected.id} projectId={projectId} sessionId={selected.id} />
              </>
            )}
          </div>
        )}
      </div>
    );
  }
  return chatHistory || <p className="p-4 text-xs text-muted">{t('workspace.sessions.empty')}</p>;
}

export default SessionsView;

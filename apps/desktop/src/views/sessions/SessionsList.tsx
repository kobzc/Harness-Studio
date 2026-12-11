import type { SessionSummary } from '@hs/protocol';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { groupSessionsByWarmth } from './groupByWarmth';
import { WarmthChip } from './WarmthChip';

/** Sessions grouped by cache temperature. Renders nothing for an empty list (no empty headers). */
export function SessionsList({
  sessions,
  onOpen,
  onManual,
}: {
  sessions: readonly SessionSummary[];
  onOpen?: (runId: string) => void;
  onManual?: (sessionId: string) => void;
}) {
  const { t } = useT();
  return (
    <section aria-label={t('sessions.list.label')} className="space-y-3 p-2">
      {groupSessionsByWarmth(sessions).map((group) => {
        const title = t(`sessions.group.${group.state}`);
        return (
          <div key={group.state} className="space-y-1">
            <h4 className="px-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
              {title}
            </h4>
            <ul aria-label={title} className="space-y-0.5">
              {group.sessions.map((session) => (
                <li
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md px-2 py-1.5 text-xs hover:bg-hover"
                >
                  <span className="min-w-0 flex-1 basis-36">
                    <span className="block truncate font-medium text-fg">
                      {formatProviderName(session.provider)}
                    </span>
                    <span className="block truncate font-code text-[11px] text-muted">
                      {session.effectiveModel ??
                        (session.role === 'interactive'
                          ? t('terminal.interactive')
                          : session.requestedModel)}
                    </span>
                    <span className="block truncate text-[11px] text-subtle">
                      {session.role === 'interactive'
                        ? t(
                            session.state === 'running'
                              ? 'ops.status.running'
                              : session.state === 'done'
                                ? 'ops.status.done'
                                : session.state === 'failed'
                                  ? 'ops.status.failed'
                                  : session.state === 'interrupted'
                                    ? 'ops.status.interrupted'
                                    : 'ops.status.starting',
                          )
                        : session.role}
                    </span>
                  </span>
                  <div className="flex max-w-full flex-wrap items-center gap-1">
                    <WarmthChip warmth={session.warmth} />
                    {session.warmth.contextUsedFraction != null && (
                      <span className="px-1 text-muted">
                        {t('sessions.contextUsed', {
                          percent: Math.round(session.warmth.contextUsedFraction * 100),
                        })}
                      </span>
                    )}
                    {session.runId && onOpen && (
                      <button
                        type="button"
                        className="rounded px-2 py-1 text-accent hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
                        onClick={() => {
                          if (session.runId) onOpen(session.runId);
                        }}
                      >
                        {t('runs.history')}
                      </button>
                    )}
                    {session.role === 'interactive' && onManual && (
                      <button
                        type="button"
                        className="rounded px-2 py-1 text-accent hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
                        onClick={() => onManual(session.id)}
                      >
                        {t('sessions.manualTurns')}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

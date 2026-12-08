import type { SessionSummary } from '@hs/protocol';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { groupSessionsByWarmth } from './groupByWarmth';
import { WarmthChip } from './WarmthChip';

/** Sessions grouped by cache temperature. Renders nothing for an empty list (no empty headers). */
export function SessionsList({ sessions }: { sessions: readonly SessionSummary[] }) {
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
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-hover"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-fg">
                      {formatProviderName(session.provider)} ·{' '}
                      {session.effectiveModel ?? session.requestedModel}
                    </span>
                    <span className="block truncate text-[11px] text-subtle">{session.role}</span>
                  </span>
                  <WarmthChip warmth={session.warmth} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { SessionsList } from './SessionsList';

/**
 * Sessions activity. `sessions.list` answers an empty list until real sessions arrive (v0.2), so
 * the honest labelled empty state is shown and no group header is rendered.
 */
export function SessionsView() {
  const { t } = useT();
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const sessions = useQuery({
    queryKey: ['sessions', 'list'],
    enabled: coreReady,
    queryFn: () => coreCall('sessions.list', {}),
  });

  if (sessions.isError) {
    return (
      <p role="alert" className="p-4 text-xs text-crit">
        {t('sessions.error')}
      </p>
    );
  }
  if (sessions.data !== undefined && sessions.data.length > 0) {
    return <SessionsList sessions={sessions.data} />;
  }
  return (
    <div className="space-y-2 p-4">
      <p className="inline-flex rounded border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
        {t('workspace.unavailable', { version: '0.2' })}
      </p>
      <p className="text-xs text-muted">{t('workspace.sessions.empty')}</p>
    </div>
  );
}

export default SessionsView;

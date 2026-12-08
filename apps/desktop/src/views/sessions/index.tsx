import { useT } from '../../i18n';

/** Sessions activity: no session source in this phase, so an honest labelled empty state. */
export function SessionsView() {
  const { t } = useT();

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

import { useT } from '../../i18n';

export function SessionsView() {
  const { t } = useT();

  return (
    <div className="space-y-2 p-6">
      <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.sessions')}</h1>
      <p className="text-sm text-muted">{t('view.sessions.description')}</p>
    </div>
  );
}

export default SessionsView;

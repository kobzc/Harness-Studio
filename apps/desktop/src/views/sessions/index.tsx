import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';

export function SessionsView() {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  return (
    <div className="space-y-2 p-6">
      <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.sessions')}</h1>
      <p className="text-sm text-muted">{t('view.sessions.description')}</p>
    </div>
  );
}

export default SessionsView;

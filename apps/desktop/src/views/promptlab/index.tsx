import { useT } from '../../i18n';

export function PromptLabView() {
  const { t } = useT();

  return (
    <div className="space-y-2 p-6">
      <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.promptlab')}</h1>
      <p className="text-sm text-muted">{t('view.promptlab.description')}</p>
    </div>
  );
}

export default PromptLabView;

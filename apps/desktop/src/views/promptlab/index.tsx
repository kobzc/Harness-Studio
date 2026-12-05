import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';

export function PromptLabView() {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  return (
    <div className="space-y-2 p-6">
      <h1 className="text-xl font-semibold tracking-tight text-slate-100">{t('nav.promptlab')}</h1>
      <p className="text-sm text-slate-400">{t('view.promptlab.description')}</p>
    </div>
  );
}

export default PromptLabView;

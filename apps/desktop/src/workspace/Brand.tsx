import { useT } from '../i18n';
import { useLayoutStore } from '../store/layout';

/** HS mark; hover/focus reveals the name with H and S in the theme gradient (360 ms). */
export function Brand() {
  const { t } = useT();
  const focusDispatcher = useLayoutStore((s) => s.focusDispatcher);
  const words = t('app.name').split(' ');

  return (
    <button
      type="button"
      className="hs-brand"
      onClick={focusDispatcher}
      aria-label={t('workspace.brand.label')}
    >
      <span className="hs-brand-mark" aria-hidden="true">
        HS
      </span>
      <span className="hs-brand-name" aria-hidden="true">
        {words.map((word, index) => (
          <span key={word}>
            {index > 0 ? ' ' : ''}
            <b>{word.charAt(0)}</b>
            {word.slice(1)}
          </span>
        ))}
      </span>
    </button>
  );
}

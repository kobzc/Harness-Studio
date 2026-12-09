import { TriangleAlert, X } from 'lucide-react';
import { type MessageKey, useT } from '../i18n';
import type { ProjectActionError } from '../store/ui';

const CODE_KEYS: Record<string, MessageKey> = {
  E_PATH_NOT_FOUND: 'errors.E_PATH_NOT_FOUND',
  E_NOT_A_DIRECTORY: 'errors.E_NOT_A_DIRECTORY',
  E_PERMISSION_DENIED: 'errors.E_PERMISSION_DENIED',
  E_ALREADY_REGISTERED: 'errors.E_ALREADY_REGISTERED',
  E_PROJECT_ROOT_CHANGED: 'errors.E_PROJECT_ROOT_CHANGED',
  PROJECT_NOT_FOUND: 'errors.PROJECT_NOT_FOUND',
};

/**
 * Inline warning for a failed project action: the core's code becomes catalog text (with the
 * path), and the OS/core message stays visible, untranslated, as a secondary detail.
 */
export function ProjectErrorAlert({
  error,
  onDismiss,
}: {
  error: ProjectActionError;
  onDismiss: () => void;
}) {
  const { t } = useT();
  const key = (error.code && CODE_KEYS[error.code]) || 'errors.unknown';
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-crit bg-surface p-2.5 text-left text-xs text-fg"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-crit" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-head font-semibold">{t('project.error.title')}</p>
        <p>{t(key, { path: error.path ?? '' })}</p>
        {error.detail && (
          <p className="text-[11px] text-muted">
            {t('project.error.detail')}: <span className="font-code break-all">{error.detail}</span>
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('project.error.dismiss')}
        title={t('project.error.dismiss')}
        className="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

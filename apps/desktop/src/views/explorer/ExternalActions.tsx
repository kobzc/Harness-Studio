import { ExternalLink, FolderSearch, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { revealInFolder } from '../../lib/native';
import { joinProjectPath, openInVsCode } from './openInVsCode';

type FailedAction = 'vscode' | 'reveal';

/** Absolute OS path of a project file (backslashes when the root uses them). */
export function nativeProjectPath(rootPath: string, relPath: string): string {
  const joined = joinProjectPath(rootPath, relPath);
  return rootPath.includes('\\') ? joined.replaceAll('/', '\\') : joined;
}

const BUTTON =
  'inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-fg transition hover:border-line-strong hover:bg-hover';

/** "Abrir no VS Code" + "Revelar na pasta"; a failure shows a translated inline notice. */
export function ExternalActions({ rootPath, path }: { rootPath: string; path: string }) {
  const { t } = useT();
  const [failed, setFailed] = useState<FailedAction | null>(null);

  const run = (action: FailedAction) => {
    setFailed(null);
    const absPath = nativeProjectPath(rootPath, path);
    const pending = action === 'vscode' ? openInVsCode(absPath) : revealInFolder(absPath);
    pending.catch(() => setFailed(action));
  };

  return (
    <div className="flex items-center gap-1.5">
      {failed && (
        <span
          role="alert"
          className="inline-flex items-center gap-1 rounded-md border border-warn/40 bg-warn-soft px-2 py-1 text-xs text-fg"
        >
          {t(failed === 'vscode' ? 'explorer.vscodeFailed' : 'explorer.revealFailed')}
          <button
            type="button"
            onClick={() => setFailed(null)}
            aria-label={t('explorer.dismissNotice')}
            className="grid size-4 place-items-center rounded text-muted hover:text-fg"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      )}
      <button type="button" onClick={() => run('vscode')} className={BUTTON}>
        <ExternalLink className="size-3.5" aria-hidden="true" />
        {t('explorer.openInVsCode')}
      </button>
      <button type="button" onClick={() => run('reveal')} className={BUTTON}>
        <FolderSearch className="size-3.5" aria-hidden="true" />
        {t('explorer.revealInFolder')}
      </button>
    </div>
  );
}

import { AlertTriangle } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useT } from '../../i18n';
import { useActiveProject } from '../../lib/projects';
import {
  bufferKey,
  dismissConflict,
  openBuffer,
  overwriteWithMine,
  reloadFromDisk,
  setBufferContent,
  useEditorBuffers,
} from '../../store/editorBuffers';
import type { TabRef } from '../../store/layout';
import { FileViewer } from './FileViewer';
import { fsErrorText } from './fsErrorText';

const BANNER_BUTTON =
  'rounded-md border border-line-strong bg-surface px-2 py-0.5 text-xs font-medium text-fg hover:bg-hover';

/** A `file` tab: the editor over the project file's buffer (ADR-0017). */
export function FileTab({ tab }: { tab: TabRef }) {
  const { t } = useT();
  const project = useActiveProject();
  const rootPath = project?.rootPath ?? null;
  const path = tab.path ?? '';
  const key = rootPath ? bufferKey(rootPath, path) : '';
  const buffer = useEditorBuffers((s) => (key ? s.buffers[key] : undefined));

  useEffect(() => {
    if (rootPath && path) {
      void openBuffer(rootPath, path);
    }
  }, [rootPath, path]);

  const onChange = useCallback((content: string) => setBufferContent(key, content), [key]);

  if (!rootPath) {
    return (
      <div className="grid h-full place-items-center p-6 text-xs text-muted">
        {t('explorer.loadingFile')}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {buffer?.changedOnDisk && !buffer.conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-warn/40 bg-warn-soft px-3 py-1.5 text-xs text-fg"
        >
          <AlertTriangle className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
          <span className="flex-1">{t('editor.changedOnDisk')}</span>
          <button type="button" onClick={() => void reloadFromDisk(key)} className={BANNER_BUTTON}>
            {t('editor.conflict.reload')}
          </button>
          <button
            type="button"
            onClick={() => void overwriteWithMine(key)}
            className={BANNER_BUTTON}
          >
            {t('editor.conflict.overwrite')}
          </button>
        </div>
      )}
      {buffer?.saveError && (
        <div
          role="alert"
          className="border-b border-crit/40 bg-crit-soft px-3 py-1.5 text-xs text-fg"
        >
          {t('editor.saveFailed', { reason: fsErrorText(t, buffer.saveError) })}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <FileViewer path={path} rootPath={rootPath} buffer={buffer} onChange={onChange} />
      </div>
      {buffer?.conflict && (
        <ConfirmDialog
          title={t('editor.conflict.title')}
          body={t('editor.conflict.body', { path })}
          onCancel={() => dismissConflict(key)}
          actions={[
            {
              label: t('editor.conflict.reload'),
              onSelect: () => void reloadFromDisk(key),
            },
            {
              label: t('editor.conflict.overwrite'),
              tone: 'danger',
              disabled: buffer.saving,
              onSelect: () => void overwriteWithMine(key),
            },
            { label: t('editor.cancel'), onSelect: () => dismissConflict(key) },
          ]}
        />
      )}
    </div>
  );
}

export default FileTab;

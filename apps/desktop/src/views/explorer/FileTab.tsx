import { AlertTriangle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useT } from '../../i18n';
import { useActiveProject } from '../../lib/projects';
import {
  bufferKey,
  compareInsteadOfResolving,
  dismissConflict,
  openBuffer,
  overwriteWithMine,
  reloadFromDisk,
  requestOverwrite,
  setBufferContent,
  useEditorBuffers,
} from '../../store/editorBuffers';
import type { TabRef } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { DiskCompare } from './DiskCompare';
import { FileViewer } from './FileViewer';
import { fsErrorText } from './fsErrorText';

const BANNER_BUTTON =
  'rounded-md border border-line-strong bg-surface px-2 py-0.5 text-xs font-medium text-fg hover:bg-hover';

/** A `file` tab: the editor over the project file's buffer (ADR-0017). */
export function FileTab({ tab, active = true }: { tab: TabRef; active?: boolean }) {
  const { t } = useT();
  const project = useActiveProject();
  const rootPath = project?.rootPath ?? null;
  const path = tab.path ?? '';
  if (!rootPath) {
    return (
      <div className="grid h-full place-items-center p-6 text-xs text-muted">
        {t('explorer.loadingFile')}
      </div>
    );
  }
  return (
    <ProjectFileTab
      key={bufferKey(rootPath, path)}
      rootPath={rootPath}
      path={path}
      active={active}
    />
  );
}

function ProjectFileTab({
  rootPath,
  path,
  active,
}: {
  rootPath: string;
  path: string;
  active: boolean;
}) {
  const { t } = useT();
  const key = bufferKey(rootPath, path);
  const buffer = useEditorBuffers((s) => s.buffers[key]);
  const projectId = useUiStore((s) => s.activeProjectId);
  const closing = useEditorBuffers((s) => !!s.appClose || s.pendingClose?.projectId === projectId);

  useEffect(() => {
    if (path) {
      void openBuffer(rootPath, path);
    }
  }, [rootPath, path]);

  const onChange = useCallback((content: string) => setBufferContent(key, content), [key]);
  const [comparing, setComparing] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  // The comparison only makes sense while the disk and the buffer disagree: reloading or
  // overwriting (or another file) ends it.
  const changedOnDisk = buffer?.changedOnDisk ?? false;
  useEffect(() => {
    if (!changedOnDisk) {
      setComparing(false);
    }
  }, [changedOnDisk]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {buffer?.changedOnDisk && !buffer.conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-warn/40 bg-warn-soft px-3 py-1.5 text-xs text-fg"
        >
          <AlertTriangle className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
          <span className="flex-1">{t('editor.changedOnDisk')}</span>
          <button
            type="button"
            onClick={() => setComparing(true)}
            aria-pressed={comparing}
            className={BANNER_BUTTON}
          >
            {t('editor.compare.action')}
          </button>
          <button type="button" onClick={() => setConfirmReload(true)} className={BANNER_BUTTON}>
            {t('editor.conflict.reload')}
          </button>
          {/* Same confirmation as a save conflict: never overwrites with one click (I3). */}
          <button type="button" onClick={() => requestOverwrite(key)} className={BANNER_BUTTON}>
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
      {buffer?.status === 'ready' && buffer.loadError && (
        <div
          role="alert"
          className="border-b border-crit/40 bg-crit-soft px-3 py-1.5 text-xs text-fg"
        >
          {t('editor.reloadFailed', { reason: fsErrorText(t, buffer.loadError) })}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {comparing && buffer ? (
          <DiskCompare
            bufferKey={key}
            path={path}
            mine={buffer.content}
            onClose={() => setComparing(false)}
          />
        ) : (
          <FileViewer path={path} rootPath={rootPath} buffer={buffer} onChange={onChange} />
        )}
      </div>
      {active && !closing && confirmReload && buffer?.changedOnDisk && !buffer.conflict && (
        <ConfirmDialog
          title={t('editor.conflict.reload')}
          body={t('editor.conflict.reloadBody', { path })}
          onCancel={() => setConfirmReload(false)}
          actions={[
            { label: t('editor.cancel'), onSelect: () => setConfirmReload(false) },
            {
              label: t('editor.conflict.confirmReload'),
              tone: 'danger',
              disabled: buffer.saving,
              onSelect: () => {
                setConfirmReload(false);
                void reloadFromDisk(key);
              },
            },
          ]}
        />
      )}
      {active && !closing && buffer?.conflict && (
        <ConfirmDialog
          title={t('editor.conflict.title')}
          body={t('editor.conflict.body', { path })}
          onCancel={() => dismissConflict(key)}
          actions={[
            {
              label: t('editor.compare.action'),
              onSelect: () => {
                compareInsteadOfResolving(key);
                setComparing(true);
              },
            },
            {
              label: t('editor.conflict.confirmReload'),
              tone: 'danger',
              disabled: buffer.saving,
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

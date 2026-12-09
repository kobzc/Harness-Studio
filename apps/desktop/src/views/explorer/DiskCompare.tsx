import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { readDiskText } from '../../store/editorBuffers';
import { hsEditorTheme } from '../../theme/codemirror';
import { getLanguageExtension } from './FileViewer';
import { fsErrorText } from './fsErrorText';

type DiskState =
  | { status: 'loading' }
  | { status: 'ready'; text: string | null }
  | { status: 'error'; error: unknown };

/**
 * "Comparar" (I3): the file on disk (left) against the unsaved buffer (right), read-only, with
 * the same @codemirror/merge view as the Git diff tab. Resolving stays with the banner above.
 */
export function DiskCompare({
  bufferKey,
  path,
  mine,
  onClose,
}: {
  bufferKey: string;
  path: string;
  mine: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const [disk, setDisk] = useState<DiskState>({ status: 'loading' });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    setDisk({ status: 'loading' });
    readDiskText(bufferKey).then(
      (text) => active && setDisk({ status: 'ready', text }),
      (error) => active && setDisk({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [bufferKey]);

  const diskText = disk.status === 'ready' ? disk.text : undefined;
  useEffect(() => {
    const container = containerRef.current;
    if (diskText === undefined || !container) {
      return;
    }
    const extensions = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      lineNumbers(),
      hsEditorTheme,
      ...getLanguageExtension(path),
    ];
    const view = new MergeView({
      a: { doc: diskText ?? '', extensions },
      b: { doc: mine, extensions },
      parent: container,
      highlightChanges: true,
      gutter: true,
    });
    return () => view.destroy();
  }, [diskText, mine, path]);

  return (
    <section
      data-testid="disk-compare"
      aria-label={t('editor.compare.label')}
      className="flex h-full min-h-0 flex-col bg-ground"
    >
      <div className="grid grid-cols-2 items-center border-b border-line bg-panel/40 py-1 font-code text-[11px] text-muted">
        <span className="min-w-0 truncate px-3">
          {t('editor.compare.disk')}
          {diskText === null ? ` (${t('editor.compare.deleted')})` : ''}
        </span>
        <div className="flex min-w-0 items-center gap-2 border-l border-line px-3">
          <span className="min-w-0 break-words">{t('editor.compare.mine')}</span>
          <button
            type="button"
            onClick={onClose}
            title={t('editor.compare.close')}
            aria-label={t('editor.compare.close')}
            className="ml-auto grid size-7 shrink-0 place-items-center rounded-md border border-line-strong text-fg hover:bg-hover"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {disk.status === 'loading' ? (
          <div className="p-6 text-xs text-muted">{t('editor.compare.loading')}</div>
        ) : disk.status === 'error' ? (
          <div role="alert" className="p-6 text-xs text-fg">
            {t('editor.compare.failed', { reason: fsErrorText(t, disk.error) })}
          </div>
        ) : (
          <div ref={containerRef} className="h-full w-full" />
        )}
      </div>
    </section>
  );
}

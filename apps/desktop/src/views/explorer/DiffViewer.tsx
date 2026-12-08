import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import type { FileChangeKind } from '@hs/protocol';
import { FileCode2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useT } from '../../i18n';
import { hsEditorTheme } from '../../theme/codemirror';
import { ExternalActions } from './ExternalActions';
import { getLanguageExtension } from './FileViewer';

export interface DiffViewerProps {
  path: string;
  rootPath: string;
  head: string | null;
  working: string | null;
  kind?: FileChangeKind;
  loading?: boolean;
  /** Translated failure text, or `null`. */
  error?: string | null;
  /** Opens the file in its editable `file` tab (absent for a deleted file). */
  onOpenFile?: () => void;
}

export function DiffViewer({
  path,
  rootPath,
  head,
  working,
  kind,
  loading = false,
  error = null,
  onOpenFile,
}: DiffViewerProps) {
  const { t } = useT();
  const mergeContainerRef = useRef<HTMLDivElement | null>(null);

  const canMountMerge = !loading && !error && (head !== null || working !== null);

  useEffect(() => {
    const container = mergeContainerRef.current;
    if (!canMountMerge || !container) {
      return;
    }

    const baseExtensions = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      lineNumbers(),
      hsEditorTheme,
      ...getLanguageExtension(path),
    ];

    const mergeView = new MergeView({
      a: {
        doc: head ?? '',
        extensions: baseExtensions,
      },
      b: {
        doc: working ?? '',
        extensions: baseExtensions,
      },
      parent: container,
      highlightChanges: true,
      gutter: true,
    });

    return () => {
      mergeView.destroy();
    };
  }, [canMountMerge, head, path, working]);

  return (
    <section
      data-testid="diff-viewer"
      data-readonly="true"
      className="flex h-full min-h-0 flex-col bg-ground"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-code text-xs text-fg" title={path}>
            {path}
          </span>
          {kind && (
            <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-code text-[10px] uppercase text-fg">
              {kind}
            </span>
          )}
          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
            {t('explorer.readOnly')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {onOpenFile && (
            <button
              type="button"
              onClick={onOpenFile}
              className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-fg transition hover:border-line-strong hover:bg-hover"
            >
              <FileCode2 className="size-3.5" aria-hidden="true" />
              {t('explorer.openFile')}
            </button>
          )}
          <ExternalActions rootPath={rootPath} path={path} />
        </div>
      </header>

      <div className="grid grid-cols-2 border-b border-line/80 bg-panel/40 px-3 py-1 font-code text-[11px] text-muted">
        <span>HEAD{head === null ? ` (${t('explorer.diffNewFile')})` : ''}</span>
        <span>
          {t('explorer.diffWorkingTree')}
          {working === null ? ` (${t('explorer.diffDeletedFile')})` : ''}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="p-6 text-xs text-muted">{t('explorer.loadingDiff')}</div>
        ) : error ? (
          <div role="alert" className="p-6 text-xs text-fg">
            {error}
          </div>
        ) : head === null && working === null ? (
          <div className="p-6 text-xs text-muted">{t('explorer.diffUnavailable')}</div>
        ) : (
          <div ref={mergeContainerRef} className="h-full w-full" />
        )}
      </div>
    </section>
  );
}

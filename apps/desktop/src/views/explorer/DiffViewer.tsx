import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, lineNumbers } from '@codemirror/view';
import type { FileChangeKind } from '@hs/protocol';
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { createReadOnlyViewerTheme, getLanguageExtension } from './FileViewer';
import { joinProjectPath, openInVsCode } from './openInVsCode';

export interface DiffViewerProps {
  path: string;
  rootPath: string;
  head: string | null;
  working: string | null;
  kind?: FileChangeKind;
  loading?: boolean;
  error?: string | null;
  onOpenInVsCode?: (absPath: string) => void;
}

export function DiffViewer({
  path,
  rootPath,
  head,
  working,
  kind,
  loading = false,
  error = null,
  onOpenInVsCode,
}: DiffViewerProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);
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
      oneDark,
      createReadOnlyViewerTheme(),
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

  const handleOpenVsCode = () => {
    const absPath = joinProjectPath(rootPath, path);
    if (onOpenInVsCode) {
      onOpenInVsCode(absPath);
    } else {
      void openInVsCode(absPath);
    }
  };

  return (
    <section
      data-testid="diff-viewer"
      data-readonly="true"
      className="flex h-full min-h-0 flex-col bg-slate-950"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-slate-200" title={path}>
            {path}
          </span>
          {kind && (
            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
              {kind}
            </span>
          )}
          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
            {t('explorer.readOnly')}
          </span>
        </div>

        <button
          type="button"
          onClick={handleOpenVsCode}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:bg-slate-800"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          {t('explorer.openInVsCode')}
        </button>
      </header>

      <div className="grid grid-cols-2 border-b border-slate-800/80 bg-slate-900/40 px-3 py-1 font-mono text-[11px] text-slate-400">
        <span>HEAD{head === null ? ` (${t('explorer.diffNewFile')})` : ''}</span>
        <span>
          {t('explorer.diffWorkingTree')}
          {working === null ? ` (${t('explorer.diffDeletedFile')})` : ''}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="p-6 text-xs text-slate-400">{t('explorer.loadingDiff')}</div>
        ) : error ? (
          <div className="p-6 text-xs text-rose-300">{error}</div>
        ) : head === null && working === null ? (
          <div className="p-6 text-xs text-slate-400">{t('explorer.diffUnavailable')}</div>
        ) : (
          <div ref={mergeContainerRef} className="h-full w-full" />
        )}
      </div>
    </section>
  );
}

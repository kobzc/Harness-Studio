import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, lineNumbers } from '@codemirror/view';
import { Code2, ExternalLink, Eye, FileWarning } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReadFileResult } from '../../lib/fs';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { MarkdownView } from './MarkdownView';
import { joinProjectPath, openInVsCode } from './openInVsCode';

export function getLanguageExtension(filePath: string): Extension[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) {
    return [javascript({ typescript: true, jsx: true })];
  }
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return [javascript({ typescript: true })];
  }
  if (lower.endsWith('.jsx')) {
    return [javascript({ jsx: true })];
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return [javascript()];
  }
  if (lower.endsWith('.json') || lower.endsWith('.jsonc')) {
    return [json()];
  }
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) {
    return [markdown()];
  }
  if (lower.endsWith('.rs')) {
    return [rust()];
  }
  if (lower.endsWith('.css') || lower.endsWith('.scss')) {
    return [css()];
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return [html()];
  }
  return [];
}

export function createReadOnlyViewerTheme(): Extension {
  return EditorView.theme({
    '&': {
      fontSize: '12px',
      backgroundColor: '#020617',
      height: '100%',
    },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    },
    '.cm-gutters': {
      backgroundColor: '#0f172a',
      borderRight: '1px solid #1e293b',
      color: '#64748b',
    },
  });
}

function isMarkdownPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.mdx');
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FileViewerProps {
  path: string;
  rootPath: string;
  file: ReadFileResult | null;
  loading?: boolean;
  error?: string | null;
  onOpenInVsCode?: (absPath: string) => void;
}

export function FileViewer({
  path,
  rootPath,
  file,
  loading = false,
  error = null,
  onOpenInVsCode,
}: FileViewerProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const isMarkdown = isMarkdownPath(path);
  const [markdownMode, setMarkdownMode] = useState<'rendered' | 'raw'>('rendered');
  const editorContainerRef = useRef<HTMLDivElement | null>(null);

  // Reset to rendered preview when switching to a different markdown file.
  useEffect(() => {
    setMarkdownMode(isMarkdownPath(path) ? 'rendered' : 'raw');
  }, [path]);

  const content = file?.content ?? '';
  const showCodeMirror =
    !loading && !error && file !== null && !file.binary && (!isMarkdown || markdownMode === 'raw');

  useEffect(() => {
    const container = editorContainerRef.current;
    if (!showCodeMirror || !container) {
      return;
    }

    const state = EditorState.create({
      doc: content,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        lineNumbers(),
        oneDark,
        createReadOnlyViewerTheme(),
        ...getLanguageExtension(path),
      ],
    });

    const view = new EditorView({
      state,
      parent: container,
    });

    return () => {
      view.destroy();
    };
  }, [content, path, showCodeMirror]);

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
      data-testid="file-viewer"
      data-readonly="true"
      className="flex h-full min-h-0 flex-col bg-slate-950"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-slate-200" title={path}>
            {path}
          </span>
          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
            {t('explorer.readOnly')}
          </span>
          {file && (
            <span className="shrink-0 font-mono text-[11px] text-slate-500">
              {formatByteSize(file.sizeBytes)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isMarkdown && !file?.binary && (
            <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMarkdownMode('rendered')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  markdownMode === 'rendered'
                    ? 'bg-indigo-500/20 text-indigo-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                {t('explorer.preview')}
              </button>
              <button
                type="button"
                onClick={() => setMarkdownMode('raw')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  markdownMode === 'raw'
                    ? 'bg-indigo-500/20 text-indigo-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Code2 className="h-3 w-3" aria-hidden="true" />
                {t('explorer.raw')}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleOpenVsCode}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:bg-slate-800"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            {t('explorer.openInVsCode')}
          </button>
        </div>
      </header>

      {file?.truncated && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
          {t('explorer.truncatedNotice')}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="p-6 text-xs text-slate-400">{t('explorer.loadingFile')}</div>
        ) : error ? (
          <div className="p-6 text-xs text-rose-300">{error}</div>
        ) : !file ? (
          <div className="p-6 text-xs text-slate-400">{t('explorer.emptySelection')}</div>
        ) : file.binary ? (
          <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
            <FileWarning className="h-8 w-8 text-amber-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-200">{t('explorer.binaryTitle')}</p>
            <p className="text-xs text-slate-400">{t('explorer.binaryBody')}</p>
          </div>
        ) : isMarkdown && markdownMode === 'rendered' ? (
          <div className="p-5">
            <MarkdownView content={content} />
          </div>
        ) : (
          <div ref={editorContainerRef} className="h-full w-full" />
        )}
      </div>
    </section>
  );
}

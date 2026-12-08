import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { Code2, ExternalLink, Eye, FileWarning } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Formatters, useT } from '../../i18n';
import type { ReadFileResult } from '../../lib/fs';
import { hsEditorTheme } from '../../theme/codemirror';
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

function isMarkdownPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.mdx');
}

function formatByteSize(bytes: number, fmt: Formatters): string {
  const oneDecimal = { maximumFractionDigits: 1, minimumFractionDigits: 1 } as const;
  if (bytes < 1024) {
    return `${fmt.number(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${fmt.number(bytes / 1024, oneDecimal)} KB`;
  }
  return `${fmt.number(bytes / (1024 * 1024), oneDecimal)} MB`;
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
  const { t, fmt } = useT();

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
        hsEditorTheme,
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
      className="flex h-full min-h-0 flex-col bg-ground"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-panel/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-code text-xs text-fg" title={path}>
            {path}
          </span>
          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
            {t('explorer.readOnly')}
          </span>
          {file && (
            <span className="shrink-0 font-code text-[11px] text-subtle">
              {formatByteSize(file.sizeBytes, fmt)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isMarkdown && !file?.binary && (
            <div className="inline-flex rounded-md border border-line bg-ground p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMarkdownMode('rendered')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  markdownMode === 'rendered'
                    ? 'bg-accent-soft text-fg'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                {t('explorer.preview')}
              </button>
              <button
                type="button"
                onClick={() => setMarkdownMode('raw')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                  markdownMode === 'raw' ? 'bg-accent-soft text-fg' : 'text-muted hover:text-fg'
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
            className="inline-flex items-center gap-1.5 rounded-md border border-line-strong/80 bg-panel px-2.5 py-1 text-xs font-medium text-fg transition hover:border-accent/50 hover:bg-hover"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            {t('explorer.openInVsCode')}
          </button>
        </div>
      </header>

      {file?.truncated && (
        <div className="border-b border-warn/30 bg-warn-soft px-3 py-1.5 text-xs text-fg">
          {t('explorer.truncatedNotice')}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <div className="p-6 text-xs text-muted">{t('explorer.loadingFile')}</div>
        ) : error ? (
          <div className="p-6 text-xs text-crit">{error}</div>
        ) : !file ? (
          <div className="p-6 text-xs text-muted">{t('explorer.emptySelection')}</div>
        ) : file.binary ? (
          <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
            <FileWarning className="h-8 w-8 text-warn" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">{t('explorer.binaryTitle')}</p>
            <p className="text-xs text-muted">{t('explorer.binaryBody')}</p>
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

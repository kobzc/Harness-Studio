import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { Compartment, EditorState, type Extension, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { Code2, Eye, FileWarning, Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Formatters, useT } from '../../i18n';
import { EDITABLE_LIMIT_BYTES, type FileBuffer, isDirty } from '../../store/editorBuffers';
import { hsEditorTheme } from '../../theme/codemirror';
import { ExternalActions } from './ExternalActions';
import { fsErrorText } from './fsErrorText';
import { MarkdownView } from './MarkdownView';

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

export function formatByteSize(bytes: number, fmt: Formatters): string {
  const oneDecimal = { maximumFractionDigits: 1, minimumFractionDigits: 1 } as const;
  if (bytes < 1024) {
    return `${fmt.number(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${fmt.number(bytes / 1024, oneDecimal)} KB`;
  }
  return `${fmt.number(bytes / (1024 * 1024), oneDecimal)} MB`;
}

function editableExtensions(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

export interface FileViewerProps {
  path: string;
  rootPath: string;
  /** The file's editor buffer; `undefined` until it starts loading. */
  buffer: FileBuffer | undefined;
  onChange: (content: string) => void;
}

/**
 * File tab body: CodeMirror editor on the shared CSS-variable theme (ADR-0017). Markdown opens
 * in preview; "Fonte" shows the editor, which stays mounted (undo history kept) while hidden.
 */
export function FileViewer({ path, rootPath, buffer, onChange }: FileViewerProps) {
  const { t, fmt } = useT();
  const isMarkdown = isMarkdownPath(path);
  const [markdownMode, setMarkdownMode] = useState<'rendered' | 'raw'>(
    isMarkdown ? 'rendered' : 'raw',
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readOnlyCompartment = useRef(new Compartment());
  const historyCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const bufferRef = useRef(buffer);
  bufferRef.current = buffer;

  const ready = buffer?.status === 'ready';
  const hasEditor = ready && buffer.readOnly !== 'binary';
  const readOnly = !ready || buffer.readOnly !== null;
  const revision = buffer?.revision ?? 0;

  // One EditorView per mounted tab; theme switches only change CSS variables.
  useEffect(() => {
    const container = containerRef.current;
    if (!hasEditor || !container) {
      return;
    }
    const current = bufferRef.current;
    const view = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: current?.content ?? '',
        extensions: [
          lineNumbers(),
          historyCompartment.current.of(history()),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          hsEditorTheme,
          readOnlyCompartment.current.of(editableExtensions(current?.readOnly !== null)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
          ...getLanguageExtension(path),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [hasEditor, path]);

  // Content replaced from disk (reload, silent refresh): sync the mounted editor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is the trigger; the text comes from the ref.
  useEffect(() => {
    const view = viewRef.current;
    const content = bufferRef.current?.content;
    if (view && content !== undefined && view.state.doc.toString() !== content) {
      // Not undoable, and older edits are dropped: Ctrl+Z must never bring stale text back
      // over the disk version, since the buffer already holds the new disk hash.
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        annotations: Transaction.addToHistory.of(false),
        effects: historyCompartment.current.reconfigure([]),
      });
      view.dispatch({ effects: historyCompartment.current.reconfigure(history()) });
    }
  }, [revision]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: readOnlyCompartment.current.reconfigure(editableExtensions(readOnly)),
    });
  }, [readOnly]);

  const readOnlyNotice =
    buffer?.readOnly === 'tooLarge'
      ? t('editor.readOnly.tooLarge', { limit: formatByteSize(EDITABLE_LIMIT_BYTES, fmt) })
      : buffer?.readOnly === 'notUtf8'
        ? t('editor.readOnly.notUtf8')
        : null;

  return (
    <section
      data-testid="file-viewer"
      data-readonly={readOnly ? 'true' : 'false'}
      data-dirty={isDirty(buffer) ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col bg-ground"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-code text-xs text-fg" title={path}>
            {path}
          </span>
          {ready && buffer.readOnly !== null && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
              <Lock className="size-3" aria-hidden="true" />
              {t('explorer.readOnly')}
            </span>
          )}
          {ready && (
            <span className="shrink-0 font-code text-[11px] text-subtle">
              {formatByteSize(buffer.sizeBytes, fmt)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isMarkdown && hasEditor && (
            <div className="inline-flex rounded-md border border-line bg-ground p-0.5 text-[11px]">
              <button
                type="button"
                aria-pressed={markdownMode === 'rendered'}
                onClick={() => setMarkdownMode('rendered')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  markdownMode === 'rendered'
                    ? 'bg-accent-soft text-fg'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <Eye className="size-3" aria-hidden="true" />
                {t('explorer.preview')}
              </button>
              <button
                type="button"
                aria-pressed={markdownMode === 'raw'}
                onClick={() => setMarkdownMode('raw')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  markdownMode === 'raw' ? 'bg-accent-soft text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                <Code2 className="size-3" aria-hidden="true" />
                {t('explorer.raw')}
              </button>
            </div>
          )}
          <ExternalActions rootPath={rootPath} path={path} />
        </div>
      </header>

      {readOnlyNotice && (
        <div
          role="note"
          className="border-b border-warn/30 bg-warn-soft px-3 py-1.5 text-xs text-fg"
        >
          {readOnlyNotice}
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-auto">
        {!buffer || buffer.status === 'loading' ? (
          <div className="p-6 text-xs text-muted">{t('explorer.loadingFile')}</div>
        ) : buffer.status === 'error' ? (
          <div role="alert" className="p-6 text-xs text-fg">
            {fsErrorText(t, buffer.loadError)}
          </div>
        ) : buffer.readOnly === 'binary' ? (
          <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
            <FileWarning className="size-8 text-warn" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">{t('explorer.binaryTitle')}</p>
            <p className="text-xs text-muted">{t('explorer.binaryBody')}</p>
          </div>
        ) : null}
        {hasEditor && isMarkdown && markdownMode === 'rendered' && (
          <div className="p-5">
            <MarkdownView content={buffer.content} />
          </div>
        )}
        {hasEditor && (
          <div
            ref={containerRef}
            data-testid="file-editor"
            hidden={isMarkdown && markdownMode === 'rendered'}
            className="h-full w-full"
          />
        )}
      </div>
    </section>
  );
}

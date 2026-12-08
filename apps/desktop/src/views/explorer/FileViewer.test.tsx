import { undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setNativeTransport } from '../../lib/native';
import type { FileBuffer } from '../../store/editorBuffers';
import { useUiStore } from '../../store/ui';
import { installColorSchemeStub, type MediaStub } from '../../theme/test-utils';
import { applyTheme } from '../../theme/theme';
import { FileViewer } from './FileViewer';
import { setUriOpener } from './openInVsCode';

const ROOT = 'C:\\repo';

function injectedCss(): string {
  return Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n');
}

function buffer(overrides: Partial<FileBuffer> = {}): FileBuffer {
  return {
    rootPath: 'C:\\repo',
    relPath: 'src/main.ts',
    status: 'ready',
    loadError: null,
    base: 'const answer = 42; // comment\n',
    hash: 'h1',
    content: 'const answer = 42; // comment\n',
    readOnly: null,
    sizeBytes: 31,
    saving: false,
    saveError: null,
    conflict: false,
    changedOnDisk: false,
    revision: 1,
    ...overrides,
  };
}

async function editorNode(container: HTMLElement): Promise<HTMLElement> {
  return waitFor(() => {
    const node = container.querySelector<HTMLElement>('.cm-editor');
    expect(node).not.toBeNull();
    return node as HTMLElement;
  });
}

describe('FileViewer', () => {
  let media: MediaStub;

  beforeEach(() => {
    localStorage.clear();
    useUiStore.getState().reset();
    media = installColorSchemeStub(true);
  });

  afterEach(() => {
    media.restore();
    setNativeTransport(null);
    setUriOpener(null);
  });

  it('keeps the same CodeMirror instance when the theme changes and styles it with CSS variables', async () => {
    const { container } = render(
      <FileViewer path="src/main.ts" rootPath={ROOT} buffer={buffer()} onChange={() => {}} />,
    );
    const node = await editorNode(container);
    const view = EditorView.findFromDOM(node);
    expect(view).not.toBeNull();

    const css = injectedCss();
    expect(css).toContain('var(--ed-bg)');
    expect(css).toContain('var(--syn-comment)');
    expect(css).not.toContain('#282c34');

    for (const pref of [
      { name: 'violet', mode: 'light' },
      { name: 'neon', mode: 'dark' },
      { name: 'midnight', mode: 'system' },
    ] as const) {
      act(() => {
        useUiStore.getState().setThemeName(pref.name);
        useUiStore.getState().setTheme(pref.mode);
        applyTheme(pref);
      });
      const current = container.querySelector<HTMLElement>('.cm-editor');
      expect(current).toBe(node);
      expect(EditorView.findFromDOM(current as HTMLElement)).toBe(view);
    }
  });

  it('is editable and reports changes; a disk revision replaces the text in place', async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <FileViewer path="src/main.ts" rootPath={ROOT} buffer={buffer()} onChange={onChange} />,
    );
    const view = EditorView.findFromDOM(await editorNode(container)) as EditorView;
    expect(view.state.readOnly).toBe(false);
    expect(screen.getByTestId('file-viewer')).toHaveAttribute('data-readonly', 'false');

    act(() => view.dispatch({ changes: { from: 0, insert: '// ' } }));
    expect(onChange).toHaveBeenLastCalledWith('// const answer = 42; // comment\n');

    rerender(
      <FileViewer
        path="src/main.ts"
        rootPath={ROOT}
        buffer={buffer({ content: 'reloaded\n', base: 'reloaded\n', revision: 2 })}
        onChange={onChange}
      />,
    );
    expect(EditorView.findFromDOM(await editorNode(container))).toBe(view);
    expect(view.state.doc.toString()).toBe('reloaded\n');
  });

  it('a disk reload cannot be undone: Ctrl+Z never brings stale text back over it', async () => {
    const { container, rerender } = render(
      <FileViewer path="src/main.ts" rootPath={ROOT} buffer={buffer()} onChange={() => {}} />,
    );
    const view = EditorView.findFromDOM(await editorNode(container)) as EditorView;
    // An edit made (and saved) before the file changed on disk.
    act(() => view.dispatch({ changes: { from: 0, insert: '// ' } }));
    expect(undoDepth(view.state)).toBe(1);

    rerender(
      <FileViewer
        path="src/main.ts"
        rootPath={ROOT}
        buffer={buffer({ content: 'from disk\n', base: 'from disk\n', hash: 'h2', revision: 2 })}
        onChange={() => {}}
      />,
    );
    await waitFor(() => expect(view.state.doc.toString()).toBe('from disk\n'));

    expect(undoDepth(view.state)).toBe(0);
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('from disk\n');

    // Edits after the reload are undoable as usual, back to the disk text and no further.
    act(() => view.dispatch({ changes: { from: 0, insert: 'x' } }));
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('from disk\n');
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('from disk\n');
  });

  it('opens binary, too-large and non-UTF-8 files read-only with a notice', async () => {
    const { container, rerender } = render(
      <FileViewer
        path="big.log"
        rootPath={ROOT}
        buffer={buffer({ readOnly: 'tooLarge' })}
        onChange={() => {}}
      />,
    );
    const view = EditorView.findFromDOM(await editorNode(container)) as EditorView;
    expect(view.state.readOnly).toBe(true);
    expect(screen.getByRole('note')).toHaveTextContent(
      'Arquivo maior que 2,0 MB: aberto somente leitura.',
    );
    expect(screen.getByText('Somente leitura')).toBeInTheDocument();

    rerender(
      <FileViewer
        path="latin1.txt"
        rootPath={ROOT}
        buffer={buffer({ readOnly: 'notUtf8' })}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('note')).toHaveTextContent(/fora de UTF-8/);

    rerender(
      <FileViewer
        path="logo.png"
        rootPath={ROOT}
        buffer={buffer({ readOnly: 'binary', content: '' })}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('Arquivo binário')).toBeInTheDocument();
    expect(container.querySelector('.cm-editor')).toBeNull();
  });

  it('a failing "Abrir no VS Code" or "Revelar na pasta" shows a translated inline notice', async () => {
    const user = userEvent.setup();
    const revealInFolder = vi.fn(async () => {
      throw new Error('opener denied');
    });
    setNativeTransport({
      pickFolder: vi.fn(async () => null),
      openExternal: vi.fn(async () => {}),
      revealInFolder,
    });
    setUriOpener(async () => {
      throw new Error('no handler for vscode://');
    });
    render(<FileViewer path="src/main.ts" rootPath={ROOT} buffer={buffer()} onChange={() => {}} />);

    await user.click(screen.getByRole('button', { name: 'Abrir no VS Code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível abrir o VS Code.');

    await user.click(screen.getByRole('button', { name: 'Revelar na pasta' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível revelar o arquivo na pasta.',
    );
    expect(revealInFolder).toHaveBeenCalledWith('C:\\repo\\src\\main.ts');

    await user.click(screen.getByRole('button', { name: 'Fechar aviso' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

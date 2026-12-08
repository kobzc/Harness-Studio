import { EditorView } from '@codemirror/view';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppCloseEvent, setAppWindowTransport } from '../lib/appWindow';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import { bufferKey, type FileBuffer, useEditorBuffers } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { fileTab } from '../views/explorer/tabs';
import {
  deferred,
  type FakeFs,
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';
import '../views/explorer/FileTab';

/** Mimics Tauri's `onCloseRequested`: awaits the handler, destroys unless it prevented. */
function installFakeWindow(log: string[]) {
  let handler: ((event: AppCloseEvent) => Promise<void> | void) | null = null;
  let fullscreen = false;
  const setFullscreen = vi.fn(async (enabled: boolean) => {
    fullscreen = enabled;
  });
  const destroy = vi.fn(async () => {
    log.push('destroy');
  });
  setAppWindowTransport({
    onCloseRequested: async (next) => {
      handler = next;
      return () => {
        handler = null;
      };
    },
    destroy,
    isFullscreen: async () => fullscreen,
    setFullscreen,
  });
  return {
    destroy,
    setFullscreen,
    listening: () => handler !== null,
    async requestClose(): Promise<boolean> {
      let prevented = false;
      const current = handler;
      if (!current) {
        throw new Error('no close-requested listener');
      }
      await act(async () => {
        await current({
          preventDefault: () => {
            prevented = true;
          },
        });
        if (!prevented) {
          await destroy();
        }
      });
      return prevented;
    },
  };
}

async function editorOf(tabId: string): Promise<EditorView> {
  return waitFor(() => {
    const node = document.querySelector<HTMLElement>(`[data-tab-panel="${tabId}"] .cm-editor`);
    expect(node).not.toBeNull();
    return EditorView.findFromDOM(node as HTMLElement) as EditorView;
  });
}

function type(view: EditorView, text: string) {
  act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
  });
}

describe('app close guard (I1)', () => {
  let log: string[];
  let fs: FakeFs;

  async function renderShell(beforeWrite?: () => Promise<void>) {
    log = [];
    fs = installFakeFs({ [PROJECT_A.rootPath]: { 'src/a.ts': 'one\n' } }, beforeWrite);
    const core = installFakeCore({
      settings: { active_project_id: PROJECT_A.id },
      handlers: {
        'settings.set': (params) => {
          log.push(`save:${String(params.key)}`);
          core.settings.set(String(params.key), structuredClone(params.value));
          return {};
        },
      },
    });
    const win = installFakeWindow(log);
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    await waitFor(() => expect(win.listening()).toBe(true));
    return { core, win };
  }

  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useEditorBuffers.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
    setAppWindowTransport(null);
  });

  it('nothing dirty: flushes a layout change made just before closing, then lets the window close', async () => {
    const { core, win } = await renderShell();
    act(() => useLayoutStore.getState().toggleDock());

    const prevented = await win.requestClose();

    expect(prevented).toBe(false);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(log.indexOf(`save:layout:${PROJECT_A.id}`)).toBeGreaterThanOrEqual(0);
    expect(log.indexOf(`save:layout:${PROJECT_A.id}`)).toBeLessThan(log.indexOf('destroy'));
    expect(
      (core.settings.get(`layout:${PROJECT_A.id}`) as { dock: { visible: boolean } }).dock.visible,
    ).toBe(useLayoutStore.getState().dock.visible);
  });

  it('a dirty buffer keeps the window open and asks Salvar / Descartar / Cancelar', async () => {
    const { win } = await renderShell();
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    type(await editorOf('file:src/a.ts'), 'two\n');

    expect(await win.requestClose()).toBe(true);
    let dialog = await screen.findByRole('alertdialog', {
      name: 'Fechar com 1 arquivo não salvo?',
    });
    expect(dialog).toHaveTextContent('src/a.ts');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(win.destroy).not.toHaveBeenCalled();

    expect(await win.requestClose()).toBe(true);
    dialog = await screen.findByRole('alertdialog', { name: 'Fechar com 1 arquivo não salvo?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(win.destroy).toHaveBeenCalledTimes(1));
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\ntwo\n');
  });

  it('Descartar closes without writing', async () => {
    const { win } = await renderShell();
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    type(await editorOf('file:src/a.ts'), 'lost\n');

    await win.requestClose();
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(win.destroy).toHaveBeenCalledTimes(1));
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\n');
    expect(fs.calls('fs_write_file')).toHaveLength(0);
  });

  it('any save failure aborts the close', async () => {
    const { win } = await renderShell();
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    type(await editorOf('file:src/a.ts'), 'mine\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'theirs\n');

    await win.requestClose();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Fechar com 1 arquivo não salvo?',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(
      await screen.findByText(
        /Nem todos os arquivos foram salvos; o Harness Studio continua aberto/,
      ),
    ).toBeInTheDocument();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('theirs\n');
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
  });

  it('cancels app close while Save All is in flight, even when the saved buffer becomes clean', async () => {
    const write = deferred<void>();
    const { win } = await renderShell(() => write.promise);
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'mine\n');
    await win.requestClose();
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(fs.calls('fs_write_file')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect.soft(screen.queryByRole('alertdialog')).toBeNull();
    await act(async () => write.resolve());
    expect(win.destroy).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe('one\nmine\n');
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\nmine\n');
  });

  it('counts dirty buffers of every project root, not only the active one', async () => {
    const { win } = await renderShell();
    const other: FileBuffer = {
      rootPath: 'C:\\work\\beta-repo',
      relPath: 'notes.md',
      status: 'ready',
      loadError: null,
      base: 'a\n',
      hash: 'h1',
      content: 'a\nb\n',
      readOnly: null,
      sizeBytes: 2,
      saving: false,
      saveError: null,
      conflict: false,
      changedOnDisk: false,
      revision: 1,
    };
    act(() =>
      useEditorBuffers.setState({
        buffers: { [bufferKey(other.rootPath, other.relPath)]: other },
      }),
    );

    expect(await win.requestClose()).toBe(true);
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Fechar com 1 arquivo não salvo?',
    });
    expect(dialog).toHaveTextContent('notes.md');
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it('toggles native fullscreen with F11 and the palette, keeping the active editor and draft', async () => {
    const { win } = await renderShell();
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'draft\n');

    expect(fireEvent.keyDown(view.contentDOM, { key: 'F11' })).toBe(false);
    await waitFor(() => expect(win.setFullscreen).toHaveBeenNthCalledWith(1, true));
    fireEvent.keyDown(view.contentDOM, { key: 'F11', repeat: true });
    expect(win.setFullscreen).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await userEvent.click(screen.getByRole('option', { name: /alternar tela cheia/i }));
    await waitFor(() => expect(win.setFullscreen).toHaveBeenNthCalledWith(2, false));
    expect(await editorOf('file:src/a.ts')).toBe(view);
    expect(view.state.doc.toString()).toBe('one\ndraft\n');
    expect(useUiStore.getState().activeProjectId).toBe(PROJECT_A.id);
  });

  it('blocks the reload accelerators F5, Ctrl+R and Ctrl+Shift+R', async () => {
    await renderShell();
    expect(fireEvent.keyDown(window, { key: 'F5' })).toBe(false);
    expect(fireEvent.keyDown(window, { key: 'r', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: 'R', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: 'r' })).toBe(true);
  });
});

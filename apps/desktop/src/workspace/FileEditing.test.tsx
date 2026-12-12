import { EditorView } from '@codemirror/view';
import type { FileChange } from '@hs/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import { setNativeTransport } from '../lib/native';
import { useEditorBuffers } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { fileTab } from '../views/explorer/tabs';
import {
  type FakeCore,
  type FakeFs,
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';
import '../views/explorer/DiffTab';
import '../views/explorer/FileTab';

const CHANGE: FileChange = {
  path: 'src/a.ts',
  kind: 'modified',
  added: 1,
  removed: 1,
  lastAgent: null,
};

const layout = () => useLayoutStore.getState();

async function renderShell(files: Record<string, string>, changes: FileChange[] = [CHANGE]) {
  const fs = installFakeFs({ [PROJECT_A.rootPath]: files });
  const core = installFakeCore({
    settings: { active_project_id: PROJECT_A.id },
    handlers: {
      'git.status': () => changes,
      'git.fileVersions': () => ({ head: 'old\n', working: files['src/a.ts'] ?? null }),
    },
  });
  const user = userEvent.setup();
  renderWithQuery(<WorkspaceShell />);
  await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
  return { fs, core, user };
}

function panel(tabId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-tab-panel="${tabId}"]`);
  if (!element) {
    throw new Error(`no panel ${tabId}`);
  }
  return element;
}

async function editorOf(tabId: string): Promise<EditorView> {
  return waitFor(() => {
    const node = panel(tabId).querySelector<HTMLElement>('.cm-editor');
    expect(node).not.toBeNull();
    const view = EditorView.findFromDOM(node as HTMLElement);
    expect(view).not.toBeNull();
    return view as EditorView;
  });
}

function type(view: EditorView, text: string) {
  act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
  });
}

function pressCtrl(key: string) {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ctrlKey: true });
}

function tabNamed(name: RegExp) {
  return screen.getByRole('tab', { name });
}

describe('Explorer side bar and file editor', () => {
  let fs: FakeFs;
  let core: FakeCore;

  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useEditorBuffers.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
    setNativeTransport(null);
  });

  it('lists the project files from fs_list_files and opens or focuses a file tab', async () => {
    ({ fs, core } = await renderShell({ 'src/a.ts': 'one\n', 'README.md': '# Oi\n' }));
    const explorer = await screen.findByTestId('explorer-view');

    // Alterações (default): the changed file opens a diff tab.
    await userEvent.click(await within(explorer).findByTestId('change-item-src/a.ts'));
    expect(layout().editor.activeTabId).toBe('diff:src/a.ts');
    expect(await screen.findByTestId('diff-viewer')).toBeInTheDocument();

    // Árvore: clicking a file opens its file tab; a second click focuses the same tab.
    await userEvent.click(within(explorer).getByRole('tab', { name: /árvore/i }));
    await userEvent.click(await within(explorer).findByText('a.ts'));
    expect(layout().editor.activeTabId).toBe('file:src/a.ts');
    await editorOf('file:src/a.ts');
    act(() => layout().activateTab('dispatcher'));
    await userEvent.click(within(explorer).getByText('a.ts'));
    expect(layout().editor.tabs.filter((tab) => tab.id === 'file:src/a.ts')).toHaveLength(1);
    expect(layout().editor.activeTabId).toBe('file:src/a.ts');
    expect(fs.calls('fs_list_files')[0]).toEqual({ rootPath: PROJECT_A.rootPath });
    expect(core.calls('git.status')[0]).toEqual({ projectId: PROJECT_A.id });
  }, 15_000);

  it('shows distinct loading, empty and error states, and the open-folder hint without a project', async () => {
    let rejectList: (reason: unknown) => void = () => {};
    const fake = installFakeFs({ [PROJECT_A.rootPath]: {} });
    const original = fake.invoke.getMockImplementation() as
      | ((command: string, args?: Record<string, unknown>) => unknown)
      | undefined;
    fake.invoke.mockImplementation((command: string, args?: Record<string, unknown>) =>
      command === 'fs_list_files'
        ? new Promise((_resolve, reject) => {
            rejectList = reject;
          })
        : original?.(command, args),
    );
    const fakeCore = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(fakeCore, `layout:${PROJECT_A.id}`);
    const explorer = await screen.findByTestId('explorer-view');
    await userEvent.click(within(explorer).getByRole('tab', { name: /árvore/i }));

    expect(await within(explorer).findByTestId('explorer-files-loading')).toBeInTheDocument();
    await act(async () => rejectList({ code: 'E_NOT_REGISTERED', path: PROJECT_A.rootPath }));
    const error = await within(explorer).findByTestId('explorer-files-error');
    expect(error).toHaveTextContent('Esta pasta não é um projeto cadastrado.');

    fake.invoke.mockImplementation((command: string, args?: Record<string, unknown>) =>
      original?.(command, args),
    );
    await userEvent.click(within(error).getByRole('button', { name: 'Tentar de novo' }));
    expect(await within(explorer).findByTestId('explorer-files-empty')).toHaveTextContent(
      'Nenhum arquivo',
    );

    act(() => useUiStore.getState().setActiveProjectId(null));
    const hint = await screen.findByTestId('explorer-empty-project');
    expect(within(hint).getByRole('button', { name: 'Abrir pasta…' })).toBeInTheDocument();
  });

  it('quick search and Ctrl+P "Ir para arquivo…" match without accents', async () => {
    await renderShell({ 'docs/Relatório de ação.md': '# R\n', 'src/main.ts': 'x\n' });
    const explorer = await screen.findByTestId('explorer-view');

    await userEvent.type(
      within(explorer).getByRole('searchbox', { name: 'Filtrar arquivos' }),
      'relatorio acao',
    );
    const results = await within(explorer).findByTestId('explorer-search-results');
    expect(within(results).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(results).getByRole('button'));
    expect(layout().editor.activeTabId).toBe('file:docs/Relatório de ação.md');

    pressCtrl('p');
    const dialog = await screen.findByRole('dialog', { name: /paleta/i });
    const input = within(dialog).getByPlaceholderText('Digite o nome ou o caminho do arquivo…');
    await userEvent.type(input, 'MAIN');
    await userEvent.keyboard('{Enter}');
    expect(layout().editor.activeTabId).toBe('file:src/main.ts');
    expect(screen.queryByRole('dialog', { name: /paleta/i })).not.toBeInTheDocument();

    // The commands palette lists "Ir para arquivo…", which switches to the file finder.
    pressCtrl('k');
    await userEvent.click(await screen.findByRole('option', { name: /ir para arquivo/i }));
    expect(useUiStore.getState().commandPaletteMode).toBe('files');
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
  });

  it('edit marks the tab dirty and Ctrl+S saves with the read hash', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    expect(view.state.doc.toString()).toBe('one\n');
    const readHash = fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.hash;

    type(view, 'two\n');
    expect(within(tabNamed(/a\.ts/)).getByTestId('tab-dirty')).toBeInTheDocument();
    expect(screen.getByTestId('file-viewer')).toHaveAttribute('data-dirty', 'true');

    pressCtrl('s');
    await waitFor(() =>
      expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\ntwo\n'),
    );
    expect(fs.calls('fs_write_file')).toEqual([
      {
        rootPath: PROJECT_A.rootPath,
        relPath: 'src/a.ts',
        content: 'one\ntwo\n',
        expectedHash: readHash,
      },
    ]);
    await waitFor(() => expect(screen.queryByTestId('tab-dirty')).not.toBeInTheDocument());
  });

  it('a conflict offers Recarregar do disco / Sobrescrever / Cancelar', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'mine\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'theirs\n');

    pressCtrl('s');
    let dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(view.state.doc.toString()).toBe('one\nmine\n');

    pressCtrl('s');
    dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sobrescrever' }));
    await waitFor(() =>
      expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\nmine\n'),
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    type(view, 'draft\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'newer\n');
    pressCtrl('s');
    dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Comparar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Fechar comparação' }));
    await userEvent.click(screen.getByRole('button', { name: 'Recarregar do disco' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Recarregar do disco' });
    expect(confirm).toHaveTextContent('descarta as alterações não salvas');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    const activeView = await editorOf('file:src/a.ts');
    expect(activeView.state.doc.toString()).toContain('draft');
    await userEvent.click(screen.getByRole('button', { name: 'Recarregar do disco' }));
    await userEvent.click(screen.getByRole('button', { name: 'Descartar e recarregar' }));
    await waitFor(() => expect(activeView.state.doc.toString()).toBe('newer\n'));
    expect(screen.queryByTestId('tab-dirty')).not.toBeInTheDocument();
  });

  it('Sobrescrever re-reads the current hash before writing', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'mine\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'theirs\n');
    const diskHash = fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.hash;

    pressCtrl('s');
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sobrescrever' }));
    await waitFor(() =>
      expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\nmine\n'),
    );
    expect(fs.calls('fs_write_file').at(-1)?.expectedHash).toBe(diskHash);
  });

  it('closing a dirty tab asks Salvar / Descartar / Cancelar', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n', 'src/b.ts': 'bee\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'edit\n');

    const close = () => userEvent.click(screen.getByRole('button', { name: /fechar a\.ts/i }));

    await close();
    let dialog = await screen.findByRole('alertdialog', { name: 'Salvar as alterações em a.ts?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(layout().editor.tabs.some((tab) => tab.id === 'file:src/a.ts')).toBe(true);

    await close();
    dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(layout().editor.tabs.some((tab) => tab.id === 'file:src/a.ts')).toBe(false),
    );
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/a.ts')?.content).toBe('one\nedit\n');

    // Ctrl+W goes through the same confirmation; Descartar closes without writing.
    act(() => layout().openTab(fileTab('src/b.ts')));
    type(await editorOf('file:src/b.ts'), 'lost\n');
    pressCtrl('w');
    dialog = await screen.findByRole('alertdialog', { name: 'Salvar as alterações em b.ts?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Descartar' }));
    expect(layout().editor.tabs.some((tab) => tab.id === 'file:src/b.ts')).toBe(false);
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/b.ts')?.content).toBe('bee\n');
    expect(useEditorBuffers.getState().buffers).toEqual({});
  });

  it('switching tabs keeps the editor instance; unsaved text survives the 8-tab unmount', async () => {
    const files: Record<string, string> = { 'src/a.ts': 'one\n' };
    for (let i = 1; i <= 9; i += 1) {
      files[`f${i}.ts`] = `f${i}\n`;
    }
    await renderShell(files);
    act(() => layout().openTab(fileTab('src/a.ts')));
    const view = await editorOf('file:src/a.ts');
    type(view, 'edited\n');

    act(() => layout().openTab(fileTab('f1.ts')));
    await editorOf('file:f1.ts');
    act(() => layout().activateTab('file:src/a.ts'));
    expect(await editorOf('file:src/a.ts')).toBe(view);
    expect(view.state.doc.toString()).toBe('one\nedited\n');

    // Nine more tabs push src/a.ts out of the 8 mounted ones; its buffer stays dirty.
    act(() => {
      for (let i = 1; i <= 9; i += 1) {
        layout().openTab(fileTab(`f${i}.ts`));
      }
    });
    expect(document.querySelector('[data-tab-panel="file:src/a.ts"]')).toBeNull();
    act(() => layout().activateTab('file:src/a.ts'));
    const remounted = await editorOf('file:src/a.ts');
    expect(remounted).not.toBe(view);
    expect(remounted.state.doc.toString()).toBe('one\nedited\n');
    expect(within(tabNamed(/^a\.ts/)).getByTestId('tab-dirty')).toBeInTheDocument();
  });

  it('the watcher reloads a clean tab silently and flags a dirty one', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n', 'src/b.ts': 'bee\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    const viewA = await editorOf('file:src/a.ts');
    act(() => layout().openTab(fileTab('src/b.ts')));
    const viewB = await editorOf('file:src/b.ts');
    type(viewB, 'mine\n');

    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'one\nexternal\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/b.ts', 'bee external\n');
    act(() => fs.emitChange(PROJECT_A.rootPath, ['src/a.ts', 'src/b.ts']));

    await waitFor(() => expect(viewA.state.doc.toString()).toBe('one\nexternal\n'));
    const banner = await within(panel('file:src/b.ts')).findByRole('alert');
    expect(banner).toHaveTextContent('O arquivo mudou no disco e há alterações não salvas aqui.');
    expect(viewB.state.doc.toString()).toBe('bee\nmine\n');
    expect(fs.calls('fs_watch_project').filter((call) => call.projectId)).toEqual([
      { rootPath: PROJECT_A.rootPath, projectId: PROJECT_A.id },
    ]);
  });

  async function dirtyAndChangedOnDisk() {
    ({ fs } = await renderShell({ 'src/b.ts': 'bee\n' }));
    act(() => layout().openTab(fileTab('src/b.ts')));
    const view = await editorOf('file:src/b.ts');
    type(view, 'mine\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/b.ts', 'bee external\n');
    act(() => fs.emitChange(PROJECT_A.rootPath, ['src/b.ts']));
    const banner = await within(panel('file:src/b.ts')).findByRole('alert');
    return { view, banner };
  }

  it('the disk-changed banner Sobrescrever goes through the conflict confirmation (I3)', async () => {
    const { view, banner } = await dirtyAndChangedOnDisk();
    const writesBefore = fs.calls('fs_write_file').length;

    await userEvent.click(within(banner).getByRole('button', { name: 'Sobrescrever' }));
    let dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    expect(fs.calls('fs_write_file')).toHaveLength(writesBefore);
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/b.ts')?.content).toBe('bee external\n');

    // Cancelar: nothing written, the banner is back.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    const again = await within(panel('file:src/b.ts')).findByRole('alert');
    expect(fs.files.get(PROJECT_A.rootPath)?.get('src/b.ts')?.content).toBe('bee external\n');

    await userEvent.click(within(again).getByRole('button', { name: 'Sobrescrever' }));
    dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sobrescrever' }));
    await waitFor(() =>
      expect(fs.files.get(PROJECT_A.rootPath)?.get('src/b.ts')?.content).toBe('bee\nmine\n'),
    );
    expect(view.state.doc.toString()).toBe('bee\nmine\n');
  });

  it('Comparar shows disk vs unsaved text side by side, read-only, and closes back to the editor (I3)', async () => {
    const { banner } = await dirtyAndChangedOnDisk();

    await userEvent.click(within(banner).getByRole('button', { name: 'Comparar' }));
    const compare = await within(panel('file:src/b.ts')).findByTestId('disk-compare');
    await waitFor(() => expect(compare.querySelectorAll('.cm-editor')).toHaveLength(2));
    const [disk, mine] = [...compare.querySelectorAll<HTMLElement>('.cm-editor')].map((node) =>
      EditorView.findFromDOM(node)?.state.doc.toString(),
    );
    expect(disk).toBe('bee external\n');
    expect(mine).toBe('bee\nmine\n');
    expect(compare).toHaveTextContent('No disco');
    expect(compare).toHaveTextContent('Suas alterações (não salvas)');
    expect(fs.calls('fs_write_file')).toHaveLength(0);

    await userEvent.click(within(compare).getByRole('button', { name: 'Fechar comparação' }));
    expect(within(panel('file:src/b.ts')).queryByTestId('disk-compare')).not.toBeInTheDocument();
    expect((await editorOf('file:src/b.ts')).state.doc.toString()).toBe('bee\nmine\n');
  });

  it('the save-conflict dialog also offers Comparar', async () => {
    ({ fs } = await renderShell({ 'src/a.ts': 'one\n' }));
    act(() => layout().openTab(fileTab('src/a.ts')));
    type(await editorOf('file:src/a.ts'), 'mine\n');
    fs.externalWrite(PROJECT_A.rootPath, 'src/a.ts', 'theirs\n');
    pressCtrl('s');
    const dialog = await screen.findByRole('alertdialog', { name: 'O arquivo mudou no disco' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Comparar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await within(panel('file:src/a.ts')).findByTestId('disk-compare')).toBeInTheDocument();
    // The banner keeps Recarregar / Sobrescrever reachable while comparing.
    const banner = within(panel('file:src/a.ts')).getByRole('alert');
    expect(within(banner).getByRole('button', { name: 'Sobrescrever' })).toBeInTheDocument();
  });
});

import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import {
  bufferKey,
  isDirty,
  openBuffer,
  setBufferContent,
  useEditorBuffers,
} from '../store/editorBuffers';
import { defaultLayout, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { FileTab } from '../views/explorer/FileTab';
import { fileTab } from '../views/explorer/tabs';
import { requestCloseTab, resolvePendingClose } from './closeTab';
import {
  deferred,
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  PROJECT_B,
  renderWithQuery,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const PATH = 'src/shared.ts';
const A = 'const project = "A";\n';
const B = 'const project = "B";\n';
const KEY_A = bufferKey(PROJECT_A.rootPath, PATH);
const KEY_B = bufferKey(PROJECT_B.rootPath, PATH);
const tab = fileTab(PATH);

function installFiles() {
  return installFakeFs({
    [PROJECT_A.rootPath]: { [PATH]: A, 'only-a.ts': '// only in A\n' },
    [PROJECT_B.rootPath]: { [PATH]: B, 'only-a.ts': '// exists in B too\n' },
  });
}

function editor() {
  const activePanel = document.querySelector('[data-tab-panel]:not([hidden])') ?? document;
  const element = activePanel.querySelector<HTMLElement>('.cm-editor');
  const view = element && EditorView.findFromDOM(element);
  if (!view) {
    throw new Error('No CodeMirror editor');
  }
  return view;
}

function append(text: string) {
  const view = editor();
  act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: text } }));
}

function select(id: string) {
  act(() => useUiStore.getState().setActiveProjectId(id));
}

describe('project isolation for file editing', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useEditorBuffers.getState().reset();
  });

  afterEach(() => {
    cleanup();
    setCoreTransport(null);
    setFsTransport(null);
  });

  it('binds a mounted editor to the root even when both documents have the same revision', async () => {
    installFiles();
    installFakeCore();
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    select(PROJECT_A.id);
    await openBuffer(PROJECT_A.rootPath, PATH);
    await openBuffer(PROJECT_B.rootPath, PATH);
    renderWithQuery(<FileTab tab={tab} />);
    await waitFor(() => expect(editor().state.doc.toString()).toBe(A));
    append('// unsaved in A\n');

    select(PROJECT_B.id);
    expect.soft(editor().state.doc.toString()).toBe(B);
    act(() => expect.soft(undo(editor())).toBe(false));
    append('// edit in B\n');
    expect(useEditorBuffers.getState().buffers[KEY_B]?.content).toBe(`${B}// edit in B\n`);
    act(() => {
      expect(undo(editor())).toBe(true);
    });
    expect(editor().state.doc.toString()).toBe(B);
    expect(isDirty(useEditorBuffers.getState().buffers[KEY_B])).toBe(false);

    select(PROJECT_A.id);
    expect(editor().state.doc.toString()).toBe(`${A}// unsaved in A\n`);
    expect(isDirty(useEditorBuffers.getState().buffers[KEY_A])).toBe(true);
  });

  it('keeps the tab and its newer text when the close save only wrote the earlier edit', async () => {
    const write = deferred<void>();
    const fs = installFakeFs({ [PROJECT_A.rootPath]: { [PATH]: A } }, () => write.promise);
    select(PROJECT_A.id);
    const layout = defaultLayout();
    layout.editor = { tabs: [...layout.editor.tabs, tab], activeTabId: tab.id };
    useLayoutStore.getState().applyLayout(layout, PROJECT_A.id);
    await openBuffer(PROJECT_A.rootPath, PATH);
    setBufferContent(KEY_A, `${A}// before saving\n`);
    requestCloseTab(tab.id, PROJECT_A.rootPath);
    const closing = resolvePendingClose('save');
    expect(fs.calls('fs_write_file')).toHaveLength(1);
    setBufferContent(KEY_A, `${A}// before saving\n// edited during save\n`);
    write.resolve();
    await closing;

    expect(fs.files.get(PROJECT_A.rootPath)?.get(PATH)?.content).toBe(`${A}// before saving\n`);
    expect.soft(useLayoutStore.getState().editor.activeTabId).toBe(tab.id);
    expect(useEditorBuffers.getState().buffers[KEY_A]?.content).toBe(
      `${A}// before saving\n// edited during save\n`,
    );
  });

  it('never closes the new project’s same-path tab when the previous project finishes saving', async () => {
    const write = deferred<void>();
    const fs = installFakeFs({ [PROJECT_A.rootPath]: { [PATH]: A } }, () => write.promise);
    const layout = defaultLayout();
    layout.editor = { tabs: [...layout.editor.tabs, tab], activeTabId: tab.id };
    select(PROJECT_A.id);
    useLayoutStore.getState().applyLayout(layout, PROJECT_A.id);
    await openBuffer(PROJECT_A.rootPath, PATH);
    setBufferContent(KEY_A, `${A}// save in A\n`);
    requestCloseTab(tab.id, PROJECT_A.rootPath);
    const closing = resolvePendingClose('save');

    select(PROJECT_B.id);
    useLayoutStore.getState().applyLayout(layout, PROJECT_B.id);
    write.resolve();
    await closing;

    expect(useLayoutStore.getState().editor.activeTabId).toBe(tab.id);
    expect(useEditorBuffers.getState().buffers[KEY_A]?.base).toBe(`${A}// save in A\n`);
    expect(fs.calls('fs_write_file')).toEqual([
      expect.objectContaining({ rootPath: PROJECT_A.rootPath, relPath: PATH }),
    ]);
  });

  it('keeps the old tabs and Ctrl+S away from the new root while its layout loads', async () => {
    const fs = installFiles();
    const first = defaultLayout();
    first.editor = { tabs: [...first.editor.tabs, tab, fileTab('only-a.ts')], activeTabId: tab.id };
    const second = defaultLayout();
    second.editor = { tabs: [...second.editor.tabs, tab], activeTabId: tab.id };
    let resolveLayout: (value: unknown) => void = () => {};
    const incoming = new Promise((resolve) => {
      resolveLayout = resolve;
    });
    installFakeCore({
      handlers: {
        'settings.get': ({ key }) => {
          if (key === 'active_project_id') return PROJECT_A.id;
          if (key === `layout:${PROJECT_A.id}`) return first;
          if (key === `layout:${PROJECT_B.id}`) return incoming;
          return null;
        },
      },
    });
    await openBuffer(PROJECT_B.rootPath, PATH);
    setBufferContent(KEY_B, `${B}// already unsaved in B\n`);
    renderWithQuery(<WorkspaceShell />);
    await waitFor(() => expect(editor().state.doc.toString()).toBe(A), { timeout: 4000 });
    append('// unsaved in A\n');

    select(PROJECT_B.id);
    expect.soft(screen.queryByRole('tab', { name: 'only-a.ts' })).toBeNull();
    expect.soft(screen.queryAllByTestId('file-editor')).toHaveLength(0);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(fs.calls('fs_write_file')).toEqual([]);
    expect(fs.calls('fs_read_file')).not.toContainEqual(
      expect.objectContaining({ rootPath: PROJECT_B.rootPath, relPath: 'only-a.ts' }),
    );

    act(() => setBufferContent(KEY_B, B));
    await act(async () => resolveLayout(second));
    await waitFor(() => expect(editor().state.doc.toString()).toBe(B), { timeout: 4000 });
    append('// save in B\n');
    const expectedHash = fs.files.get(PROJECT_B.rootPath)?.get(PATH)?.hash;
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(fs.files.get(PROJECT_B.rootPath)?.get(PATH)?.content).toBe(`${B}// save in B\n`);
    });
    expect(fs.calls('fs_write_file')).toEqual([
      expect.objectContaining({ rootPath: PROJECT_B.rootPath, relPath: PATH, expectedHash }),
    ]);
    expect(fs.files.get(PROJECT_A.rootPath)?.get(PATH)?.content).toBe(A);

    select(PROJECT_A.id);
    await waitFor(() => expect(editor().state.doc.toString()).toBe(`${A}// unsaved in A\n`));
    expect(isDirty(useEditorBuffers.getState().buffers[KEY_A])).toBe(true);
  });
});

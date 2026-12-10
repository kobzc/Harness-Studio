import { EditorView } from '@codemirror/view';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppCloseEvent, setAppWindowTransport } from '../lib/appWindow';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import { setWindowControlsTransport } from '../lib/windowControls';
import { useEditorBuffers } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { LAYOUT_CONTROLS_STORAGE_KEY, useUiStore } from '../store/ui';
import { fileTab } from '../views/explorer/tabs';
import {
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';
import '../views/explorer/FileTab';

/**
 * One fake Tauri window behind both transports: the caption buttons (`windowControls`) and the
 * close guard (`appWindow`). Like Tauri, `close()` emits close-requested, awaits the guard and
 * destroys the window only when the guard did not prevent it.
 */
function installFakeWindow() {
  let closeHandler: ((event: AppCloseEvent) => Promise<void> | void) | null = null;
  const resizeHandlers = new Set<() => void>();
  const state = { maximized: false, fullscreen: false, destroyed: false };
  const resized = () => {
    for (const handler of resizeHandlers) {
      handler();
    }
  };
  const destroy = vi.fn(async () => {
    state.destroyed = true;
  });
  const close = vi.fn(async () => {
    let prevented = false;
    await closeHandler?.({
      preventDefault: () => {
        prevented = true;
      },
    });
    if (!prevented) {
      await destroy();
    }
  });
  const minimize = vi.fn(async () => undefined);
  const toggleMaximize = vi.fn(async () => {
    state.maximized = !state.maximized;
    resized();
  });
  const setFullscreen = vi.fn(async (enabled: boolean) => {
    state.fullscreen = enabled;
    resized();
  });
  setAppWindowTransport({
    onCloseRequested: async (handler) => {
      closeHandler = handler;
      return () => {
        closeHandler = null;
      };
    },
    destroy,
    isFullscreen: async () => state.fullscreen,
    setFullscreen,
  });
  setWindowControlsTransport({
    minimize,
    toggleMaximize,
    close,
    isMaximized: async () => state.maximized,
    isFullscreen: async () => state.fullscreen,
    setFullscreen,
    onResized: async (handler) => {
      resizeHandlers.add(handler);
      return () => resizeHandlers.delete(handler);
    },
  });
  return {
    state,
    destroy,
    close,
    minimize,
    toggleMaximize,
    setFullscreen,
    listening: () => closeHandler !== null,
  };
}

async function renderShell() {
  installFakeFs({ [PROJECT_A.rootPath]: { 'src/a.ts': 'one\n' } });
  const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
  const win = installFakeWindow();
  renderWithQuery(<WorkspaceShell />);
  await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
  await waitFor(() => expect(win.listening()).toBe(true));
  return { core, win, user: userEvent.setup() };
}

describe('integrated title bar', () => {
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_CONTROLS_STORAGE_KEY);
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useEditorBuffers.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
    setAppWindowTransport(null);
    setWindowControlsTransport(null);
  });

  it('is one bar: brand and orbs left, search centre, window controls right; a native drag region', async () => {
    await renderShell();
    const top = screen.getByTestId('workspace-topbar');
    expect(top).toHaveAttribute('data-tauri-drag-region', 'deep');
    const [left, centre, right] = Array.from(top.children) as HTMLElement[];

    expect(
      within(left as HTMLElement).getByRole('button', { name: /abrir o dispatcher/i }),
    ).toBeVisible();
    expect(
      within(left as HTMLElement).getByRole('group', { name: 'Indicadores de cota' }),
    ).toBeVisible();
    expect(
      within(centre as HTMLElement).getByRole('button', { name: /buscar arquivos/i }),
    ).toBeVisible();
    const controls = within(right as HTMLElement).getByRole('group', {
      name: 'Controles da janela',
    });
    expect(
      within(controls)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Minimizar', 'Maximizar', 'Fechar']);

    // Search sits between two equal side columns, so it stays at the window's centre.
    const columns = top.style.gridTemplateColumns.split(/\s(?=minmax)/);
    expect(columns).toHaveLength(3);
    expect(columns[0]).toBe(columns[2]);

    // No separate caption strip repeats the app name, and the footer does not repeat the orbs.
    expect(document.querySelectorAll('.hs-brand-name')).toHaveLength(1);
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).queryByRole('group', { name: 'Indicadores de cota' })).toBeNull();
    // Layout controls start collapsed out of the bar.
    expect(within(top).queryByRole('group', { name: 'Layout' })).toBeNull();
  });

  it('minimizes, maximizes/restores and leaves F11 full screen from the caption buttons', async () => {
    const { win, user } = await renderShell();
    const controls = screen.getByRole('group', { name: 'Controles da janela' });

    await user.click(within(controls).getByRole('button', { name: 'Minimizar' }));
    expect(win.minimize).toHaveBeenCalledTimes(1);

    await user.click(within(controls).getByRole('button', { name: 'Maximizar' }));
    expect(win.toggleMaximize).toHaveBeenCalledTimes(1);
    await user.click(await within(controls).findByRole('button', { name: 'Restaurar' }));
    expect(win.toggleMaximize).toHaveBeenCalledTimes(2);
    expect(await within(controls).findByRole('button', { name: 'Maximizar' })).toBeVisible();

    // F11 (shortcut) enters full screen; the same button then leaves it.
    await user.keyboard('{F11}');
    const exit = await within(controls).findByRole('button', { name: 'Sair da tela cheia (F11)' });
    await user.click(exit);
    expect(win.setFullscreen).toHaveBeenLastCalledWith(false);
    expect(await within(controls).findByRole('button', { name: 'Maximizar' })).toBeVisible();
  });

  it('the close button goes through the unsaved-edits guard', async () => {
    const { win, user } = await renderShell();
    act(() => useLayoutStore.getState().openTab(fileTab('src/a.ts')));
    const node = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-tab-panel="file:src/a.ts"] .cm-editor',
      );
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    const view = EditorView.findFromDOM(node) as EditorView;
    act(() => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: 'two\n' } });
    });

    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Fechar com 1 arquivo não salvo?',
    });
    expect(win.destroy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(win.state.destroyed).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Descartar' }),
    );
    await waitFor(() => expect(win.destroy).toHaveBeenCalledTimes(1));
  });

  it('shows the layout group in the bar when the preference asks for it, and remembers it', async () => {
    const { user } = await renderShell();
    await user.click(screen.getByRole('button', { name: 'Configurações' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Mostrar na barra superior' }));

    const top = screen.getByTestId('workspace-topbar');
    const group = within(top).getByRole('group', { name: 'Layout' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Mostrar barra lateral (Ctrl+B)',
      'Encaixar o Dispatcher no painel inferior',
      'Mostrar Agent Dock (Ctrl+J)',
    ]);
    expect(localStorage.getItem(LAYOUT_CONTROLS_STORAGE_KEY)).toBe('true');
    // The gear is a plain Settings button again: one click opens Settings.
    expect(screen.queryByTestId('layout-flyout')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Configurações' }));
    expect(screen.getByRole('tab', { name: 'Configurações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // The same preference is in Settings.
    expect(screen.getByRole('radio', { name: 'Na barra superior' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Recolhidos acima da engrenagem' }));
    expect(within(top).queryByRole('group', { name: 'Layout' })).toBeNull();
    expect(localStorage.getItem(LAYOUT_CONTROLS_STORAGE_KEY)).toBe('false');
  });

  it('outside Tauri (browser preview) there are no caption buttons', async () => {
    installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);
    expect(screen.queryByRole('group', { name: 'Controles da janela' })).toBeNull();
  });
});

import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { installFakeCore, PROJECT_B, renderWithQuery } from '../workspace/test-utils';
import { CommandPalette } from './CommandPalette';

const layout = () => useLayoutStore.getState();

describe('CommandPalette', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('opens workspace tabs from commands and closes itself', async () => {
    installFakeCore();
    const user = userEvent.setup();
    useUiStore.getState().setCommandPaletteOpen(true);
    renderWithQuery(<CommandPalette />);

    await user.type(screen.getByPlaceholderText(/buscar comandos/i), 'Routing');
    await user.click(screen.getByRole('option', { name: /abrir routing/i }));
    expect(layout().editor.activeTabId).toBe('routing');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);

    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    await user.click(await screen.findByRole('option', { name: /abrir tarefas e relatórios/i }));
    expect(layout().editor.tabs.find((tab) => tab.id === 'report')?.kind).toBe('report');
  });

  it('moves the Dispatcher to the dock and back', async () => {
    installFakeCore();
    const user = userEvent.setup();
    useUiStore.getState().setCommandPaletteOpen(true);
    renderWithQuery(<CommandPalette />);

    await user.click(screen.getByRole('option', { name: /mover o dispatcher para o agent dock/i }));
    expect(layout().dispatcherLocation).toBe('dock');

    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    await user.click(await screen.findByRole('option', { name: /devolver o dispatcher às abas/i }));
    expect(layout().dispatcherLocation).toBe('tab');
  });

  it('labels Prompt Lab as unavailable in this phase and keeps it disabled', async () => {
    installFakeCore();
    useUiStore.getState().setCommandPaletteOpen(true);
    renderWithQuery(<CommandPalette />);
    const item = screen.getByRole('option', {
      name: /prompt lab · indisponível nesta fase · v0\.2/i,
    });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });

  it('switches the active project through projects.setActive', async () => {
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    const core = installFakeCore();
    const user = userEvent.setup();
    useUiStore.getState().setCommandPaletteOpen(true);
    renderWithQuery(<CommandPalette />);

    await user.click(await screen.findByRole('option', { name: new RegExp(PROJECT_B.name) }));
    expect(useUiStore.getState().activeProjectId).toBe(PROJECT_B.id);
    await waitFor(() => expect(core.calls('projects.setActive')).toEqual([{ id: PROJECT_B.id }]));
  });

  it('closes when pressing Escape', async () => {
    installFakeCore();
    const user = userEvent.setup();
    useUiStore.getState().setCommandPaletteOpen(true);
    renderWithQuery(<CommandPalette />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });
});

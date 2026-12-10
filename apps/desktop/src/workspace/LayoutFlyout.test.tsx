import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { LAYOUT_CONTROLS_STORAGE_KEY, useUiStore } from '../store/ui';
import { installFakeCore, PROJECT_A, renderWithQuery, waitForLayoutLoad } from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const layout = () => useLayoutStore.getState();
const gear = () =>
  within(screen.getByRole('navigation', { name: 'Atividades' })).getByRole('button', {
    name: 'Configurações',
  });

async function renderShell() {
  const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
  renderWithQuery(<WorkspaceShell />);
  await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
  return { core, user: userEvent.setup() };
}

describe('layout controls collapsed above the Activity Bar gear', () => {
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_CONTROLS_STORAGE_KEY);
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });
  afterEach(() => setCoreTransport(null));

  it('opens on hover and closes when the pointer leaves', async () => {
    await renderShell();
    expect(gear()).toHaveAttribute('aria-haspopup', 'menu');
    expect(gear()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.pointerEnter(gear().parentElement as HTMLElement);
    const menu = await screen.findByRole('menu', { name: 'Controles de layout' });
    expect(gear()).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(menu)
        .getAllByRole('menuitemcheckbox')
        .map((item) => [item.textContent, item.getAttribute('aria-checked')]),
    ).toEqual([
      ['Mostrar barra lateral (Ctrl+B)', 'true'],
      ['Encaixar o Dispatcher no painel inferior', 'false'],
      ['Mostrar Agent Dock (Ctrl+J)', 'true'],
      ['Mostrar na barra superior', 'false'],
    ]);

    fireEvent.pointerLeave(gear().parentElement as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('a click pins it open; the toggles act and the gear still reaches Settings', async () => {
    const { user } = await renderShell();
    await user.click(gear());
    const menu = screen.getByRole('menu', { name: 'Controles de layout' });

    await user.click(within(menu).getByRole('menuitemcheckbox', { name: /barra lateral/ }));
    expect(layout().sidebar.visible).toBe(false);
    // Toggles keep the menu open so several panels can be changed in a row.
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: /Agent Dock/ }));
    expect(layout().dock.visible).toBe(false);
    expect(within(menu).getByRole('menuitemcheckbox', { name: /Agent Dock/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    await user.click(within(menu).getByRole('menuitem', { name: 'Abrir Configurações' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Configurações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('works from the keyboard: Enter/ArrowUp open, arrows move, Escape returns to the gear', async () => {
    const { user } = await renderShell();
    act(() => gear().focus());

    await user.keyboard('{Enter}');
    const menu = screen.getByRole('menu');
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();
    await user.keyboard('{End}');
    expect(items.at(-1)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();

    // Space on a focused item toggles it (here: the bottom panel takes the Dispatcher).
    await user.keyboard('{ArrowDown}{ }');
    expect(layout().dispatcherLocation).toBe('panel');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(gear()).toHaveFocus();

    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menu').querySelector('[role^="menuitem"]')).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a pinned menu closes on a click elsewhere', async () => {
    const { user } = await renderShell();
    await user.click(gear());
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('contentinfo'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

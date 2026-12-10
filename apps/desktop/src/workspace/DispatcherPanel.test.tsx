import type { ChatAnswer } from '@hs/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import {
  DEFAULT_PANEL_HEIGHT,
  PANEL_HEIGHT_BOUNDS,
  sanitizeLayout,
  useLayoutStore,
} from '../store/layout';
import { LAYOUT_CONTROLS_STORAGE_KEY, useUiStore } from '../store/ui';
import { installFakeCore, PROJECT_A, renderWithQuery, waitForLayoutLoad } from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const ANSWER = {
  intent: 'changes',
  title: 'Mudanças no repositório',
  asOf: '2026-12-06T20:30:00.000Z',
  sources: ['git.status'],
  blocks: [{ kind: 'text', data: { tone: 'neutral', text: 'Nada mudou.' } }],
  suggestions: [],
} as unknown as ChatAnswer;

const layout = () => useLayoutStore.getState();

async function renderShell() {
  const core = installFakeCore({
    settings: { active_project_id: PROJECT_A.id },
    handlers: { 'chat.ask': () => ANSWER },
  });
  renderWithQuery(<WorkspaceShell />);
  await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
  return { core, user: userEvent.setup() };
}

describe('Dispatcher in the bottom panel', () => {
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_CONTROLS_STORAGE_KEY);
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });
  afterEach(() => setCoreTransport(null));

  it('keeps conversation, draft and mode across centre → panel → dock → centre', async () => {
    const { core, user } = await renderShell();
    const tabSlot = screen.getByTestId('dispatcher-slot-tab');
    const composer = await within(tabSlot).findByRole('textbox');
    await user.type(composer, 'o que mudou?');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByText('Mudanças no repositório')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Orquestrador' }));
    await user.type(within(tabSlot).getByRole('textbox'), 'rascunho pela metade');
    const draftNode = within(tabSlot).getByRole('textbox');

    act(() => layout().moveDispatcher('panel'));
    const panel = screen.getByTestId('dispatcher-panel');
    const panelSlot = within(panel).getByTestId('dispatcher-slot-panel');
    expect(within(panelSlot).getByText('Mudanças no repositório')).toBeInTheDocument();
    // Same DOM node, same draft: the instance moved, it was not re-created.
    expect(within(panelSlot).getByRole('textbox')).toBe(draftNode);
    expect(draftNode).toHaveValue('rascunho pela metade');
    expect(within(panelSlot).getByRole('radio', { name: 'Orquestrador' })).toBeChecked();
    // The Dispatcher tab left the editor; the editor area stays visible above the panel.
    expect(screen.queryByRole('tab', { name: 'Dispatcher' })).toBeNull();

    await user.click(
      within(panel).getByRole('button', { name: 'Mover o Dispatcher para o Agent Dock' }),
    );
    expect(screen.queryByTestId('dispatcher-panel')).toBeNull();
    const dockSlot = screen.getByTestId('dispatcher-slot-dock');
    expect(within(dockSlot).getByRole('textbox')).toHaveValue('rascunho pela metade');

    act(() => layout().moveDispatcher('panel'));
    await user.click(
      within(screen.getByTestId('dispatcher-panel')).getByRole('button', {
        name: 'Devolver o Dispatcher ao centro',
      }),
    );
    expect(screen.getByRole('tab', { name: 'Dispatcher' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(screen.getByTestId('dispatcher-slot-tab')).getByRole('textbox')).toHaveValue(
      'rascunho pela metade',
    );
    expect(core.calls('chat.ask')).toHaveLength(1);
  });

  it('resizes by keyboard, restores the default on double-click, maximizes and collapses', async () => {
    const { user } = await renderShell();
    act(() => layout().moveDispatcher('panel'));
    const separator = screen.getByRole('separator', { name: 'Redimensionar painel inferior' });
    expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
    expect(screen.getByTestId('dispatcher-panel').style.height).toBe(`${DEFAULT_PANEL_HEIGHT}px`);

    act(() => separator.focus());
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(layout().panel.height).toBe(DEFAULT_PANEL_HEIGHT + 32);
    await user.keyboard('{ArrowDown}');
    expect(layout().panel.height).toBe(DEFAULT_PANEL_HEIGHT + 16);
    fireEvent.doubleClick(separator);
    expect(layout().panel.height).toBe(DEFAULT_PANEL_HEIGHT);

    const panel = screen.getByTestId('dispatcher-panel');
    await user.click(within(panel).getByRole('button', { name: 'Maximizar painel' }));
    expect(layout().panel.maximized).toBe(true);
    // The editor stays mounted (hidden) while the panel fills the column.
    expect(screen.getByText('Nenhuma aba aberta')).not.toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'Restaurar altura do painel' }));
    expect(screen.getByText('Nenhuma aba aberta')).toBeVisible();

    await user.click(within(panel).getByRole('button', { name: 'Recolher painel (Ctrl+J)' }));
    expect(screen.queryByTestId('dispatcher-panel')).toBeNull();
    expect(layout().dispatcherLocation).toBe('panel');
    // The footer mode button (and the brand) bring the Dispatcher back.
    await user.click(
      within(screen.getByRole('contentinfo')).getByRole('button', { name: /^Modo do Dispatcher/ }),
    );
    expect(screen.getByTestId('dispatcher-panel')).toBeInTheDocument();
  });

  it('Ctrl+J toggles the panel while the Dispatcher lives there, otherwise the Agent Dock', async () => {
    await renderShell();
    const body = document.body;
    fireEvent.keyDown(body, { key: 'j', ctrlKey: true });
    expect(layout().dock.visible).toBe(false);
    fireEvent.keyDown(body, { key: 'j', ctrlKey: true });
    expect(layout().dock.visible).toBe(true);

    act(() => layout().moveDispatcher('panel'));
    fireEvent.keyDown(body, { key: 'j', ctrlKey: true });
    expect(layout().panel.visible).toBe(false);
    expect(layout().dock.visible).toBe(true);
    fireEvent.keyDown(body, { key: 'j', ctrlKey: true });
    expect(screen.getByTestId('dispatcher-panel')).toBeInTheDocument();
  });

  it('persists the panel position and height with the project layout', async () => {
    const { core } = await renderShell();
    act(() => {
      layout().moveDispatcher('panel');
      layout().setPanelHeight(420);
    });
    await waitFor(
      () =>
        expect(core.settings.get(`layout:${PROJECT_A.id}`)).toMatchObject({
          dispatcherLocation: 'panel',
          panel: { visible: true, height: 420, maximized: false },
        }),
      { timeout: 2000 },
    );
  });

  it('sanitizes stored panel layouts', () => {
    const stored = sanitizeLayout({
      dispatcherLocation: 'panel',
      panel: { visible: false, height: 99999, maximized: 'yes' },
      editor: { tabs: [{ id: 'dispatcher', kind: 'dispatcher', title: 'dispatcher' }] },
    });
    expect(stored.dispatcherLocation).toBe('panel');
    expect(stored.panel).toEqual({
      visible: false,
      height: PANEL_HEIGHT_BOUNDS.max,
      maximized: false,
    });
    // The Dispatcher tab only exists while it lives in the tabs.
    expect(stored.editor.tabs).toEqual([]);
    expect(sanitizeLayout({ dispatcherLocation: 'floating' }).dispatcherLocation).toBe('tab');
    expect(sanitizeLayout({}).panel).toEqual({
      visible: true,
      height: DEFAULT_PANEL_HEIGHT,
      maximized: false,
    });
  });
});

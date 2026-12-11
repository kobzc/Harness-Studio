import type { ChatAnswer } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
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

describe('Dispatcher in the workspace shell (modes and dock)', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });
  afterEach(() => setCoreTransport(null));

  it('keeps the conversation (and the single chat.ask) when the Dispatcher moves to the Dock and back', async () => {
    const core = installFakeCore({
      settings: { active_project_id: PROJECT_A.id },
      handlers: { 'chat.ask': () => ANSWER },
    });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

    const tabSlot = screen.getByTestId('dispatcher-slot-tab');
    await user.type(await within(tabSlot).findByRole('textbox'), 'o que mudou?');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByText('Mudanças no repositório')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Encaixar o Dispatcher aqui' }));
    const dockSlot = screen.getByTestId('dispatcher-slot-dock');
    expect(within(dockSlot).getByText('Mudanças no repositório')).toBeInTheDocument();
    // The docked Dispatcher is the pane the layout slice now lists, next to the honest empty state.
    expect(screen.getByTestId('dock-pane-dispatcher')).toBeInTheDocument();
    expect(
      screen.getByText('As sessões iniciadas no Dispatcher aparecem aqui.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Devolver o Dispatcher às abas' }));
    expect(
      within(screen.getByTestId('dispatcher-slot-tab')).getByText('Mudanças no repositório'),
    ).toBeInTheDocument();
    expect(core.calls('chat.ask')).toHaveLength(1);
  });

  it('the footer mode indicator follows the selected mode', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

    const footer = screen.getByRole('contentinfo');
    const modeButton = () => within(footer).getByRole('button', { name: /^Modo do Dispatcher/ });
    expect(modeButton()).toHaveTextContent('Zero-Cota');

    await user.click(await screen.findByRole('radio', { name: 'Direto' }));
    expect(modeButton()).toHaveTextContent('Direto');
    await user.click(screen.getByRole('radio', { name: 'Orquestrador' }));
    expect(modeButton()).toHaveTextContent('Orquestrador');
    await user.click(screen.getByRole('radio', { name: 'Zero-Cota' }));
    expect(modeButton()).toHaveTextContent('Zero-Cota');
    expect(core.calls('chat.ask')).toEqual([]);
  });

  it('persists the selected mode with the layout of the project', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    await user.click(await screen.findByRole('radio', { name: 'Orquestrador' }));
    await waitFor(() => {
      const saved = core.settings.get(`layout:${PROJECT_A.id}`) as { dispatcherMode?: string };
      expect(saved?.dispatcherMode).toBe('orchestrator');
    });
  });

  it('shows the Dispatcher pane and the empty state in the dock when docked, with no session pane', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    act(() => useLayoutStore.getState().moveDispatcher('dock'));
    expect(screen.getAllByTestId(/^dock-pane-(?!body)/)).toHaveLength(1);
    expect(useLayoutStore.getState().dockPanes.filter((p) => p.kind === 'session')).toEqual([]);
  });
});

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QuotaOrbs } from '../../indicators/QuotaOrbs';
import { setCoreTransport } from '../../lib/core';
import { DISPATCHER_PANE_ID, useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { type FakeCore, installFakeCore, renderWithQuery } from '../test-utils';
import { AgentDock } from './AgentDock';

const layout = () => useLayoutStore.getState();
let core: FakeCore;

/** Test-only fixture: the production app never creates a session pane in this phase. */
function openSession(id: string, provider: 'codex' | 'claude' | 'antigravity') {
  act(() => layout().addSessionPane({ id, provider }));
}

const pane = (id: string) => screen.getByTestId(`dock-pane-${id}`);
const paneIds = () =>
  screen
    .queryAllByTestId(/^dock-pane-/)
    .map((element) => element.getAttribute('data-testid')?.replace('dock-pane-', ''));

function setup(ui = <AgentDock />) {
  layout().reset();
  useUiStore.getState().reset();
  useUiStore.getState().setLocale('pt-BR');
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  core = installFakeCore();
  return renderWithQuery(ui);
}

afterEach(() => setCoreTransport(null));

describe('Agent Dock: honest empty state', () => {
  it('with no panes shows only the v0.2 empty state (no fake session)', () => {
    setup();
    expect(screen.getByText('As sessões dos agentes chegam na v0.2')).toBeInTheDocument();
    expect(paneIds()).toEqual([]);
    expect(screen.queryByRole('separator')).toBeNull();
  });

  it('with the Dispatcher docked shows its pane plus the empty state', () => {
    setup();
    act(() => layout().moveDispatcher('dock'));
    expect(paneIds()).toEqual([DISPATCHER_PANE_ID]);
    expect(
      within(pane(DISPATCHER_PANE_ID)).getByTestId('dispatcher-slot-dock'),
    ).toBeInTheDocument();
    expect(screen.getByText('As sessões dos agentes chegam na v0.2')).toBeInTheDocument();
  });

  it('the Dispatcher pane cannot be closed from its menu', async () => {
    const user = userEvent.setup();
    setup();
    act(() => layout().moveDispatcher('dock'));
    await user.click(
      within(pane(DISPATCHER_PANE_ID)).getByRole('button', { name: 'Mais ações do painel' }),
    );
    expect(screen.queryByRole('menuitem', { name: 'Fechar painel' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Mover para cima/ })).toBeInTheDocument();
  });
});

describe('Agent Dock: session pane header (test-only pane)', () => {
  beforeEach(() => {});

  it('shows the harness title, its quota orb and a context ring that reads "sem leitura"', async () => {
    setup();
    openSession('s1', 'claude');
    const header = within(pane('s1'));
    expect(header.getByText('Claude Code')).toBeInTheDocument();
    expect(await header.findByTestId('quota-orb-claude')).toBeInTheDocument();
    const ring = header.getByTestId('context-ring');
    expect(ring).toHaveAttribute('data-context-state', 'no_reading');
    expect(ring).toHaveTextContent('sem leitura');
    expect(pane('s1').querySelector('[data-harness="claude"]')).not.toBeNull();
  });

  it('collapses and expands, hiding the body but keeping the header', async () => {
    const user = userEvent.setup();
    setup();
    openSession('s1', 'codex');
    const body = () => within(pane('s1')).getByTestId('pane-body');
    expect(body()).toBeVisible();
    await user.click(within(pane('s1')).getByRole('button', { name: 'Recolher painel' }));
    expect(layout().dockPanes[0]?.collapsed).toBe(true);
    expect(body()).not.toBeVisible();
    const toggle = within(pane('s1')).getByRole('button', { name: 'Expandir painel' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(body()).toBeVisible();
  });

  it('maximizes one pane (the others are hidden but stay mounted) and restores', async () => {
    const user = userEvent.setup();
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    await user.click(within(pane('s2')).getByRole('button', { name: 'Maximizar no dock' }));
    expect(layout().maximizedPaneId).toBe('s2');
    expect(pane('s1').closest('[hidden]')).not.toBeNull();
    expect(pane('s2').closest('[hidden]')).toBeNull();
    await user.click(within(pane('s2')).getByRole('button', { name: 'Restaurar tamanho' }));
    expect(layout().maximizedPaneId).toBeNull();
    expect(pane('s1').closest('[hidden]')).toBeNull();
  });

  it('closing a pane only hides it and says it does not interrupt the session', async () => {
    const user = userEvent.setup();
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    const callsBefore = core.invoke.mock.calls.length;
    await user.click(within(pane('s1')).getByRole('button', { name: 'Mais ações do painel' }));
    expect(screen.getByText('Fechar o painel não interrompe a sessão.')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Fechar painel' }));
    expect(paneIds()).toEqual(['s2']);
    expect(layout().dockPanes.map((p) => [p.id, p.hidden])).toEqual([
      ['s1', true],
      ['s2', false],
    ]);
    // Only a view change: the only core traffic allowed is persisting the layout, never a session call.
    const methodsSince = core.invoke.mock.calls
      .slice(callsBefore)
      .filter(([command]) => command === 'core_call')
      .map(([, args]) => String((args as { method?: unknown } | undefined)?.method));
    expect(methodsSince.filter((method) => method !== 'settings.set')).toEqual([]);
  });

  it('shows at most 3 session panes: a 4th hides the oldest visible', () => {
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'codex');
    openSession('s3', 'claude');
    openSession('s4', 'antigravity');
    expect(paneIds()).toEqual(['s2', 's3', 's4']);
  });

  it('puts a separator with a minimum-height splitter between two expanded panes', () => {
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    const separators = screen.getAllByRole('separator', { name: 'Redimensionar painéis' });
    expect(separators).toHaveLength(1);
    expect(separators[0]).toHaveAttribute('aria-orientation', 'horizontal');
    expect(separators[0]).toHaveAttribute('tabindex', '0');
  });
});

describe('Agent Dock: reordering', () => {
  it('Alt+ArrowUp / Alt+ArrowDown on a pane header move it and keep the focus on its handle', async () => {
    const user = userEvent.setup();
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    openSession('s3', 'antigravity');
    const handle = within(pane('s3')).getByRole('button', { name: 'Arraste para reorganizar' });
    handle.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(paneIds()).toEqual(['s1', 's3', 's2']);
    expect(document.activeElement).toBe(
      within(pane('s3')).getByRole('button', { name: 'Arraste para reorganizar' }),
    );
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(paneIds()).toEqual(['s1', 's2', 's3']);
  });

  it('the pane menu has Mover para cima / baixo (disabled at the edges)', async () => {
    const user = userEvent.setup();
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    await user.click(within(pane('s1')).getByRole('button', { name: 'Mais ações do painel' }));
    expect(screen.getByRole('menuitem', { name: /Mover para cima/ })).toBeDisabled();
    await user.click(screen.getByRole('menuitem', { name: /Mover para baixo/ }));
    expect(paneIds()).toEqual(['s2', 's1']);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('dragging a handle onto another pane reorders', () => {
    setup();
    openSession('s1', 'codex');
    openSession('s2', 'claude');
    const store = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => store.set(type, value),
      getData: (type: string) => store.get(type) ?? '',
      types: ['text/x-hs-pane'],
      effectAllowed: 'move',
      dropEffect: 'move',
    };
    fireEvent.dragStart(
      within(pane('s2')).getByRole('button', { name: 'Arraste para reorganizar' }),
      {
        dataTransfer,
      },
    );
    fireEvent.dragOver(pane('s1'), { dataTransfer });
    fireEvent.drop(pane('s1'), { dataTransfer });
    expect(paneIds()).toEqual(['s2', 's1']);
  });
});

describe('Quota placement wiring', () => {
  const orbs = () => screen.getByRole('group', { name: 'Indicadores de cota' });

  it('keeps every orb at the top when there is no session pane (production state)', async () => {
    setup(
      <>
        <QuotaOrbs />
        <AgentDock />
      </>,
    );
    act(() => layout().moveDispatcher('dock'));
    for (const provider of ['codex', 'antigravity', 'claude']) {
      expect(within(orbs()).getByTestId(`quota-orb-${provider}`)).not.toHaveAttribute(
        'data-orb-state',
        'ghost',
      );
    }
  });

  it('a session pane takes its harness orb: ghost marker at the top, real orb in the pane header', async () => {
    setup(
      <>
        <QuotaOrbs />
        <AgentDock />
      </>,
    );
    openSession('s1', 'claude');
    await waitFor(() =>
      expect(within(orbs()).getByTestId('quota-orb-claude')).toHaveAttribute(
        'data-orb-state',
        'ghost',
      ),
    );
    expect(within(orbs()).getByTestId('quota-orb-codex')).not.toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
    expect(within(pane('s1')).getByTestId('quota-orb-claude')).not.toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
  });

  it('collapsing the pane keeps the orb in its header; hiding the dock or closing the pane sends it home', async () => {
    setup(
      <>
        <QuotaOrbs />
        <AgentDock />
      </>,
    );
    openSession('s1', 'claude');
    act(() => layout().togglePaneCollapsed('s1'));
    expect(within(orbs()).getByTestId('quota-orb-claude')).toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
    act(() => layout().setDockVisible(false));
    expect(within(orbs()).getByTestId('quota-orb-claude')).not.toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
    act(() => layout().setDockVisible(true));
    expect(within(orbs()).getByTestId('quota-orb-claude')).toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
    act(() => layout().closePane('s1'));
    expect(within(orbs()).getByTestId('quota-orb-claude')).not.toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
  });

  it('maximizing another pane sends the hidden pane harness orb home', () => {
    setup(
      <>
        <QuotaOrbs />
        <AgentDock />
      </>,
    );
    openSession('s1', 'claude');
    openSession('s2', 'codex');
    act(() => layout().toggleMaximizePane('s2'));
    expect(within(orbs()).getByTestId('quota-orb-claude')).not.toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
    expect(within(orbs()).getByTestId('quota-orb-codex')).toHaveAttribute(
      'data-orb-state',
      'ghost',
    );
  });
});

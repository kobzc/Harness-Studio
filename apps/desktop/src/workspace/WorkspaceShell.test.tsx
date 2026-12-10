import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { defaultLayout, type ProjectLayout, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import {
  installFakeCore,
  PROJECT_A,
  PROJECT_B,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const layout = () => useLayoutStore.getState();

function storedLayout(overrides: Partial<ProjectLayout>): ProjectLayout {
  return { ...defaultLayout(), ...overrides };
}

describe('WorkspaceShell', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('renders the top bar, activity bar, editor, Agent Dock and status bar with the fake core', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);

    const top = screen.getByTestId('workspace-topbar');
    expect(within(top).getByRole('button', { name: /abrir o dispatcher/i })).toBeInTheDocument();
    const orbs = within(top).getByRole('group', { name: 'Indicadores de cota' });
    expect(
      within(orbs)
        .getAllByTestId(/^quota-orb-/)
        .map((orb) => orb.getAttribute('aria-label')),
    ).toEqual([
      'Codex CLI: sem leitura de cota',
      'Antigravity: sem leitura de cota',
      'Claude Code: sem leitura de cota',
    ]);
    expect(within(top).getByRole('button', { name: /buscar arquivos/i })).toBeInTheDocument();
    // Top bar carries no operational state.
    expect(within(top).queryByText(/core/i)).not.toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Atividades' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Explorer', 'Sessões', 'Routing', 'Insights', 'Configurações']);

    expect(screen.getByRole('tab', { name: 'Dispatcher' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('As sessões dos agentes chegam na v0.2')).toBeInTheDocument();

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(PROJECT_A.name)).toBeInTheDocument();
    expect(await within(footer).findByText('feature/shell')).toBeInTheDocument();
    expect(within(footer).getByText('core pronto')).toBeInTheDocument();
    expect(within(footer).getByText('Zero-Cota pronto')).toBeInTheDocument();
    // Sessions have no source in this phase: labelled, never "0".
    expect(within(footer).getByText('sessões · v0.2')).toBeInTheDocument();
    expect(within(footer).queryByText(/\b0\b/)).not.toBeInTheDocument();

    expect(core.calls('settings.get').map((p) => p.key)).toEqual(
      expect.arrayContaining(['theme', 'locale', 'active_project_id']),
    );
  });

  it('loads layout:<projectId> on activation, saves changes debounced and isolates projects', async () => {
    const core = installFakeCore({
      settings: {
        active_project_id: PROJECT_A.id,
        [`layout:${PROJECT_B.id}`]: storedLayout({
          sidebar: { visible: false, width: 300, activity: 'sessions' },
        }),
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);

    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    // Layout controls start collapsed into the menu above the Activity Bar gear.
    await user.click(screen.getByRole('button', { name: 'Configurações' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /mostrar agent dock/i }));
    expect(layout().dock.visible).toBe(false);

    await waitFor(
      () =>
        expect(core.settings.get(`layout:${PROJECT_A.id}`)).toMatchObject({
          dock: { visible: false },
        }),
      { timeout: 2000 },
    );

    act(() => useUiStore.getState().setActiveProjectId(PROJECT_B.id));
    await waitFor(() => expect(layout().sidebar).toMatchObject({ visible: false, width: 300 }));
    expect(layout().dock.visible).toBe(true);
    expect(core.settings.get(`layout:${PROJECT_A.id}`)).toMatchObject({ dock: { visible: false } });
  });

  it('retries a failed layout load when the core is ready again, never saving over it', async () => {
    const stored = storedLayout({ sidebar: { visible: true, width: 420, activity: 'sessions' } });
    let failLoads = true;
    const core = installFakeCore({
      settings: { active_project_id: PROJECT_A.id, [`layout:${PROJECT_A.id}`]: stored },
      handlers: {
        'settings.get': (params) => {
          const key = String(params.key);
          if (key.startsWith('layout:') && failLoads) {
            throw new Error('core restarting');
          }
          return key === 'active_project_id'
            ? PROJECT_A.id
            : key.startsWith('layout:')
              ? stored
              : null;
        },
      },
    });
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    act(() => layout().toggleDock());
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(core.calls('settings.set')).toEqual([]);

    failLoads = false;
    act(() => core.emitStatus({ state: 'crashed', detail: 'exit_code' }));
    act(() => core.emitStatus({ state: 'ready' }));
    await waitFor(() =>
      expect(layout().sidebar).toMatchObject({ width: 420, activity: 'sessions' }),
    );
    expect(core.calls('settings.set')).toEqual([]);
  });

  it('announces a core crash through a visually hidden alert while the popover is closed', async () => {
    installFakeCore({ status: { state: 'crashed', detail: 'exit_code' } });
    renderWithQuery(<WorkspaceShell />);

    const footer = screen.getByRole('contentinfo');
    const alert = await within(footer).findByRole('alert');
    expect(alert).toHaveClass('sr-only');
    expect(alert).toHaveTextContent(/.+/);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the translated crash reason in the footer; restart and raw details live in a popover', async () => {
    const core = installFakeCore({
      status: { state: 'crashed', detail: 'ready_timeout\nError: boom\n    at main.js:1' },
    });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);

    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText('core parado')).toBeInTheDocument();
    expect(within(footer).getByText('sem resposta em 20 s')).toBeInTheDocument();
    expect(within(footer).queryByText('ready_timeout')).not.toBeInTheDocument();
    expect(within(footer).queryByText(/boom/)).not.toBeInTheDocument();

    await user.click(within(footer).getByRole('button', { name: /core parado/ }));
    const popover = await screen.findByRole('dialog', { name: 'Detalhes do status do core' });
    expect(within(popover).getByText('Motivo: sem resposta em 20 s')).toBeInTheDocument();
    // The detail block keeps the raw text: code line, then the stderr tail.
    expect(within(popover).getByText(/boom/)).toHaveTextContent(/^ready_timeout\s+Error: boom/);
    await user.click(within(popover).getByRole('button', { name: 'Reiniciar core' }));
    expect(core.invoke).toHaveBeenCalledWith('core_restart');
    expect(
      within(popover).queryByText('Não foi possível reiniciar o core.'),
    ).not.toBeInTheDocument();
  });

  it('translates every supervisor reason code in the footer, truncated, never the prose (M5)', async () => {
    const core = installFakeCore({
      status: {
        state: 'crashed',
        detail: [
          'restarts_exhausted',
          'harness-core exited repeatedly (exit status 1); automatic restarts exhausted',
          'Error: listen EADDRINUSE',
        ].join('\n'),
      },
    });
    renderWithQuery(<WorkspaceShell />);
    const footer = screen.getByRole('contentinfo');
    const reason = await within(footer).findByText('reinícios esgotados');
    expect(reason).toHaveClass('truncate');
    expect(within(footer).queryByText(/automatic restarts exhausted/)).not.toBeInTheDocument();

    const expected: Record<string, string> = {
      exited_restarting: 'reiniciando…',
      spawn_failed: 'falha ao iniciar',
      script_missing: 'core ausente do pacote',
      ready_timeout: 'sem resposta em 20 s',
      pipe_in_use: 'pipe em uso por outro core',
    };
    for (const [code, text] of Object.entries(expected)) {
      act(() => core.emitStatus({ state: 'crashed', detail: `${code}\nprose` }));
      expect(await within(footer).findByText(text)).toBeInTheDocument();
    }
    act(() => core.emitStatus({ state: 'node_missing', detail: 'node_too_old\nFound v20.0.0' }));
    expect(await within(footer).findByText('Node.js antigo')).toBeInTheDocument();
  });

  it('a legacy prose detail (no code line) is not shown as a code in the footer', async () => {
    installFakeCore({
      status: {
        state: 'crashed',
        detail: 'harness-core exited repeatedly (exit status 1); automatic restarts exhausted',
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    const footer = screen.getByRole('contentinfo');
    const trigger = await within(footer).findByRole('button', { name: /core parado/ });
    expect(trigger).toHaveTextContent(/^core parado$/);
    await user.click(trigger);
    const popover = await screen.findByRole('dialog', { name: 'Detalhes do status do core' });
    expect(within(popover).getByText(/automatic restarts exhausted/)).toBeInTheDocument();
  });

  it('node_missing guidance is reachable without hover, by keyboard', async () => {
    installFakeCore({ status: { state: 'node_missing', detail: 'node_not_found' } });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    const footer = screen.getByRole('contentinfo');
    const trigger = await within(footer).findByRole('button', { name: /Node\.js ausente/ });
    expect(screen.queryByText(/Node\.js 24\.14/)).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Detalhes do status do core' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(within(popover).getByText(/Node\.js >= 24\.14\.0/)).toBeInTheDocument();
    expect(within(popover).getByText(/Instale o Node\.js/)).toBeInTheDocument();
    expect(within(popover).getByRole('button', { name: 'Reiniciar core' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('dialog', { name: 'Detalhes do status do core' }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('says so when the core restart fails, and forgets it when the core status changes', async () => {
    const core = installFakeCore({ status: { state: 'node_missing', detail: 'node_not_found' } });
    core.invoke.mockImplementation(async (command: string) => {
      if (command === 'core_status') {
        return { state: 'node_missing', detail: 'node_not_found' };
      }
      if (command === 'core_restart') {
        throw new Error('spawn failed');
      }
      return null;
    });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText('Node.js ausente')).toBeInTheDocument();
    expect(within(footer).getByText('Node.js não encontrado')).toBeInTheDocument();
    await user.click(within(footer).getByRole('button', { name: /Node\.js ausente/ }));
    // The Dispatcher's core-unavailable panel has its own restart button (QA-D): use the popover's.
    const popover = await screen.findByRole('dialog', { name: 'Detalhes do status do core' });
    await user.click(within(popover).getByRole('button', { name: 'Reiniciar core' }));
    expect(
      await within(popover).findByText('Não foi possível reiniciar o core.'),
    ).toBeInTheDocument();

    act(() => core.emitStatus({ state: 'crashed', detail: 'ready_timeout' }));
    await waitFor(() =>
      expect(screen.queryByText('Não foi possível reiniciar o core.')).not.toBeInTheDocument(),
    );
    expect(within(popover).getByRole('button', { name: 'Reiniciar core' })).toBeEnabled();
  });

  it('hides the Git branch quietly when the project is not a Git repository', async () => {
    const core = installFakeCore({
      settings: { active_project_id: PROJECT_A.id },
      handlers: {
        'git.worktrees': () => {
          throw Object.assign(new Error('not a git repository'), {
            data: { code: 'E_NOT_A_GIT_REPO' },
          });
        },
      },
    });
    renderWithQuery(<WorkspaceShell />);
    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(PROJECT_A.name)).toBeInTheDocument();
    await waitFor(() => expect(core.calls('git.worktrees').length).toBeGreaterThan(0));
    expect(within(footer).queryByTitle('Branch do Git')).not.toBeInTheDocument();
  });

  it('keyboard shortcuts: Ctrl+B side bar, Ctrl+J dock, Ctrl+W close tab, Ctrl+K/Ctrl+P palette', async () => {
    const core = installFakeCore();
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);

    await user.keyboard('{Control>}b{/Control}');
    expect(layout().sidebar.visible).toBe(false);
    await user.keyboard('{Control>}b{/Control}');
    expect(layout().sidebar.visible).toBe(true);

    await user.keyboard('{Control>}j{/Control}');
    expect(layout().dock.visible).toBe(false);

    act(() => layout().selectActivity('routing'));
    await user.keyboard('{Control>}w{/Control}');
    expect(layout().editor.tabs.map((tab) => tab.id)).toEqual(['dispatcher']);
    await user.keyboard('{Control>}w{/Control}');
    expect(layout().editor.tabs.map((tab) => tab.id)).toEqual(['dispatcher']);

    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByRole('dialog', { name: /paleta/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /paleta/i })).not.toBeInTheDocument();
    await user.keyboard('{Control>}p{/Control}');
    expect(screen.getByRole('dialog', { name: /paleta/i })).toBeInTheDocument();
  });

  it('ignores layout shortcuts while typing, except the palette', async () => {
    const core = installFakeCore();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    fireEvent.keyDown(input, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'j', ctrlKey: true });
    expect(layout().sidebar.visible).toBe(true);
    expect(layout().dock.visible).toBe(true);

    fireEvent.keyDown(input, { key: 'p', ctrlKey: true });
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    input.remove();
  });

  it('splitters: arrow keys move 16 px within bounds and double-click restores the default', async () => {
    const core = installFakeCore();
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);

    const sideSplitter = screen.getByRole('separator', { name: 'Redimensionar barra lateral' });
    expect(sideSplitter).toHaveAttribute('aria-valuenow', '260');
    expect(sideSplitter).toHaveAttribute('aria-valuemin', '180');
    expect(sideSplitter).toHaveAttribute('aria-valuemax', '480');
    sideSplitter.focus();
    await user.keyboard('{ArrowRight}');
    expect(layout().sidebar.width).toBe(276);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(layout().sidebar.width).toBe(244);
    for (let i = 0; i < 10; i += 1) {
      await user.keyboard('{ArrowLeft}');
    }
    expect(layout().sidebar.width).toBe(180);
    await user.dblClick(sideSplitter);
    expect(layout().sidebar.width).toBe(260);

    const dockSplitter = screen.getByRole('separator', { name: 'Redimensionar Agent Dock' });
    expect(dockSplitter).toHaveAttribute('aria-valuemin', '280');
    expect(dockSplitter).toHaveAttribute('aria-valuemax', '720');
    dockSplitter.focus();
    // The dock sits to the right of its splitter: moving the splitter left widens it.
    await user.keyboard('{ArrowLeft}');
    expect(layout().dock.width).toBe(396);
    for (let i = 0; i < 30; i += 1) {
      await user.keyboard('{ArrowLeft}');
    }
    expect(layout().dock.width).toBe(720);
    await user.dblClick(dockSplitter);
    expect(layout().dock.width).toBe(380);
  });

  it('pointer drag on a splitter resizes with clamping', async () => {
    const core = installFakeCore();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);
    const sideSplitter = screen.getByRole('separator', { name: 'Redimensionar barra lateral' });
    fireEvent.pointerDown(sideSplitter, { clientX: 300, pointerId: 1, button: 0 });
    fireEvent.pointerMove(sideSplitter, { clientX: 340, pointerId: 1 });
    expect(layout().sidebar.width).toBe(300);
    fireEvent.pointerMove(sideSplitter, { clientX: 2000, pointerId: 1 });
    expect(layout().sidebar.width).toBe(480);
    fireEvent.pointerUp(sideSplitter, { clientX: 2000, pointerId: 1 });
    fireEvent.pointerMove(sideSplitter, { clientX: 100, pointerId: 1 });
    expect(layout().sidebar.width).toBe(480);
  });

  it('activities open their side bar or tab; unimplemented ones are labelled honestly', async () => {
    const core = installFakeCore();
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);
    const nav = screen.getByRole('navigation', { name: 'Atividades' });

    await user.click(within(nav).getByRole('button', { name: 'Sessões' }));
    const sidebar = screen.getByRole('complementary', { name: 'Barra lateral' });
    expect(within(sidebar).getByText('Indisponível nesta fase · v0.2')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Sessões' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(within(nav).getByRole('button', { name: 'Insights' }));
    expect(screen.getByRole('tab', { name: 'Insights' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/um número só aparece com fonte real/i)).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: 'Routing' }));
    expect(screen.getByRole('tab', { name: 'Routing' })).toHaveAttribute('aria-selected', 'true');

    await user.click(within(nav).getByRole('button', { name: 'Configurações' }));
    await user.click(screen.getByRole('menuitem', { name: 'Abrir Configurações' }));
    expect(screen.getByRole('tab', { name: 'Configurações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Neon Abyss' })).toBeInTheDocument();
  });

  it('switching tabs keeps inactive tab content mounted (state preserved)', async () => {
    const core = installFakeCore();
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);

    act(() => layout().selectActivity('settings'));
    await user.click(screen.getByRole('radio', { name: 'Neon Abyss' }));
    await user.click(screen.getByRole('tab', { name: 'Dispatcher' }));
    expect(screen.getByRole('heading', { name: 'Aparência', hidden: true })).not.toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Configurações' }));
    expect(screen.getByRole('radio', { name: 'Neon Abyss' })).toBeChecked();
  });

  it('mounts at most 8 tab contents', async () => {
    const core = installFakeCore();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);
    act(() => {
      for (let i = 1; i <= 10; i += 1) {
        layout().openTab({
          id: `file:f${i}.ts`,
          kind: 'file',
          title: `f${i}.ts`,
          path: `f${i}.ts`,
        });
      }
    });
    expect(document.querySelectorAll('[data-tab-panel]')).toHaveLength(8);
    expect(screen.getAllByRole('tab')).toHaveLength(11);
  });

  it('settings tab lists billing attestations and saves a confirmation', async () => {
    const core = installFakeCore();
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core);
    act(() => layout().selectActivity('settings'));

    const row = await screen.findByTestId('attestation-claude-usage_credits_off');
    await user.click(within(row).getByRole('button'));
    await waitFor(() =>
      expect(core.calls('attestations.set')).toEqual([
        { provider: 'claude', name: 'usage_credits_off', value: true },
      ]),
    );
  });
});

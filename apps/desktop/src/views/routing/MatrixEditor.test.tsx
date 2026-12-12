import { migrateRoutingPolicy, type RoutingPolicy } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CoreNotificationPayload, setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { DEFAULT_ROUTING_POLICY } from './catalog';
import { MatrixEditor } from './MatrixEditor';
import { RoutingView } from './RoutingView';

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return {
    client,
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
  };
}

describe('Routing Studio (MatrixEditor + RoutingView)', () => {
  const projectId = 'proj-routing-1';
  const invokeMock = vi.fn();
  let notificationHandler: ((payload: CoreNotificationPayload) => void) | null = null;

  beforeEach(() => {
    useUiStore.getState().reset();
    useUiStore.getState().setLocale('pt-BR');
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId(projectId);
    notificationHandler = null;

    invokeMock.mockReset();
    invokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        if (args.method === 'direct.providers')
          return [
            {
              connection: { provider: 'codex' },
              targets: ['gpt-6-luna', 'gpt-6.2-sol'].map((model) => ({
                model,
                provider: 'codex',
                effort: 'low',
              })),
            },
          ];
        if (args.method === 'routing.studio.get') {
          return {
            policyVersion: 1,
            policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
            activeRoutingMd: '# Active Routing Policy (v1)\n',
          };
        }
        if (args.method === 'routing.studio.apply') {
          return {
            policyVersion: 2,
            activeRoutingMd: '# Active Routing Policy (v2)\n',
          };
        }
        return {};
      },
    );

    setCoreTransport({
      invoke: invokeMock,
      listen: async (event, handler) => {
        if (event === 'core://notification') {
          notificationHandler = handler as (payload: CoreNotificationPayload) => void;
        }
        return () => {
          notificationHandler = null;
        };
      },
    });
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('highlights invalid cell (claude-fable-5-2 on claude:pro -> data-invalid=true + fable_on_pro) and exposes gpt-6-luna', () => {
    const policy: RoutingPolicy = {
      ...structuredClone(DEFAULT_ROUTING_POLICY),
      plans: { ...DEFAULT_ROUTING_POLICY.plans, claude: 'claude:pro' },
      classes: {
        ...DEFAULT_ROUTING_POLICY.classes,
        N1: {
          ...DEFAULT_ROUTING_POLICY.classes.N1,
          codex: { model: 'gpt-6.1-terra', effort: 'low' },
        },
        EXC: {
          ...DEFAULT_ROUTING_POLICY.classes.EXC,
          claude: { model: 'claude-fable-5-2', effort: 'high' },
        },
      },
    };

    const onChange = vi.fn();
    render(<MatrixEditor policy={policy} onChange={onChange} />);

    // Invalid Claude cell on EXC must be highlighted with data-invalid="true" and fable_on_pro badge
    const invalidCell = screen.getByTestId('matrix-cell-EXC-claude');
    expect(invalidCell).toHaveAttribute('data-invalid', 'true');
    expect(within(invalidCell).getByText(/fable_on_pro/i)).toBeInTheDocument();

    // Valid Codex cell on N1 exposes gpt-6-luna option from T1.2 catalog and shows amber warning for gpt-6.1-terra
    const n1CodexCell = screen.getByTestId('matrix-cell-N1-codex');
    expect(n1CodexCell).toHaveAttribute('data-invalid', 'false');
    expect(n1CodexCell).toHaveAttribute('data-warning', 'codex_default_priority_model');
    const codexSelect = within(n1CodexCell).getByRole('combobox', { name: /modelo|model/i });
    const options = Array.from(codexSelect.querySelectorAll('option')).map((opt) => opt.value);
    expect(options).toContain('gpt-6-luna');
  });

  it('uses the accent token (not info) for focus rings and checkboxes', () => {
    const { container } = render(
      <MatrixEditor policy={structuredClone(DEFAULT_ROUTING_POLICY)} onChange={vi.fn()} />,
    );
    expect(container.innerHTML).not.toMatch(/(?:focus:border|text|border)-info/);
    expect(container.innerHTML).toMatch(/focus:border-accent/);
  });

  it('edits a role separately and applies a versioned v2 policy', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<RoutingView />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Papel' }), 'review');
    await user.click(await screen.findByRole('button', { name: /N1 Simples/ }));
    const group = await screen.findByRole('group', { name: 'Preferido' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Modelo' }),
      'gpt-6.2-sol',
    );
    await user.click(within(screen.getByRole('dialog')).getByText('Fechar'));
    await user.click(screen.getByRole('button', { name: /Aplicar/ }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('core_call', {
        method: 'routing.studio.apply',
        params: {
          projectId,
          baseVersion: 1,
          policy: expect.objectContaining({
            version: 2,
            roles: expect.objectContaining({
              review: expect.objectContaining({
                N1: expect.objectContaining({
                  prefer: {
                    provider: 'codex',
                    target: expect.objectContaining({ model: 'gpt-6.2-sol' }),
                  },
                }),
              }),
              implementation: expect.objectContaining({
                N1: expect.objectContaining({
                  prefer: {
                    provider: 'codex',
                    target: expect.objectContaining({ model: 'gpt-6-luna' }),
                  },
                }),
              }),
            }),
          }),
        },
      }),
    );
    expect(await screen.findByText('Política v2 aplicada.')).toBeInTheDocument();
    expect(screen.getByTestId('routing-version-badge')).toHaveTextContent('v2');
  });

  it('simulates the current draft and keeps all four invariants read-only', async () => {
    const user = userEvent.setup();
    const baseline = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(
      (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (args?.method === 'routing.simulate') {
          return Promise.resolve({
            target: null,
            accepted: false,
            alternatives: [],
            reason: 'no_route',
          });
        }
        return baseline?.(command, args);
      },
    );
    renderWithQueryClient(<RoutingView />);
    expect(await screen.findByText('Sessão de revisão independente')).toBeInTheDocument();
    expect(screen.getByText('Um escritor por worktree')).toBeInTheDocument();
    expect(screen.getByText('Aprovação humana para escrita')).toBeInTheDocument();
    expect(screen.getByText('Worktree isolada para escrita')).toBeInTheDocument();
    await user.click(screen.getByText('Simulação e recomendações'));
    await user.click(screen.getByRole('button', { name: 'Simular (0 tokens)' }));
    expect(await screen.findByText('A política do projeto não oferece alvos.')).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'routing.simulate',
      params: expect.objectContaining({
        projectId,
        role: 'implementation',
        taskClass: 'N1',
        policy: expect.objectContaining({ version: 2 }),
      }),
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      'core_call',
      expect.objectContaining({ method: 'routing.studio.apply' }),
    );
  });

  it('holds an edited draft when another policy version arrives and prevents a stale apply', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<RoutingView />);
    await user.click(await screen.findByRole('button', { name: /N1 Simples/ }));
    const group = await screen.findByRole('group', { name: 'Preferido' });
    const model = within(group).getByRole('combobox', { name: 'Modelo' });
    await user.selectOptions(model, 'gpt-6.2-sol');
    const baseline = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(
      (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (args?.method === 'routing.studio.get') {
          return Promise.resolve({
            policyVersion: 3,
            policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
            activeRoutingMd: null,
          });
        }
        return baseline?.(command, args);
      },
    );
    expect(notificationHandler).not.toBeNull();
    act(() =>
      notificationHandler?.({ method: 'policy.updated', params: { projectId, policyVersion: 3 } }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('O rascunho continua aberto.');
    expect(model).toHaveValue('gpt-6.2-sol');
    await user.click(within(screen.getByRole('dialog')).getByText('Fechar'));
    expect(screen.getByRole('button', { name: /Aplicar/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Carregar versão atual' }));
    expect(screen.getByRole('button', { name: /N1 Simples/ })).toHaveTextContent('gpt-6-luna');
  });
});

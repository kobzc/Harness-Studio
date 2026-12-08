import type { RoutingPolicy } from '@hs/protocol';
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
        if (args.method === 'routing.get') {
          return {
            policyVersion: 1,
            policy: structuredClone(DEFAULT_ROUTING_POLICY),
            activeRoutingMd: '# Active Routing Policy (v1)\n',
          };
        }
        if (args.method === 'routing.apply') {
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

  it('labels Routing Studio v1 as unavailable until v0.3 and offers no simulator control', async () => {
    renderWithQueryClient(<RoutingView />);
    await screen.findByTestId('matrix-cell-N1-codex');
    const notice = screen.getByTestId('routing-v1-notice');
    expect(within(notice).getByText('Routing Studio v1')).toBeInTheDocument();
    expect(within(notice).getByText('Indisponível nesta fase · v0.3')).toBeInTheDocument();
    expect(within(notice).queryByRole('button')).toBeNull();
  });

  it('uses the accent token (not info) for focus rings and checkboxes', () => {
    const { container } = render(
      <MatrixEditor policy={structuredClone(DEFAULT_ROUTING_POLICY)} onChange={vi.fn()} />,
    );
    expect(container.innerHTML).not.toMatch(/(?:focus:border|text|border)-info/);
    expect(container.innerHTML).toMatch(/focus:border-accent/);
  });

  it('renders Aplicar (0 tokens) in RoutingView, updates a model, and submits routing.apply', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<RoutingView />);

    // Wait for routing.get to finish and render MatrixEditor
    const n1CodexCell = await screen.findByTestId('matrix-cell-N1-codex');
    const applyButton = screen.getByRole('button', { name: /Aplicar \(0 tokens\)/i });
    expect(applyButton).toBeInTheDocument();

    // Change N1 codex model to gpt-6-luna
    const codexSelect = within(n1CodexCell).getByRole('combobox', { name: /modelo|model/i });
    await user.selectOptions(codexSelect, 'gpt-6-luna');

    // Live preview counter stays <= 1200
    expect(screen.getByTestId('routing-preview-counter')).toHaveTextContent(/\/ 1200/);

    // Click Aplicar (0 tokens)
    await user.click(applyButton);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('core_call', {
        method: 'routing.apply',
        params: expect.objectContaining({
          projectId,
          policy: expect.objectContaining({
            classes: expect.objectContaining({
              N1: expect.objectContaining({
                codex: expect.objectContaining({ model: 'gpt-6-luna' }),
              }),
            }),
          }),
        }),
      });
    });

    expect(await screen.findByTestId('routing-version-badge')).toHaveTextContent('v2');
  });

  it('surfaces server validation errors on routing.apply failure and renders empty state without active project', async () => {
    invokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        if (args.method === 'routing.get') {
          return {
            policyVersion: 1,
            policy: structuredClone(DEFAULT_ROUTING_POLICY),
            activeRoutingMd: '# Active Routing Policy (v1)\n',
          };
        }
        if (args.method === 'routing.apply') {
          throw new Error('fable_on_pro: Model "claude-fable-5-2" is blocked on claude:pro');
        }
        return {};
      },
    );

    const user = userEvent.setup();
    const { unmount } = renderWithQueryClient(<RoutingView />);
    await screen.findByTestId('matrix-cell-N1-codex');
    await user.click(screen.getByRole('button', { name: /Aplicar \(0 tokens\)/i }));

    expect(await screen.findByTestId('routing-apply-error')).toHaveTextContent(/fable_on_pro/i);
    unmount();

    // Empty state when no active project
    useUiStore.getState().setActiveProjectId(null);
    renderWithQueryClient(<RoutingView />);
    expect(screen.getByText(/selecione ou adicione um projeto/i)).toBeInTheDocument();
  });

  it('keeps applied draft without flicker and updates version badge from v2 to v3 on external policy.updated', async () => {
    let serverVersion = 1;
    let serverPolicy: RoutingPolicy = structuredClone(DEFAULT_ROUTING_POLICY);
    let holdPostApplyGet = false;
    let releasePostApplyGet: (() => void) | null = null;

    invokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        if (args.method === 'routing.get') {
          if (holdPostApplyGet) {
            await new Promise<void>((resolve) => {
              releasePostApplyGet = resolve;
            });
          }
          return {
            policyVersion: serverVersion,
            policy: structuredClone(serverPolicy),
            activeRoutingMd: `# Active Routing Policy (v${serverVersion})\n`,
          };
        }
        if (args.method === 'routing.apply') {
          serverVersion = 2;
          serverPolicy = structuredClone(args.params.policy as RoutingPolicy);
          holdPostApplyGet = true;
          return {
            policyVersion: 2,
            activeRoutingMd: '# Active Routing Policy (v2)\n',
          };
        }
        return {};
      },
    );

    const user = userEvent.setup();
    renderWithQueryClient(<RoutingView />);

    const n1CodexCell = await screen.findByTestId('matrix-cell-N1-codex');
    const codexSelect = within(n1CodexCell).getByRole('combobox', { name: /modelo|model/i });
    await user.selectOptions(codexSelect, 'gpt-6-luna');
    await user.click(screen.getByRole('button', { name: /Aplicar \(0 tokens\)/i }));

    // Immediately after apply (even while invalidated routing.get is still in-flight),
    // version badge shows v2 AND selected model does NOT flicker/revert back to gpt-6.1-terra.
    expect(await screen.findByTestId('routing-version-badge')).toHaveTextContent('v2');
    expect(codexSelect).toHaveValue('gpt-6-luna');

    // Release any pending post-apply refetch if triggered
    holdPostApplyGet = false;
    act(() => {
      releasePostApplyGet?.();
    });

    // External policy.updated bumps server to v3 with gpt-6.2-sol
    serverVersion = 3;
    serverPolicy = {
      ...structuredClone(serverPolicy),
      classes: {
        ...serverPolicy.classes,
        N1: {
          ...serverPolicy.classes.N1,
          codex: { model: 'gpt-6.2-sol', effort: 'medium' },
        },
      },
    };

    act(() => {
      notificationHandler?.({
        method: 'policy.updated',
        params: { projectId, policyVersion: 3 },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('routing-version-badge')).toHaveTextContent('v3');
    });
    expect(codexSelect).toHaveValue('gpt-6.2-sol');
  });

  it('renders optional N1+ row when defined and surfaces amber warning on Codex priority orchestrator', () => {
    const policyWithN1Plus: RoutingPolicy = {
      ...structuredClone(DEFAULT_ROUTING_POLICY),
      orchestrator: {
        provider: 'codex',
        model: 'gpt-6.1-terra',
        effort: 'medium',
        mode: 'copilot',
      },
      classes: {
        ...DEFAULT_ROUTING_POLICY.classes,
        'N1+': {
          codex: { model: 'gpt-6-luna', effort: 'medium' },
          antigravity: { model: 'gemini-4-hydrogen', effort: 'medium' },
          claude: { model: 'claude-haiku-5-5', effort: 'high' },
        },
      },
    };

    render(<MatrixEditor policy={policyWithN1Plus} onChange={vi.fn()} />);

    expect(screen.getByTestId('matrix-cell-N1+-codex')).toBeInTheDocument();
    const orchSection = screen.getByTestId('matrix-cell-orchestrator');
    expect(orchSection).toHaveAttribute('data-invalid', 'false');
    expect(orchSection).toHaveAttribute('data-warning', 'codex_default_priority_model');
    expect(within(orchSection).getByText(/priority→standard/i)).toBeInTheDocument();
  });
});

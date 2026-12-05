import type { AttestationRow, Project, QuotaWindow } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CoreNotificationPayload, setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { AttestationCard } from './AttestationCard';
import { OverviewView } from './OverviewView';
import { QuotaCard } from './QuotaCard';

const NOW = '2026-12-05T12:00:00.000Z';

function makeWindow(overrides: Partial<QuotaWindow>): QuotaWindow {
  return {
    providerId: 'codex',
    plan: 'codex:plus',
    bucket: 'codex',
    window: '5h',
    state: 'observed',
    usedPct: 62,
    remainingFraction: 0.38,
    resetsAt: '2026-12-05T14:00:00.000Z',
    readAt: '2026-12-05T11:59:00.000Z',
    reason: null,
    source: 'codex-appserver',
    lastValid: null,
    rawRef: null,
    ...overrides,
  };
}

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

describe('QuotaCard', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('renders observed, unavailable, and not_applicable states without ever showing 0% on non-observed windows', () => {
    const windows: QuotaWindow[] = [
      makeWindow({
        providerId: 'antigravity',
        plan: 'antigravity:plus',
        bucket: 'gemini',
        window: '5h',
        state: 'not_applicable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason: 'plan_window_not_applicable',
      }),
      makeWindow({
        providerId: 'antigravity',
        plan: 'antigravity:plus',
        bucket: 'gemini',
        window: '7d',
        state: 'observed',
        usedPct: 92,
        remainingFraction: 0.08,
      }),
      makeWindow({
        providerId: 'antigravity',
        plan: 'antigravity:plus',
        bucket: '3p',
        window: '7d',
        state: 'unavailable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason: 'schema_drift',
        rawRef: 'raw/antigravity/schema-drift-01.json',
        lastValid: {
          usedPct: 45,
          remainingFraction: 0.55,
          resetsAt: null,
          readAt: '2026-12-05T11:48:00.000Z',
        },
      }),
    ];

    render(<QuotaCard providerId="antigravity" windows={windows} now={NOW} />);

    expect(screen.getByText('Antigravity')).toBeInTheDocument();
    expect(screen.getByText('Pool Gemini')).toBeInTheDocument();
    expect(screen.getByText('Pool 3P')).toBeInTheDocument();

    // Observed window renders progressbar and percentage
    expect(screen.getByText('92% usado')).toBeInTheDocument();
    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(1);
    expect(bars[0]).toHaveAttribute('aria-valuenow', '92');

    // Unavailable window shows explicit status, reason, last valid reading + age, and rawRef
    expect(screen.getByText('Indisponível')).toBeInTheDocument();
    expect(screen.getByText(/schema drift/i)).toBeInTheDocument();
    expect(screen.getByText('última leitura: 45% há 12 min')).toBeInTheDocument();
    expect(screen.getByText(/schema-drift-01\.json/i)).toBeInTheDocument();

    // Not applicable window shows explicit badge
    expect(screen.getByText('Não aplicável')).toBeInTheDocument();

    // Never renders 0% anywhere in the card
    expect(screen.queryByText(/\b0%/)).not.toBeInTheDocument();
  });

  it('invokes onRefresh with providerId when per-provider refresh button is clicked', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    render(
      <QuotaCard
        providerId="codex"
        windows={[makeWindow({ usedPct: 62 })]}
        onRefresh={onRefresh}
        now={NOW}
      />,
    );

    const refreshBtn = screen.getByRole('button', { name: /atualizar.*codex cli/i });
    await user.click(refreshBtn);

    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledWith('codex');
  });
});

describe('AttestationCard', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('displays valid (with days remaining), expired (>30d), and pending attestations and calls onToggle', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();

    const attestations: AttestationRow[] = [
      {
        provider: 'antigravity',
        name: 'ai_credit_overages_never',
        value: true,
        attestedAt: '2026-11-25T12:00:00.000Z', // 10 days ago -> 20 days remaining
      },
      {
        provider: 'claude',
        name: 'usage_credits_off',
        value: true,
        attestedAt: '2026-10-20T12:00:00.000Z', // 46 days ago -> expired
      },
    ];

    render(<AttestationCard attestations={attestations} onToggle={onToggle} now={NOW} />);

    // Antigravity valid with 20 days remaining
    const agyRow = screen.getByTestId('attestation-antigravity-ai_credit_overages_never');
    expect(within(agyRow).getByText('Válido')).toBeInTheDocument();
    expect(within(agyRow).getByText(/20 dias restantes/i)).toBeInTheDocument();

    // Claude expired (>30 days)
    const claudeRow = screen.getByTestId('attestation-claude-usage_credits_off');
    expect(within(claudeRow).getByText('Expirado')).toBeInTheDocument();

    // Gate M0 Condition #3 empirical disclaimer (must NOT claim contractual guarantee)
    const disclaimer = screen.getByText(/empiricamente/i);
    expect(disclaimer).toBeInTheDocument();
    expect(disclaimer.textContent).toMatch(/sem garantia contratual/i);

    // Clicking renew/confirm on expired Claude attestation calls onToggle with value: true
    const claudeAction = within(claudeRow).getByRole('button');
    await user.click(claudeAction);
    expect(onToggle).toHaveBeenCalledWith({
      provider: 'claude',
      name: 'usage_credits_off',
      value: true,
    });
  });

  it('marks missing attestations as Pendente', () => {
    render(<AttestationCard attestations={[]} onToggle={vi.fn()} now={NOW} />);
    const pendingBadges = screen.getAllByText('Pendente');
    expect(pendingBadges).toHaveLength(2);
  });
});

describe('OverviewView', () => {
  const invokeMock = vi.fn();
  let notificationHandler: ((payload: CoreNotificationPayload) => void) | null = null;

  const initialWindows: QuotaWindow[] = [
    makeWindow({ providerId: 'codex', bucket: 'codex', window: '5h', usedPct: 35 }),
    makeWindow({
      providerId: 'antigravity',
      plan: 'antigravity:pro',
      bucket: 'gemini',
      window: '7d',
      usedPct: 50,
    }),
    makeWindow({
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'claude',
      window: '5h',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      reason: 'auth_required',
    }),
  ];

  let attestationRows: AttestationRow[] = [];

  const projects: Project[] = [
    {
      id: 'proj-1',
      name: 'Harness Studio',
      rootPath: 'C:\\Work\\Harness Studio',
      allowedProviders: ['codex', 'antigravity', 'claude'],
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  beforeEach(() => {
    useUiStore.getState().reset();
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId('proj-1');
    notificationHandler = null;
    attestationRows = [];

    invokeMock.mockReset();
    invokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        switch (args.method) {
          case 'quota.list':
            return initialWindows;
          case 'quota.refresh': {
            const provider = args.params.provider as QuotaWindow['providerId'] | undefined;
            if (provider === 'codex') {
              return [
                makeWindow({ providerId: 'codex', bucket: 'codex', window: '5h', usedPct: 48 }),
              ];
            }
            return [
              makeWindow({ providerId: 'codex', bucket: 'codex', window: '5h', usedPct: 40 }),
              makeWindow({
                providerId: 'antigravity',
                plan: 'antigravity:pro',
                bucket: 'gemini',
                window: '7d',
                usedPct: 55,
              }),
            ];
          }
          case 'attestations.list':
            return attestationRows;
          case 'attestations.set': {
            const { provider, name, value } = args.params as {
              provider: AttestationRow['provider'];
              name: string;
              value: boolean;
            };
            attestationRows = [
              ...attestationRows.filter((r) => !(r.provider === provider && r.name === name)),
              { provider, name, value, attestedAt: NOW },
            ];
            return {};
          }
          case 'perf.mark':
            return {};
          default:
            return {};
        }
      },
    );

    setCoreTransport({
      invoke: invokeMock,
      listen: vi.fn(async (event: string, handler: (payload: unknown) => void) => {
        if (event === 'core://notification') {
          notificationHandler = handler as (payload: CoreNotificationPayload) => void;
        }
        return () => {
          notificationHandler = null;
        };
      }),
    });
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('loads quota & attestations, marks first-useful-data once, supports refresh & attestation set, and live-updates on quota.updated', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<OverviewView projects={projects} now={NOW} />);

    // Renders initial quota windows and active workspace
    expect(await screen.findByText('35% usado')).toBeInTheDocument();
    expect(screen.getByText('50% usado')).toBeInTheDocument();
    expect(screen.getByText('Indisponível')).toBeInTheDocument();
    expect(screen.getByText('Harness Studio')).toBeInTheDocument();

    // Emits perf.mark('first-useful-data') once
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('core_call', {
        method: 'perf.mark',
        params: {
          name: 'first-useful-data',
          ms: expect.any(Number),
        },
      });
    });

    // Live quota.updated notification immediately updates UI cache
    expect(notificationHandler).not.toBeNull();
    act(() => {
      notificationHandler?.({
        method: 'quota.updated',
        params: {
          providerId: 'codex',
          windows: [
            makeWindow({ providerId: 'codex', bucket: 'codex', window: '5h', usedPct: 91 }),
          ],
        },
      });
    });

    expect(await screen.findByText('91% usado')).toBeInTheDocument();
    expect(screen.queryByText('35% usado')).not.toBeInTheDocument();

    // Global refresh button calls quota.refresh({})
    const globalRefreshBtn = screen.getByRole('button', { name: /atualizar cotas/i });
    await user.click(globalRefreshBtn);
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'quota.refresh',
      params: {},
    });
    expect(await screen.findByText('40% usado')).toBeInTheDocument();

    // Per-provider refresh button calls quota.refresh({ provider: 'codex' }) and preserves other providers
    const codexRefreshBtn = screen.getByRole('button', { name: /atualizar.*codex cli/i });
    await user.click(codexRefreshBtn);
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'quota.refresh',
      params: { provider: 'codex' },
    });
    expect(await screen.findByText('48% usado')).toBeInTheDocument();
    expect(screen.getByText('55% usado')).toBeInTheDocument();

    // Confirming an attestation calls attestations.set and refreshes to Válido
    const agyRow = screen.getByTestId('attestation-antigravity-ai_credit_overages_never');
    expect(within(agyRow).getByText('Pendente')).toBeInTheDocument();
    await user.click(within(agyRow).getByRole('button'));

    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'attestations.set',
      params: {
        provider: 'antigravity',
        name: 'ai_credit_overages_never',
        value: true,
      },
    });

    await waitFor(() => {
      expect(within(agyRow).getByText('Válido')).toBeInTheDocument();
    });

    // perf.mark was still called only once across updates
    const perfCalls = invokeMock.mock.calls.filter(
      ([cmd, args]) => cmd === 'core_call' && args?.method === 'perf.mark',
    );
    expect(perfCalls).toHaveLength(1);
  });
});

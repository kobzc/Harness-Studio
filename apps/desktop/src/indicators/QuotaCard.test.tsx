import type { QuotaWindow } from '@hs/protocol';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../store/ui';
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

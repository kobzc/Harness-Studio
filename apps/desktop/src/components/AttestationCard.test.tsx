import type { AttestationRow } from '@hs/protocol';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../store/ui';
import { AttestationCard } from './AttestationCard';

const NOW = '2026-12-05T12:00:00.000Z';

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

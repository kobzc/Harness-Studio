import type { ChatAnswer } from '@hs/protocol';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFormatters } from '../../i18n';
import { useUiStore } from '../../store/ui';
import { AnswerCard } from './AnswerCard';

const RESET = '2026-12-08T21:46:33.000Z';
const READ_AT = '2026-12-08T10:00:00.000Z';

function quotaAnswer(): ChatAnswer {
  return {
    intent: 'quota',
    title: 'Zero-Cota',
    asOf: '2026-12-08T12:00:00.000Z',
    sources: ['quota_windows'],
    blocks: [
      {
        kind: 'table',
        data: {
          headers: ['Provedor', 'Bucket / janela', 'Estado', 'Uso', 'Reset'],
          rows: [
            ['codex', 'primary / 5h', 'observado', '40% usado', RESET],
            [
              'claude',
              'session / 5h',
              'indisponível',
              `indisponível · último válido 12% em ${READ_AT}`,
              '—',
            ],
          ],
        },
      },
    ],
  };
}

describe('AnswerCard table timestamps (QA-C)', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('formats ISO reset timestamps with the locale formatter, keeping the raw value as metadata', () => {
    render(<AnswerCard answer={quotaAnswer()} />);
    const fmt = createFormatters('pt-BR');
    const table = screen.getByRole('table');

    expect(table).not.toHaveTextContent(RESET);
    const resetTime = within(table).getByText(
      fmt.date(Date.parse(RESET), { dateStyle: 'short', timeStyle: 'short' }),
    );
    expect(resetTime.tagName).toBe('TIME');
    expect(resetTime).toHaveAttribute('dateTime', RESET);
    expect(resetTime).toHaveAttribute('title', RESET);
  });

  it('formats an ISO timestamp embedded in a cell sentence and leaves other text untouched', () => {
    render(<AnswerCard answer={quotaAnswer()} />);
    const fmt = createFormatters('pt-BR');
    const table = screen.getByRole('table');

    expect(table).not.toHaveTextContent(READ_AT);
    expect(table).toHaveTextContent(
      `indisponível · último válido 12% em ${fmt.date(Date.parse(READ_AT), { dateStyle: 'short', timeStyle: 'short' })}`,
    );
    expect(table).toHaveTextContent('primary / 5h');
    expect(table).toHaveTextContent('—');
  });
});

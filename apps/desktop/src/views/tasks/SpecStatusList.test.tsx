import type { SpecItemStatus } from '@hs/protocol';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../../store/ui';
import { SpecStatusList } from './SpecStatusList';

describe('SpecStatusList', () => {
  const items: SpecItemStatus[] = [
    {
      id: 'AC-1',
      text: 'Verificação determinística vinculada ao SHA',
      checked: true,
      file: 'SPEC.md',
      line: 12,
      idStable: true,
      status: 'done_verified',
      evidence: {
        runId: 'run-001',
        headSha: 'abcdef1234567890abcdef1234567890abcdef12',
        at: '2026-12-06T12:00:00.000Z',
      },
    },
    {
      id: 'AC-2',
      text: 'Item marcado manualmente no Markdown',
      checked: true,
      file: 'SPEC.md',
      line: 18,
      idStable: true,
      status: 'done_unverified',
    },
    {
      id: 'AC-3',
      text: 'Item verificado em árvore anterior',
      checked: true,
      file: 'SPEC.md',
      line: 24,
      idStable: true,
      status: 'verified_stale',
      evidence: {
        runId: 'run-000',
        headSha: '1234567890abcdef1234567890abcdef12345678',
        at: '2026-12-05T12:00:00.000Z',
      },
    },
    {
      id: 'AC-4',
      text: 'Item ainda não concluído',
      checked: false,
      file: 'SPEC.md',
      line: 30,
      idStable: true,
      status: 'pending',
    },
  ];

  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('shows "marcado sem evidência" for done_unverified and badges for all statuses in pt-BR', () => {
    useUiStore.getState().setLocale('pt-BR');
    render(<SpecStatusList items={items} />);

    expect(screen.getByText('marcado sem evidência')).toBeInTheDocument();
    expect(screen.getByText('AC-1')).toBeInTheDocument();
    expect(screen.getByText('SPEC.md:12')).toBeInTheDocument();
    expect(screen.getByText('AC-2')).toBeInTheDocument();
    expect(screen.getByText('SPEC.md:18')).toBeInTheDocument();
    expect(screen.getByText('AC-3')).toBeInTheDocument();
    expect(screen.getByText('AC-4')).toBeInTheDocument();
    expect(screen.getByText(/abcdef1/)).toBeInTheDocument();
    expect(screen.getByText(/1234567/)).toBeInTheDocument();
  });

  it('renders localized English labels when locale is en', () => {
    useUiStore.getState().setLocale('en');
    render(<SpecStatusList items={items} />);

    expect(screen.getByText('checked without evidence')).toBeInTheDocument();
  });
});

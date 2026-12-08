import type { InsightsSpendByDay, MetricState } from '@hs/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { quotaWindow } from '../../indicators/fixtures';
import { setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { installFakeCore, renderWithQuery, rpcError } from '../../workspace/test-utils';
import { InsightsView } from './index';
import { seriesColor } from './seriesColor';

const NOW = '2026-12-08T10:00:00.000Z';

function unavailable<T>(
  reason = 'sessions_not_available',
  phase: '0.2' | '0.3' = '0.2',
): MetricState<T> {
  return { state: 'unavailable', reason, phase };
}

/** What the core answers in this phase: only quota availability and script runs have a source. */
function coreHandlers(overrides: Record<string, () => unknown> = {}) {
  return {
    'quota.list': () => [quotaWindow()],
    'insights.summary': () => ({
      quota: {
        codex: {
          state: 'available',
          value: { remainingFraction: 0.7, window: '5h', resetsAt: null },
          source: 'codex-appserver',
          at: NOW,
        },
        antigravity: unavailable('no_quota_reading'),
        claude: { state: 'unavailable', reason: 'no_quota_reading' },
      },
      spend: unavailable(),
      savings: unavailable(),
      cacheHitRatio: unavailable(),
    }),
    'insights.spendByDay': () => ({ days: unavailable() }),
    'insights.lastTask': () => ({ task: unavailable() }),
    'insights.routingComparison': () => ({
      comparison: unavailable(),
      savingsBySource: unavailable(),
    }),
    'insights.cache': () => ({
      hitRatio: unavailable(),
      cacheReadTokens: unavailable(),
      cacheWriteTokens: unavailable(),
      resumedDispatches: unavailable(),
      cacheSavings: unavailable(),
    }),
    'insights.operations': () => ({
      scriptRuns: { state: 'available', value: 4, source: 'script_runs', at: NOW },
      zeroCotaAnswers: unavailable('zero_cota_not_recorded'),
    }),
    'insights.models': () => ({ usage: unavailable() }),
    ...overrides,
  };
}

function setup(overrides: Record<string, () => unknown> = {}) {
  const core = installFakeCore({ handlers: coreHandlers(overrides) });
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  return core;
}

function card(title: string): HTMLElement {
  const el = screen.getByRole('heading', { name: title }).closest('[data-metric-state]');
  if (!el) {
    throw new Error(`no metric card for ${title}`);
  }
  return el as HTMLElement;
}

describe('InsightsView', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
  });

  it('shows the real quota cards from quota.list', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    const codex = await screen.findByTestId('quota-card-codex');
    expect(await within(codex).findByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getByTestId('quota-card-claude')).toBeInTheDocument();
    expect(screen.getByTestId('quota-card-antigravity')).toBeInTheDocument();
  });

  it('renders an available metric with its value, source and time', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Disponibilidade Codex CLI')).toHaveAttribute('data-metric-state', 'available'),
    );
    const codex = card('Disponibilidade Codex CLI');
    expect(codex).toHaveTextContent('70%');
    expect(codex).toHaveTextContent('janela 5h');
    expect(codex).toHaveTextContent('Fonte: codex-appserver');
    expect(within(codex).getByTestId('metric-time')).toHaveAttribute('datetime', NOW);
  });

  it('renders unavailable metrics with label, translated reason and phase, never a number', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Custo equivalente de API')).toHaveAttribute('data-metric-state', 'unavailable'),
    );
    const spend = card('Custo equivalente de API');
    expect(spend).toHaveTextContent('Indisponível nesta fase · v0.2');
    expect(spend).toHaveTextContent('Depende de sessões reais de agentes');
    expect(card('Disponibilidade Antigravity')).toHaveTextContent('Ainda não há leitura de cota.');
    // No phase in the contract: no phase invented.
    const claude = card('Disponibilidade Claude Code');
    expect(claude).toHaveTextContent('Indisponível');
    expect(claude).not.toHaveTextContent('Indisponível nesta fase');
  });

  it('shows the insufficient sample as have/need', async () => {
    setup({
      'insights.summary': () => ({
        quota: {
          codex: unavailable('no_quota_reading'),
          antigravity: unavailable('no_quota_reading'),
          claude: unavailable('no_quota_reading'),
        },
        spend: unavailable(),
        savings: unavailable(),
        cacheHitRatio: { state: 'insufficient', source: 'usage_turn', have: 3, need: 10 },
      }),
    });
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Taxa de acerto de cache')).toHaveAttribute('data-metric-state', 'insufficient'),
    );
    expect(card('Taxa de acerto de cache')).toHaveTextContent('Amostra insuficiente: 3/10');
  });

  it('never prints a number for a metric without a source', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Custo equivalente de API')).toHaveAttribute('data-metric-state', 'unavailable'),
    );
    await waitFor(() =>
      expect(card('Respostas Zero-Cota')).toHaveAttribute('data-metric-state', 'unavailable'),
    );
    const unavailableCards = document.querySelectorAll('[data-metric-state="unavailable"]');
    expect(unavailableCards.length).toBeGreaterThanOrEqual(12);
    for (const el of unavailableCards) {
      // No value element, and the only digits are the phase version in the label.
      expect(el.querySelector('[data-metric-value]')).toBeNull();
      const label = el.querySelector('[data-testid="metric-unavailable-label"]');
      expect(label?.textContent ?? '').toMatch(/^Indispon/);
      expect((label?.textContent ?? '').replace(/v0\.[23]/g, '')).not.toMatch(/\d/);
    }
  });

  it('counts script runs from the real source and keeps Zero-Cota unavailable', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Execuções de scripts')).toHaveAttribute('data-metric-state', 'available'),
    );
    expect(card('Execuções de scripts')).toHaveTextContent('4');
    expect(card('Execuções de scripts')).toHaveTextContent('Fonte: script_runs');
    expect(card('Respostas Zero-Cota')).toHaveTextContent(
      'As respostas da Camada 0 ainda não são registradas.',
    );
  });

  it('shows an empty chart frame with the unavailable label instead of a fake series', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    const frame = await screen.findByRole('img', { name: 'Gasto por dia: gráfico sem dados' });
    await waitFor(() => expect(frame).toHaveTextContent('Indisponível nesta fase · v0.2'));
    expect(frame.querySelectorAll('[data-series]')).toHaveLength(0);
  });

  it('draws the Claude series softened with color-mix when spend is available', async () => {
    const days: InsightsSpendByDay = {
      days: {
        state: 'available',
        source: 'usage_turn',
        at: NOW,
        value: [{ date: '2026-12-07', byProvider: { claude: 2, codex: 1 } }],
      },
    };
    setup({ 'insights.spendByDay': () => days });
    renderWithQuery(<InsightsView />);
    await waitFor(() => expect(document.querySelectorAll('[data-series]').length).toBe(2));
    const claude = document.querySelector('[data-series="claude"]') as HTMLElement;
    expect(claude.style.background).toContain(
      'color-mix(in srgb, var(--claude) 66%, var(--surface-2))',
    );
    expect(seriesColor('claude')).toBe('color-mix(in srgb, var(--claude) 66%, var(--surface-2))');
    expect(seriesColor('codex')).toBe('var(--codex)');
  });

  it('labels each saving estimated or demonstrated with its sample size', async () => {
    setup({
      'insights.routingComparison': () => ({
        comparison: unavailable(),
        savingsBySource: {
          state: 'available',
          source: 'ledger',
          at: NOW,
          value: [
            { origin: 'routing', usd: 3, badge: 'demonstrated', sampleSize: 12 },
            { origin: 'cache', usd: 1, badge: 'estimated', sampleSize: 4 },
          ],
        },
      }),
    });
    renderWithQuery(<InsightsView />);
    const list = await screen.findByRole('list', { name: 'De onde vem a economia' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Roteamento');
    expect(items[0]).toHaveTextContent('demonstrada');
    expect(items[0]).toHaveTextContent('n = 12');
    expect(items[1]).toHaveTextContent('estimada');
  });

  it('always shows the methodology note and the estimated/demonstrated explanation', async () => {
    setup();
    renderWithQuery(<InsightsView />);
    const note = await screen.findByRole('region', { name: 'Metodologia' });
    expect(note).toHaveTextContent('pricing.yaml');
    expect(note).toHaveTextContent('não é cobrança');
    expect(note).toHaveTextContent('script N0, Zero-Cota, roteamento, cache');
    expect(note).toHaveTextContent('estimada');
    expect(note).toHaveTextContent('demonstrada');
    expect(note).toHaveTextContent('≥ 10 pares');
  });

  it('reports a failed insights call without inventing a value', async () => {
    setup({
      'insights.summary': () => {
        throw rpcError('E_INTERNAL', 'boom');
      },
    });
    renderWithQuery(<InsightsView />);
    await waitFor(() =>
      expect(card('Custo equivalente de API')).toHaveAttribute('data-metric-state', 'error'),
    );
    expect(card('Custo equivalente de API')).toHaveTextContent(
      'Não foi possível ler os insights do core.',
    );
  });
});

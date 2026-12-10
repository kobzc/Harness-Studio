import type { SessionSummary, SessionWarmth } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { installFakeCore, renderWithQuery } from '../../workspace/test-utils';
import { groupSessionsByWarmth } from './groupByWarmth';
import { SessionsView } from './index';
import { SessionsList } from './SessionsList';

/** Fixtures for the component test only: the app never ships simulated sessions. */
function warmth(state: SessionWarmth['state'], source: SessionWarmth['source']): SessionWarmth {
  return {
    state,
    source,
    ttlRemainingSec: null,
    hitRatio: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    lastActivityAt: null,
    resumable: true,
  };
}

function session(
  id: string,
  w: SessionWarmth,
  provider: SessionSummary['provider'] = 'claude',
): SessionSummary {
  return {
    id,
    projectId: 'p1',
    runId: null,
    parentSessionId: null,
    provider,
    requestedModel: 'model-x',
    effectiveModel: null,
    role: 'implementer',
    effort: null,
    state: 'running',
    worktree: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    endedAt: null,
    warmth: w,
  };
}

const FIXTURE: SessionSummary[] = [
  session('s-cold', warmth('cold', 'estimated_heuristic'), 'codex'),
  session('s-hot', warmth('hot', 'provider_reported')),
  session('s-unknown', warmth('unknown', 'none'), 'antigravity'),
  session('s-cooling', warmth('cooling', 'estimated_heuristic')),
  session('s-hot-2', warmth('hot', 'provider_reported'), 'codex'),
];

describe('groupSessionsByWarmth', () => {
  it('orders groups hot, cooling, cold, unknown and omits empty groups', () => {
    const groups = groupSessionsByWarmth(FIXTURE);
    expect(groups.map((g) => g.state)).toEqual(['hot', 'cooling', 'cold', 'unknown']);
    expect(groups[0]?.sessions.map((s) => s.id)).toEqual(['s-hot', 's-hot-2']);
    expect(groupSessionsByWarmth([FIXTURE[1] as SessionSummary]).map((g) => g.state)).toEqual([
      'hot',
    ]);
    expect(groupSessionsByWarmth([])).toEqual([]);
  });
});

describe('SessionsList', () => {
  it('groups by temperature with headers and chips', () => {
    renderWithQuery(<SessionsList sessions={FIXTURE} />);
    const headers = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(headers).toEqual(['Quentes', 'Resfriando', 'Frias', 'Sem dado de cache']);
    const hot = screen.getByRole('list', { name: 'Quentes' });
    expect(within(hot).getAllByRole('listitem')).toHaveLength(2);
    expect(within(hot).getAllByLabelText('Cache: Quente, informado pelo provedor')).toHaveLength(2);
    // A heuristic estimate is marked with the approximation sign; "no data" is never "cold".
    const cold = screen.getByRole('list', { name: 'Frias' });
    expect(within(cold).getByLabelText('Cache: Fria, estimativa heurística')).toHaveTextContent(
      '≈',
    );
    const unknown = screen.getByRole('list', { name: 'Sem dado de cache' });
    const chip = within(unknown).getByLabelText('Cache: Sem dado, sem telemetria');
    expect(chip).not.toHaveTextContent('≈');
    expect(chip).toHaveTextContent('Sem dado');
  });

  it('shows no group header for an empty group', () => {
    renderWithQuery(
      <SessionsList sessions={[session('only', warmth('hot', 'provider_reported'))]} />,
    );
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Quentes',
    ]);
  });
});

describe('SessionsView (sidebar)', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
  });

  it('shows the honest v0.2 empty state and no group headers when sessions.list is empty', async () => {
    const core = installFakeCore({ handlers: { 'sessions.list': () => [] } });
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId('p1');
    renderWithQuery(<SessionsView />);
    await waitFor(() => expect(core.calls('sessions.list')).toHaveLength(1));
    expect(screen.getByText('Indisponível nesta fase · v0.2')).toBeInTheDocument();
    expect(
      screen.getByText(/temperatura de cache chegam junto com as sessões/i),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0);
  });

  it('groups the sessions the core returns', async () => {
    installFakeCore({ handlers: { 'sessions.list': () => FIXTURE } });
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId('p1');
    renderWithQuery(<SessionsView />);
    expect(await screen.findByRole('list', { name: 'Quentes' })).toBeInTheDocument();
    expect(screen.queryByText('Indisponível nesta fase · v0.2')).not.toBeInTheDocument();
  });

  it('loads history only for the selected project and clears the prior list on switch', async () => {
    const core = installFakeCore({
      handlers: { 'sessions.list': ({ projectId }) => (projectId === 'p1' ? FIXTURE : []) },
    });
    const store = useUiStore.getState();
    store.setCoreStatus({ state: 'ready' });
    renderWithQuery(<SessionsView />);
    expect(core.calls('sessions.list')).toHaveLength(0);
    act(() => store.setActiveProjectId('p1'));
    expect(await screen.findByRole('list', { name: 'Quentes' })).toBeInTheDocument();
    act(() => store.setActiveProjectId('p2'));
    expect(screen.queryByRole('list', { name: 'Quentes' })).not.toBeInTheDocument();
    await waitFor(() => expect(core.calls('sessions.list')).toHaveLength(2));
  });
});

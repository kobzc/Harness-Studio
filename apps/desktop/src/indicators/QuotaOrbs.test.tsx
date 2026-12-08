import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderId, QuotaWindow } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFormatters } from '../i18n';
import { setCoreTransport } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { type FakeCore, installFakeCore, renderWithQuery, rpcError } from '../workspace/test-utils';
import { useCoreBootstrap } from '../workspace/useCoreBootstrap';
import { quotaWindow } from './fixtures';
import { PaneQuotaOrb } from './PaneQuotaOrb';
import type { QuotaPlacement } from './placement';
import { QuotaOrbs } from './QuotaOrbs';
import { useQuotaFaultStore } from './quotaFault';

const HOUR = 3_600_000;
const ALL_TOP: Record<ProviderId, QuotaPlacement> = {
  codex: { kind: 'top' },
  antigravity: { kind: 'top' },
  claude: { kind: 'top' },
};

const unavailable = (providerId: ProviderId, reason: string | null): QuotaWindow =>
  quotaWindow({
    providerId,
    state: 'unavailable',
    usedPct: null,
    remainingFraction: null,
    resetsAt: null,
    reason,
  });

function setup(windows: QuotaWindow[], handlers: Parameters<typeof installFakeCore>[0] = {}) {
  const core = installFakeCore({
    ...handlers,
    handlers: { 'quota.list': () => windows, ...handlers.handlers },
  });
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  return core;
}

/** The orbs plus the shell's core bootstrap (notifications and saved preferences). */
function BootstrappedOrbs() {
  useCoreBootstrap();
  return <QuotaOrbs placement={ALL_TOP} />;
}

async function orb(provider: ProviderId, state?: string) {
  const el = await screen.findByTestId(`quota-orb-${provider}`);
  if (state) {
    await waitFor(() => expect(el.dataset.orbState).toBe(state));
  }
  return el;
}

async function openTooltip(user: ReturnType<typeof userEvent.setup>, provider: ProviderId) {
  await user.hover(await orb(provider));
  return screen.findByRole('dialog');
}

describe('QuotaOrbs', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useQuotaFaultStore.getState().clear();
  });

  it.each([
    [0.7, 'ok', false],
    [0.3, 'attention', false],
    [0.19, 'critical', true],
  ] as const)('observed at %s remaining is %s (pulse: %s)', async (remaining, level, pulse) => {
    setup([quotaWindow({ remainingFraction: remaining, usedPct: null })]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    expect(el.dataset.level).toBe(level);
    expect(el.classList.contains('hs-orb-low')).toBe(pulse);
    expect(el.getAttribute('aria-label')).toContain(
      createFormatters('pt-BR').percent(remaining, { maximumFractionDigits: 0 }),
    );
  });

  it('draws the arc with the remaining fraction', async () => {
    setup([quotaWindow({ remainingFraction: 0.5, usedPct: null })]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    const arc = within(el).getByTestId('orb-arc');
    const [filled, total] = (arc.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
    expect((filled ?? 0) / (total ?? 1)).toBeCloseTo(0.5, 5);
  });

  it('unavailable shows a dashed hollow orb and the reason in the tooltip, never 0%', async () => {
    const user = userEvent.setup();
    setup([unavailable('codex', 'auth_required')]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'unavailable');
    expect(el.querySelector('circle[stroke-dasharray]')).not.toBeNull();
    expect(within(el).queryByTestId('orb-arc')).toBeNull();
    expect(el.getAttribute('aria-label')).not.toMatch(/\d+\s?%/);
    const tip = await openTooltip(user, 'codex');
    expect(tip.textContent).toContain('Autenticação necessária');
    expect(tip.textContent).not.toMatch(/\b0\s?%/);
  });

  it('shows an unknown reason code raw, as a detail', async () => {
    const user = userEvent.setup();
    setup([unavailable('codex', 'weird_new_reason')]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await orb('codex', 'unavailable');
    const tip = await openTooltip(user, 'codex');
    expect(tip.textContent).toContain('Detalhe: weird_new_reason');
  });

  it('not_applicable is explained in the tooltip and is not a number', async () => {
    const user = userEvent.setup();
    setup([
      quotaWindow({
        providerId: 'antigravity',
        bucket: 'gemini',
        state: 'not_applicable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason: 'plan_window_not_applicable',
      }),
    ]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('antigravity', 'not_applicable');
    expect(el.getAttribute('aria-label')).toContain('não aplicável');
    const tip = await openTooltip(user, 'antigravity');
    expect(tip.textContent).toContain('Não aplicável');
    expect(tip.textContent).toContain('Janela não se aplica a este plano');
  });

  it('a harness without any window reads "sem leitura", not 0%', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('claude', 'no_reading');
    expect(el.getAttribute('aria-label')).toBe('Claude Code: sem leitura de cota');
    const tip = await openTooltip(user, 'claude');
    expect(tip.textContent).toContain('Ainda não há leitura de cota');
    expect(tip.textContent).not.toMatch(/\b0\s?%/);
  });

  it('the tooltip lists the 5h and weekly windows with relative reset, source and read time', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    setup([
      quotaWindow({
        window: '5h',
        remainingFraction: 0.62,
        usedPct: null,
        resetsAt: new Date(now + 2 * HOUR).toISOString(),
        readAt: new Date(now - 5 * 60_000).toISOString(),
      }),
      quotaWindow({
        window: '7d',
        remainingFraction: 0.9,
        usedPct: null,
        resetsAt: new Date(now + 72 * HOUR).toISOString(),
        readAt: new Date(now - 5 * 60_000).toISOString(),
      }),
    ]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await orb('codex', 'observed');
    const tip = await openTooltip(user, 'codex');
    const fmt = createFormatters('pt-BR');
    const five = within(tip).getByTestId('quota-window-codex-5h');
    const weekly = within(tip).getByTestId('quota-window-codex-7d');
    expect(five.textContent).toContain('Janela 5h');
    expect(five.textContent).toContain('62% disponível');
    expect(five.textContent).toContain(`renova ${fmt.relative(2, 'hour')}`);
    expect(five.textContent).toContain('Fonte: codex-appserver');
    expect(five.textContent).toContain(`lida ${fmt.relative(-5, 'minute')}`);
    expect(weekly.textContent).toContain('Janela 7d');
    expect(weekly.textContent).toContain('90% disponível');
    expect(weekly.textContent).toContain(`renova ${fmt.relative(3, 'day')}`);
  });

  it('opens on keyboard focus as a non-modal dialog and closes on Escape', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    expect(el.getAttribute('aria-expanded')).toBe('false');
    expect(el.getAttribute('aria-describedby')).toBeTruthy();
    await act(async () => el.focus());
    const card = await screen.findByRole('dialog');
    expect(card.getAttribute('aria-modal')).toBe('false');
    expect(card.getAttribute('aria-label')).toBe('Detalhes da cota do Codex CLI');
    expect(el.getAttribute('aria-expanded')).toBe('true');
    expect(el.getAttribute('aria-controls')).toBe(card.id);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keyboard path: Enter pins the card, Tab reaches Atualizar, Escape returns focus to the orb', async () => {
    const user = userEvent.setup();
    const core = setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    await act(async () => el.focus());
    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog');
    // Enter pins the card; it does not navigate to Insights.
    expect(useLayoutStore.getState().editor.activeTabId).not.toBe('insights');
    await user.tab();
    const refresh = within(card).getByRole('button', { name: 'Atualizar' });
    expect(document.activeElement).toBe(refresh);
    await user.keyboard('{Enter}');
    expect(core.calls('quota.refresh')).toEqual([{ provider: 'codex' }]);
    expect(screen.getByRole('dialog')).toBe(card);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(el);
  });

  it('a pinned card closes when focus moves out of it', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    await act(async () => el.focus());
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog');
    await user.tab();
    await user.tab();
    await user.tab();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(el);
  });

  it('mouse hover still opens the card without pinning it', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await user.hover(await orb('codex', 'observed'));
    await screen.findByRole('dialog');
    await user.unhover(await orb('codex'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Atualizar calls quota.refresh for that harness and shows the fresh reading', async () => {
    const user = userEvent.setup();
    const core = setup([quotaWindow({ remainingFraction: 0.7, usedPct: null })], {
      handlers: {
        'quota.refresh': () => [quotaWindow({ remainingFraction: 0.1, usedPct: null })],
      },
    });
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await orb('codex', 'observed');
    const tip = await openTooltip(user, 'codex');
    await user.click(within(tip).getByRole('button', { name: 'Atualizar' }));
    expect(core.calls('quota.refresh')).toEqual([{ provider: 'codex' }]);
    await waitFor(async () => expect((await orb('codex')).dataset.level).toBe('critical'));
  });

  it('E_SCHEDULER_UNAVAILABLE becomes an explicit error state on the orbs and in the tooltip', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()], {
      handlers: {
        'quota.refresh': () => {
          throw rpcError('E_SCHEDULER_UNAVAILABLE', 'no scheduler');
        },
      },
    });
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await orb('codex', 'observed');
    const tip = await openTooltip(user, 'codex');
    await user.click(within(tip).getByRole('button', { name: 'Atualizar' }));
    for (const provider of ['codex', 'antigravity', 'claude'] as const) {
      await orb(provider, 'error');
    }
    expect((await orb('codex')).getAttribute('aria-label')).toBe(
      'Codex CLI: falha na leitura de cota',
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'O core não tem o leitor de cota em execução',
    );
  });

  it('follows quota.updated notifications without a new quota.list', async () => {
    let core: FakeCore | undefined;
    core = setup([quotaWindow({ remainingFraction: 0.7, usedPct: null })]);
    renderWithQuery(<BootstrappedOrbs />);
    const el = await orb('codex', 'observed');
    expect(el.dataset.level).toBe('ok');
    await act(async () => {
      core?.emitNotification({
        method: 'quota.updated',
        params: {
          kind: 'delta',
          providerId: 'codex',
          windows: [quotaWindow({ remainingFraction: 0.1, usedPct: null })],
        },
      });
    });
    await waitFor(() => expect(el.dataset.level).toBe('critical'));
    expect(core.calls('quota.list')).toHaveLength(1);
  });

  it('a pane placement leaves a hollow marker with the Agent Dock tooltip', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(
      <QuotaOrbs placement={{ ...ALL_TOP, claude: { kind: 'pane', paneId: 's1' } }} />,
    );
    const ghost = await orb('claude', 'ghost');
    expect(ghost.getAttribute('aria-label')).toBe('Claude Code: cota exibida no Agent Dock');
    expect(within(ghost).queryByTestId('orb-arc')).toBeNull();
    const tip = await openTooltip(user, 'claude');
    expect(tip.textContent).toContain('Cota exibida no Agent Dock');
    expect((await orb('codex')).dataset.orbState).not.toBe('ghost');
  });

  it('is compact by default, toggles to percent and persists quota_orb_mode', async () => {
    const user = userEvent.setup();
    const core = setup([quotaWindow({ remainingFraction: 0.62, usedPct: null })]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    const el = await orb('codex', 'observed');
    expect(el.textContent).toBe('');
    await user.click(screen.getByRole('button', { name: 'Mostrar círculos com percentual' }));
    expect(core.calls('settings.set')).toContainEqual({ key: 'quota_orb_mode', value: 'percent' });
    expect(el.textContent).toBe('62%');
    expect((await orb('claude')).textContent).toBe('—');
    await user.click(screen.getByRole('button', { name: 'Mostrar só os círculos' }));
    expect(core.settings.get('quota_orb_mode')).toBe('compact');
    expect(el.textContent).toBe('');
  });

  it('hydrates the mode from the saved setting', async () => {
    setup([quotaWindow({ remainingFraction: 0.62, usedPct: null })], {
      settings: { quota_orb_mode: 'percent' },
    });
    renderWithQuery(<BootstrappedOrbs />);
    await waitFor(async () => expect((await orb('codex')).textContent).toBe('62%'));
  });

  it('clicking an orb opens the Insights tab', async () => {
    const user = userEvent.setup();
    setup([quotaWindow()]);
    renderWithQuery(<QuotaOrbs placement={ALL_TOP} />);
    await user.click(await orb('codex', 'observed'));
    expect(useLayoutStore.getState().editor.activeTabId).toBe('insights');
  });

  it('pulses only below 20% and the pulse is disabled under prefers-reduced-motion', () => {
    const css = readFileSync(join(__dirname, '..', 'styles', 'workspace.css'), 'utf8');
    expect(css).toMatch(/\.hs-orb-low svg \.hs-orb-core\s*\{[^}]*animation: hs-breathe/);
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\s*\{[^}]*\.hs-orb-low svg \.hs-orb-core[^}]*animation: none/,
    );
  });
});

describe('PaneQuotaOrb', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useQuotaFaultStore.getState().clear();
  });

  it('shows the harness circle with the shared-quota note', async () => {
    const user = userEvent.setup();
    setup([quotaWindow({ providerId: 'claude', remainingFraction: 0.35, usedPct: null })]);
    renderWithQuery(<PaneQuotaOrb provider="claude" />);
    const el = await orb('claude', 'observed');
    expect(el.dataset.level).toBe('attention');
    const tip = await openTooltip(user, 'claude');
    expect(tip.textContent).toContain('Cota compartilhada pelo harness');
  });
});

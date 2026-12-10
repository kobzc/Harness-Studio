import type { QuotaWindow } from '@hs/protocol';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useUiStore } from '../store/ui';
import { installFakeCore, renderWithQuery } from '../workspace/test-utils';
import { resetFirstUsefulDataForTests } from './firstUsefulData';
import { quotaWindow } from './fixtures';
import { QuotaOrb } from './QuotaOrb';

const unavailable = quotaWindow({
  state: 'unavailable',
  usedPct: null,
  remainingFraction: null,
  resetsAt: null,
  reason: 'not_logged_in',
});

function setup(windows: QuotaWindow[]) {
  const core = installFakeCore({ handlers: { 'quota.list': () => windows } });
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  return core;
}

const marks = (core: ReturnType<typeof installFakeCore>) => core.calls('perf.mark');

describe('perf.mark first-useful-data (D-05)', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
    resetFirstUsefulDataForTests();
  });

  it('does not emit for an empty quota list', async () => {
    const core = setup([]);
    renderWithQuery(<QuotaOrb provider="codex" />);
    const orb = await screen.findByTestId('quota-orb-codex');
    await waitFor(() => expect(core.calls('quota.list').length).toBe(1));
    expect(orb.dataset.orbState).toBe('no_reading');
    expect(marks(core)).toEqual([]);
  });

  it('does not emit when every window is unavailable', async () => {
    const core = setup([unavailable]);
    renderWithQuery(<QuotaOrb provider="codex" />);
    await waitFor(() =>
      expect(screen.getByTestId('quota-orb-codex').dataset.orbState).toBe('unavailable'),
    );
    expect(marks(core)).toEqual([]);
  });

  it('emits exactly once after an observed window is displayed, and never again', async () => {
    const core = setup([
      quotaWindow({ resetsAt: null }),
      quotaWindow({ providerId: 'claude', bucket: 'claude', resetsAt: null }),
    ]);
    renderWithQuery(
      <>
        <QuotaOrb provider="codex" />
        <QuotaOrb provider="claude" />
      </>,
    );
    await waitFor(() => expect(marks(core).length).toBe(1));
    expect(marks(core)[0]).toMatchObject({ name: 'first-useful-data' });
    expect(typeof marks(core)[0]?.ms).toBe('number');

    // A second orb render (remount) after the guard must not emit again.
    renderWithQuery(<QuotaOrb provider="codex" />);
    await screen.findAllByTestId('quota-orb-codex');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(marks(core).length).toBe(1);
  });

  it('shows an expired observation as unavailable without marking first useful data', async () => {
    const expired = quotaWindow({ resetsAt: new Date(Date.now() - 60_000).toISOString() });
    const core = setup([expired]);
    renderWithQuery(<QuotaOrb provider="codex" />);
    await waitFor(() =>
      expect(screen.getByTestId('quota-orb-codex').dataset.orbState).toBe('unavailable'),
    );
    expect(marks(core)).toEqual([]);
  });

  it('does not emit for test-seam windows that did not come from the core', async () => {
    const core = setup([]);
    renderWithQuery(<QuotaOrb provider="codex" windows={[quotaWindow()]} />);
    await screen.findByTestId('quota-orb-codex');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(marks(core)).toEqual([]);
  });
});

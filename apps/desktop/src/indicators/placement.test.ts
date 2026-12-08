import type { ProviderId } from '@hs/protocol';
import { describe, expect, it } from 'vitest';
import { type QuotaPlacement, type QuotaPlacementInput, selectQuotaPlacement } from './placement';

const TOP: QuotaPlacement = { kind: 'top' };
const pane = (paneId: string): QuotaPlacement => ({ kind: 'pane', paneId });
const p = (id: string, provider: ProviderId | null, visible = true) => ({ id, provider, visible });

interface Case {
  name: string;
  input: QuotaPlacementInput;
  expected: Record<ProviderId, QuotaPlacement>;
}

const CASES: Case[] = [
  {
    name: 'no panes: everything on top',
    input: { dockVisible: true, panes: [] },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'only the Dispatcher (no provider): everything on top',
    input: { dockVisible: true, panes: [p('dispatcher', null)] },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'a visible claude pane takes claude',
    input: { dockVisible: true, panes: [p('s1', 'claude')] },
    expected: { codex: TOP, antigravity: TOP, claude: pane('s1') },
  },
  {
    name: 'hidden dock: everything on top',
    input: { dockVisible: false, panes: [p('s1', 'claude'), p('s2', 'codex')] },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'collapsed dock still counts as visible (the collapsed header keeps the orb)',
    input: { dockVisible: true, dockCollapsed: true, panes: [p('s1', 'codex')] },
    expected: { codex: pane('s1'), antigravity: TOP, claude: TOP },
  },
  {
    name: 'a non-visible pane does not take the orb',
    input: { dockVisible: true, panes: [p('s1', 'codex', false)] },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'several panes of one provider: the first visible one wins',
    input: {
      dockVisible: true,
      panes: [p('s1', 'claude', false), p('s2', 'claude'), p('s3', 'claude')],
    },
    expected: { codex: TOP, antigravity: TOP, claude: pane('s2') },
  },
  {
    name: 'a maximized pane is the only visible one',
    input: {
      dockVisible: true,
      maximizedPaneId: 's2',
      panes: [p('s1', 'codex'), p('s2', 'claude'), p('s3', 'antigravity')],
    },
    expected: { codex: TOP, antigravity: TOP, claude: pane('s2') },
  },
  {
    name: 'a maximized pane that is not visible leaves everything on top',
    input: {
      dockVisible: true,
      maximizedPaneId: 's2',
      panes: [p('s1', 'codex'), p('s2', 'claude', false)],
    },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'an unknown maximized id leaves everything on top',
    input: { dockVisible: true, maximizedPaneId: 'ghost', panes: [p('s1', 'codex')] },
    expected: { codex: TOP, antigravity: TOP, claude: TOP },
  },
  {
    name: 'null maximized id: every visible pane counts',
    input: {
      dockVisible: true,
      maximizedPaneId: null,
      panes: [p('s1', 'codex'), p('s2', 'antigravity'), p('s3', 'claude')],
    },
    expected: { codex: pane('s1'), antigravity: pane('s2'), claude: pane('s3') },
  },
];

describe('selectQuotaPlacement', () => {
  it.each(CASES)('$name', ({ input, expected }) => {
    expect(selectQuotaPlacement(input)).toEqual(expected);
  });

  it('does not mutate its input', () => {
    const input: QuotaPlacementInput = { dockVisible: true, panes: [p('s1', 'codex')] };
    const copy = structuredClone(input);
    selectQuotaPlacement(input);
    expect(input).toEqual(copy);
  });
});

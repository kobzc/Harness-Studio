import { beforeEach, describe, expect, it } from 'vitest';
import {
  DISPATCHER_PANE_ID,
  defaultLayout,
  MAX_VISIBLE_SESSION_PANES,
  pickPersistedLayout,
  sanitizeLayout,
  selectVisiblePanes,
  useLayoutStore,
} from './layout';

const store = () => useLayoutStore.getState();
const ids = () => store().dockPanes.map((pane) => pane.id);
const visibleIds = () => selectVisiblePanes(store()).map((pane) => pane.id);

/** Test-only fixture: production never creates a session pane in this phase. */
function openFixtureSession(id: string, provider: 'codex' | 'claude' | 'antigravity' = 'codex') {
  store().addSessionPane({ id, provider });
}

describe('layout store: Dispatcher mode', () => {
  beforeEach(() => store().reset());

  it('defaults to Zero-Cota and persists the selected mode in the layout slice', () => {
    expect(store().dispatcherMode).toBe('zero');
    store().setDispatcherMode('direct');
    expect(store().dispatcherMode).toBe('direct');
    expect(pickPersistedLayout(store()).dispatcherMode).toBe('direct');
  });

  it('falls back to Zero-Cota for an unknown stored mode', () => {
    expect(sanitizeLayout({ dispatcherMode: 'turbo' }).dispatcherMode).toBe('zero');
    expect(sanitizeLayout({ dispatcherMode: 'orchestrator' }).dispatcherMode).toBe('orchestrator');
    expect(defaultLayout().dispatcherMode).toBe('zero');
  });
});

describe('layout store: Agent Dock panes', () => {
  beforeEach(() => store().reset());

  it('starts with no panes; docking the Dispatcher adds its pane, undocking removes it', () => {
    expect(store().dockPanes).toEqual([]);
    store().moveDispatcher('dock');
    expect(store().dockPanes).toEqual([
      expect.objectContaining({
        id: DISPATCHER_PANE_ID,
        kind: 'dispatcher',
        provider: null,
        collapsed: false,
      }),
    ]);
    store().moveDispatcher('tab');
    expect(store().dockPanes).toEqual([]);
  });

  it('keeps the Dispatcher pane first when session panes already exist', () => {
    openFixtureSession('s1');
    store().moveDispatcher('dock');
    expect(ids()).toEqual([DISPATCHER_PANE_ID, 's1']);
  });

  it('collapses and expands a pane without touching the others', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    store().togglePaneCollapsed('s1');
    expect(store().dockPanes.map((pane) => pane.collapsed)).toEqual([true, false]);
    store().togglePaneCollapsed('s1');
    expect(store().dockPanes.map((pane) => pane.collapsed)).toEqual([false, false]);
  });

  it('maximizes one pane and restores it; closing the maximized pane restores the dock', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    store().toggleMaximizePane('s2');
    expect(store().maximizedPaneId).toBe('s2');
    store().toggleMaximizePane('s1');
    expect(store().maximizedPaneId).toBe('s1');
    store().toggleMaximizePane('s1');
    expect(store().maximizedPaneId).toBeNull();
    store().toggleMaximizePane('s2');
    store().closePane('s2');
    expect(store().maximizedPaneId).toBeNull();
  });

  it('moves a pane up and down among the visible panes and ignores the edges', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    store().movePane('s3', -1);
    expect(ids()).toEqual(['s1', 's3', 's2']);
    store().movePane('s1', -1);
    expect(ids()).toEqual(['s1', 's3', 's2']);
    store().movePane('s2', 1);
    expect(ids()).toEqual(['s1', 's3', 's2']);
    store().movePane('s1', 1);
    expect(ids()).toEqual(['s3', 's1', 's2']);
  });

  it('reorders by dropping a pane on another pane', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    store().reorderPane('s3', 's1');
    expect(ids()).toEqual(['s3', 's1', 's2']);
    store().reorderPane('s3', 's2');
    expect(ids()).toEqual(['s1', 's2', 's3']);
    store().reorderPane('s1', 'missing');
    expect(ids()).toEqual(['s1', 's2', 's3']);
  });

  it('closing a pane only hides it (the pane stays listed, not visible)', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    store().closePane('s1');
    expect(ids()).toEqual(['s1', 's2']);
    expect(visibleIds()).toEqual(['s2']);
  });

  it('never closes the Dispatcher pane (it returns to the tabs through the dock control)', () => {
    store().moveDispatcher('dock');
    store().closePane(DISPATCHER_PANE_ID);
    expect(visibleIds()).toEqual([DISPATCHER_PANE_ID]);
  });

  it('shows at most 3 session panes: opening a 4th hides the oldest visible one', () => {
    expect(MAX_VISIBLE_SESSION_PANES).toBe(3);
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    expect(visibleIds()).toEqual(['s1', 's2', 's3']);
    openFixtureSession('s4');
    expect(visibleIds()).toEqual(['s2', 's3', 's4']);
    expect(ids()).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('"oldest" follows the order panes were opened, not their position after a reorder', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    store().movePane('s3', -1);
    store().movePane('s3', -1);
    expect(ids()).toEqual(['s3', 's1', 's2']);
    openFixtureSession('s4');
    expect(visibleIds()).toEqual(['s3', 's2', 's4']);
  });

  it('reopening a hidden pane shows it again and may replace the oldest visible', () => {
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    store().closePane('s1');
    openFixtureSession('s4');
    expect(visibleIds()).toEqual(['s2', 's3', 's4']);
    openFixtureSession('s1');
    expect(visibleIds()).toEqual(['s3', 's4', 's1']);
  });

  it('does not count the Dispatcher pane against the 3 session panes', () => {
    store().moveDispatcher('dock');
    openFixtureSession('s1');
    openFixtureSession('s2');
    openFixtureSession('s3');
    expect(visibleIds()).toEqual([DISPATCHER_PANE_ID, 's1', 's2', 's3']);
  });
});

describe('layout store: panes persistence and sanitize', () => {
  beforeEach(() => store().reset());

  it('persists the pane order, collapsed state and maximized pane', () => {
    store().moveDispatcher('dock');
    openFixtureSession('s1', 'claude');
    openFixtureSession('s2', 'codex');
    store().togglePaneCollapsed('s1');
    store().movePane('s2', -1);
    store().toggleMaximizePane('s2');
    const persisted = pickPersistedLayout(store());
    expect(persisted.dockPanes.map((pane) => pane.id)).toEqual([DISPATCHER_PANE_ID, 's2', 's1']);
    expect(persisted.dockPanes.find((pane) => pane.id === 's1')?.collapsed).toBe(true);
    expect(persisted.maximizedPaneId).toBe('s2');

    const restored = sanitizeLayout(JSON.parse(JSON.stringify(persisted)));
    expect(restored.dockPanes).toEqual(persisted.dockPanes);
    expect(restored.maximizedPaneId).toBe('s2');
  });

  it('drops malformed panes, duplicates and unknown providers', () => {
    const layout = sanitizeLayout({
      dispatcherLocation: 'tab',
      dockPanes: [
        null,
        { id: '', kind: 'session', provider: 'codex', collapsed: false },
        { id: 'a', kind: 'session', provider: 'gemini', collapsed: false },
        { id: 'b', kind: 'weird', provider: 'codex', collapsed: false },
        { id: 'c', kind: 'session', provider: 'codex', collapsed: 'yes' },
        { id: 'c', kind: 'session', provider: 'claude', collapsed: true },
      ],
    });
    expect(layout.dockPanes.map((pane) => pane.id)).toEqual(['c']);
    expect(layout.dockPanes[0]).toMatchObject({
      provider: 'codex',
      collapsed: false,
      hidden: false,
    });
  });

  it('keeps the Dispatcher pane in sync with dispatcherLocation', () => {
    const docked = sanitizeLayout({ dispatcherLocation: 'dock', dockPanes: [] });
    expect(docked.dockPanes.map((pane) => pane.id)).toEqual([DISPATCHER_PANE_ID]);
    const tabbed = sanitizeLayout({
      dispatcherLocation: 'tab',
      dockPanes: [{ id: DISPATCHER_PANE_ID, kind: 'dispatcher', provider: null, collapsed: false }],
    });
    expect(tabbed.dockPanes).toEqual([]);
  });

  it('clears a maximized id that is not a visible pane and enforces the 3-pane limit', () => {
    const layout = sanitizeLayout({
      dispatcherLocation: 'tab',
      maximizedPaneId: 'ghost',
      dockPanes: ['s1', 's2', 's3', 's4'].map((id, index) => ({
        id,
        kind: 'session',
        provider: 'codex',
        collapsed: false,
        hidden: false,
        openedSeq: index,
      })),
    });
    expect(layout.maximizedPaneId).toBeNull();
    expect(layout.dockPanes.filter((pane) => !pane.hidden).map((pane) => pane.id)).toEqual([
      's2',
      's3',
      's4',
    ]);
  });

  it('applyLayout restores panes into the store', () => {
    store().applyLayout(
      sanitizeLayout({
        dispatcherLocation: 'dock',
        dispatcherMode: 'orchestrator',
        dockPanes: [
          { id: DISPATCHER_PANE_ID, kind: 'dispatcher', provider: null, collapsed: true },
        ],
      }),
    );
    expect(store().dispatcherMode).toBe('orchestrator');
    expect(store().dockPanes[0]).toMatchObject({ id: DISPATCHER_PANE_ID, collapsed: true });
  });
});

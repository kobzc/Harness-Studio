import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLayoutPersistence,
  DEFAULT_DOCK_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DOCK_WIDTH_BOUNDS,
  defaultLayout,
  layoutKeyFor,
  MOUNTED_TAB_LIMIT,
  type ProjectLayout,
  pickPersistedLayout,
  SIDEBAR_WIDTH_BOUNDS,
  sanitizeLayout,
  selectMountedTabIds,
  useLayoutStore,
} from './layout';

const store = () => useLayoutStore.getState();

describe('layout store', () => {
  beforeEach(() => {
    store().reset();
  });

  it('starts with the Dispatcher tab, the Explorer side bar and the Agent Dock at default widths', () => {
    const layout = pickPersistedLayout(store());
    expect(layout).toEqual(defaultLayout());
    expect(layout.editor.tabs.map((tab) => tab.id)).toEqual(['dispatcher']);
    expect(layout.editor.activeTabId).toBe('dispatcher');
    expect(layout.sidebar).toEqual({
      visible: true,
      width: DEFAULT_SIDEBAR_WIDTH,
      activity: 'explorer',
    });
    expect(layout.dock).toEqual({ visible: true, width: DEFAULT_DOCK_WIDTH });
    expect(layout.dispatcherLocation).toBe('tab');
    expect(DEFAULT_SIDEBAR_WIDTH).toBe(260);
    expect(DEFAULT_DOCK_WIDTH).toBe(380);
  });

  it('clamps the side bar to 180–480 px and the dock to 280–720 px, and restores defaults', () => {
    expect(SIDEBAR_WIDTH_BOUNDS).toEqual({ min: 180, max: 480 });
    expect(DOCK_WIDTH_BOUNDS).toEqual({ min: 280, max: 720 });

    store().setSidebarWidth(100);
    expect(store().sidebar.width).toBe(180);
    store().setSidebarWidth(999);
    expect(store().sidebar.width).toBe(480);
    store().setSidebarWidth(300);
    expect(store().sidebar.width).toBe(300);
    store().resetSidebarWidth();
    expect(store().sidebar.width).toBe(260);

    store().setDockWidth(10);
    expect(store().dock.width).toBe(280);
    store().setDockWidth(5000);
    expect(store().dock.width).toBe(720);
    store().resetDockWidth();
    expect(store().dock.width).toBe(380);
  });

  it('toggles the side bar and the dock', () => {
    store().toggleSidebar();
    expect(store().sidebar.visible).toBe(false);
    store().toggleSidebar();
    expect(store().sidebar.visible).toBe(true);
    store().toggleDock();
    expect(store().dock.visible).toBe(false);
  });

  it('side-bar activities switch the side bar; selecting the current one hides it', () => {
    store().selectActivity('sessions');
    expect(store().sidebar).toMatchObject({ visible: true, activity: 'sessions' });
    store().selectActivity('sessions');
    expect(store().sidebar.visible).toBe(false);
    store().selectActivity('explorer');
    expect(store().sidebar).toMatchObject({ visible: true, activity: 'explorer' });
  });

  it('showSidebar reveals an activity without toggling it off', () => {
    store().showSidebar('sessions');
    store().showSidebar('sessions');
    expect(store().sidebar).toMatchObject({ visible: true, activity: 'sessions' });
  });

  it('tab activities open (or focus) their typed tab without touching the side bar', () => {
    store().selectActivity('routing');
    store().selectActivity('insights');
    store().selectActivity('settings');
    expect(store().editor.tabs.map((tab) => [tab.id, tab.kind])).toEqual([
      ['dispatcher', 'dispatcher'],
      ['routing', 'routing'],
      ['insights', 'insights'],
      ['settings', 'settings'],
    ]);
    expect(store().editor.activeTabId).toBe('settings');
    store().selectActivity('routing');
    expect(store().editor.tabs).toHaveLength(4);
    expect(store().editor.activeTabId).toBe('routing');
    expect(store().sidebar.activity).toBe('explorer');
  });

  it('closes tabs, activating the most recently used one; the Dispatcher tab is not closable', () => {
    store().openTab({ id: 'routing', kind: 'routing', title: 'routing' });
    store().openTab({ id: 'report', kind: 'report', title: 'report' });
    store().activateTab('routing');
    store().activateTab('report');
    store().closeTab('report');
    expect(store().editor.activeTabId).toBe('routing');
    store().closeTab('dispatcher');
    expect(store().editor.tabs.map((tab) => tab.id)).toEqual(['dispatcher', 'routing']);
    store().closeActiveTab();
    expect(store().editor.tabs.map((tab) => tab.id)).toEqual(['dispatcher']);
    expect(store().editor.activeTabId).toBe('dispatcher');
  });

  it('keeps at most 8 tabs mounted, always including the active one (LRU unmounts the rest)', () => {
    expect(MOUNTED_TAB_LIMIT).toBe(8);
    for (let i = 1; i <= 10; i += 1) {
      store().openTab({ id: `file:f${i}.ts`, kind: 'file', title: `f${i}.ts`, path: `f${i}.ts` });
    }
    const mounted = selectMountedTabIds(store());
    expect(mounted).toHaveLength(8);
    expect(mounted).toContain('file:f10.ts');
    expect(mounted).not.toContain('dispatcher');
    expect(mounted).not.toContain('file:f1.ts');

    store().activateTab('file:f1.ts');
    const remounted = selectMountedTabIds(store());
    expect(remounted).toContain('file:f1.ts');
    expect(remounted).not.toContain('file:f2.ts');
    // Unmounted tabs keep their serializable state in the store.
    expect(store().editor.tabs.find((tab) => tab.id === 'file:f2.ts')).toEqual({
      id: 'file:f2.ts',
      kind: 'file',
      title: 'f2.ts',
      path: 'f2.ts',
    });
  });

  it('moves the Dispatcher between its tab and the Agent Dock', () => {
    store().openTab({ id: 'routing', kind: 'routing', title: 'routing' });
    store().toggleDock();
    store().moveDispatcher('dock');
    expect(store().dispatcherLocation).toBe('dock');
    expect(store().dock.visible).toBe(true);
    expect(store().editor.tabs.map((tab) => tab.id)).toEqual(['routing']);
    expect(store().editor.activeTabId).toBe('routing');

    store().moveDispatcher('tab');
    expect(store().dispatcherLocation).toBe('tab');
    expect(store().editor.tabs[0]?.id).toBe('dispatcher');
    expect(store().editor.activeTabId).toBe('dispatcher');
  });

  it('registers one dispatcher target element per location and ignores stale unregisters', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    store().registerDispatcherTarget('tab', a);
    store().registerDispatcherTarget('dock', b);
    expect(store().dispatcherTargets).toEqual({ tab: a, dock: b });
    store().unregisterDispatcherTarget('tab', document.createElement('div'));
    expect(store().dispatcherTargets.tab).toBe(a);
    store().unregisterDispatcherTarget('tab', a);
    expect(store().dispatcherTargets.tab).toBeUndefined();
  });
});

describe('sanitizeLayout', () => {
  it('falls back to defaults for garbage', () => {
    expect(sanitizeLayout(null)).toEqual(defaultLayout());
    expect(sanitizeLayout('x')).toEqual(defaultLayout());
    expect(sanitizeLayout({ sidebar: 3, editor: { tabs: 'no' } })).toEqual(defaultLayout());
  });

  it('clamps widths, drops unknown tab kinds and duplicates, and keeps the Dispatcher consistent', () => {
    const layout = sanitizeLayout({
      sidebar: { visible: false, width: 9999, activity: 'nope' },
      dock: { visible: true, width: 1 },
      editor: {
        tabs: [
          { id: 'routing', kind: 'routing', title: 'routing', extra: () => 1 },
          { id: 'routing', kind: 'routing', title: 'dup' },
          { id: 'x', kind: 'radar', title: 'x' },
          { id: 7, kind: 'file', title: 'bad' },
        ],
        activeTabId: 'missing',
      },
      dispatcherLocation: 'tab',
    });
    expect(layout.sidebar).toEqual({ visible: false, width: 480, activity: 'explorer' });
    expect(layout.dock).toEqual({ visible: true, width: 280 });
    expect(layout.editor.tabs).toEqual([
      { id: 'dispatcher', kind: 'dispatcher', title: 'dispatcher' },
      { id: 'routing', kind: 'routing', title: 'routing' },
    ]);
    expect(layout.editor.activeTabId).toBe('dispatcher');

    const docked = sanitizeLayout({
      ...layout,
      dispatcherLocation: 'dock',
      editor: { tabs: layout.editor.tabs, activeTabId: 'dispatcher' },
    });
    expect(docked.editor.tabs.map((tab) => tab.id)).toEqual(['routing']);
    expect(docked.editor.activeTabId).toBe('routing');
  });
});

describe('layout persistence', () => {
  const saved = new Map<string, unknown>();
  const io = {
    load: vi.fn(async (key: string) => (saved.has(key) ? structuredClone(saved.get(key)) : null)),
    save: vi.fn(async (key: string, value: unknown) => {
      saved.set(key, structuredClone(value));
    }),
  };

  beforeEach(() => {
    vi.useFakeTimers();
    saved.clear();
    io.load.mockClear();
    io.save.mockClear();
    store().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses layout:<projectId> keys and layout:_none without a project', () => {
    expect(layoutKeyFor('p1')).toBe('layout:p1');
    expect(layoutKeyFor(null)).toBe('layout:_none');
  });

  it('saves the per-project slice 500 ms after the last change (debounced)', async () => {
    const persistence = createLayoutPersistence(io);
    await persistence.activate('p1');
    expect(io.load).toHaveBeenCalledWith('layout:p1');

    store().setSidebarWidth(300);
    store().setSidebarWidth(320);
    await vi.advanceTimersByTimeAsync(499);
    expect(io.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(io.save).toHaveBeenCalledTimes(1);
    expect(io.save).toHaveBeenCalledWith('layout:p1', pickPersistedLayout(store()));
    expect((saved.get('layout:p1') as ProjectLayout).sidebar.width).toBe(320);

    // Non-persisted changes (dispatcher target registration) do not write.
    store().registerDispatcherTarget('tab', document.createElement('div'));
    await vi.advanceTimersByTimeAsync(600);
    expect(io.save).toHaveBeenCalledTimes(1);
    persistence.dispose();
  });

  it('reloading the store restores the saved layout', async () => {
    const first = createLayoutPersistence(io);
    await first.activate('p1');
    store().openTab({ id: 'routing', kind: 'routing', title: 'routing' });
    store().setDockWidth(500);
    store().moveDispatcher('dock');
    first.dispose(); // flushes the pending save
    const expected = pickPersistedLayout(store());

    store().reset();
    expect(pickPersistedLayout(store())).toEqual(defaultLayout());

    const second = createLayoutPersistence(io);
    await second.activate('p1');
    expect(pickPersistedLayout(store())).toEqual(expected);
    second.dispose();
  });

  it('switching projects saves the old layout and isolates the new one', async () => {
    const persistence = createLayoutPersistence(io);
    await persistence.activate('p1');
    store().setSidebarWidth(400);
    store().openTab({ id: 'settings', kind: 'settings', title: 'settings' });

    await persistence.activate('p2');
    expect((saved.get('layout:p1') as ProjectLayout).sidebar.width).toBe(400);
    expect(pickPersistedLayout(store())).toEqual(defaultLayout());

    store().toggleSidebar();
    await vi.advanceTimersByTimeAsync(500);
    expect((saved.get('layout:p2') as ProjectLayout).sidebar.visible).toBe(false);
    expect((saved.get('layout:p1') as ProjectLayout).sidebar.visible).toBe(true);

    await persistence.activate('p1');
    expect(store().sidebar).toMatchObject({ visible: true, width: 400 });
    expect(store().editor.activeTabId).toBe('settings');

    await persistence.activate(null);
    expect(io.load).toHaveBeenLastCalledWith('layout:_none');
    persistence.dispose();
  });

  it('flush resolves only after a change made within the debounce window is stored (I1 exit)', async () => {
    const persistence = createLayoutPersistence(io);
    await persistence.activate('p1');
    let release: () => void = () => {};
    io.save.mockImplementationOnce(
      (key: string, value: unknown) =>
        new Promise<void>((resolve) => {
          release = () => {
            saved.set(key, value);
            resolve();
          };
        }),
    );
    store().setSidebarWidth(333);
    let flushed = false;
    const done = persistence.flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(io.save).toHaveBeenCalledTimes(1);
    expect(flushed).toBe(false);
    release();
    await done;
    expect((saved.get('layout:p1') as ProjectLayout).sidebar.width).toBe(333);
    // Nothing pending: resolves at once without writing.
    await persistence.flush();
    expect(io.save).toHaveBeenCalledTimes(1);
    persistence.dispose();
  });

  it('retries a failed save on the next flush instead of dropping the change', async () => {
    const persistence = createLayoutPersistence(io);
    await persistence.activate('p1');
    io.save.mockRejectedValueOnce(new Error('core restarting'));
    store().toggleDock();
    await vi.advanceTimersByTimeAsync(500);
    expect(io.save).toHaveBeenCalledTimes(1);
    expect(saved.has('layout:p1')).toBe(false);

    // No further layout change: the next flush still writes the unsaved layout.
    persistence.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(io.save).toHaveBeenCalledTimes(2);
    expect((saved.get('layout:p1') as ProjectLayout).dock.visible).toBe(false);

    // Once saved, an unchanged layout is not written again.
    persistence.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(io.save).toHaveBeenCalledTimes(2);
    persistence.dispose();
  });

  it('a failed load never saves over the stored layout, and the next activation retries', async () => {
    const stored = {
      ...defaultLayout(),
      sidebar: { visible: true, width: 420, activity: 'sessions' },
    };
    saved.set('layout:p1', stored);
    io.load.mockRejectedValueOnce(new Error('core down'));
    const persistence = createLayoutPersistence(io);
    await persistence.activate('p1');

    store().toggleDock();
    store().setSidebarWidth(200);
    await vi.advanceTimersByTimeAsync(1000);
    persistence.flush();
    expect(io.save).not.toHaveBeenCalled();
    expect(saved.get('layout:p1')).toEqual(stored);

    await persistence.activate('p1');
    expect(io.load).toHaveBeenCalledTimes(2);
    expect(store().sidebar).toMatchObject({ width: 420, activity: 'sessions' });
    persistence.dispose();
  });

  it('ignores a load that resolves after dispose', async () => {
    let resolveLoad: (value: unknown) => void = () => {};
    io.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const persistence = createLayoutPersistence(io);
    const pending = persistence.activate('p1');
    persistence.dispose();
    resolveLoad({ ...defaultLayout(), dock: { visible: false, width: 600 } });
    await pending;
    expect(store().dock).toEqual({ visible: true, width: 380 });
    store().toggleSidebar();
    await vi.advanceTimersByTimeAsync(1000);
    expect(io.save).not.toHaveBeenCalled();
  });
});

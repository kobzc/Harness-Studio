import { create } from 'zustand';

/**
 * Workspace layout store (ADR-0014, Arquitetura v4 §3–§5).
 *
 * Slices: `sidebar`, `dock`, `editor` (typed tabs) and `dispatcherLocation`. Only these four are
 * persisted, per project, under `settings` key `layout:<projectId>` (`layout:_none` without a
 * project); global preferences keep their own keys in `store/ui.ts`.
 * `dispatcherTargets` (DOM nodes) and `tabOrder` (MRU, drives the mount cap) are runtime only.
 */

export const SIDEBAR_ACTIVITIES = ['explorer', 'sessions'] as const;
export type SidebarActivity = (typeof SIDEBAR_ACTIVITIES)[number];
export const TAB_ACTIVITIES = ['routing', 'insights', 'settings'] as const;
export type TabActivity = (typeof TAB_ACTIVITIES)[number];
export type ActivityId = SidebarActivity | TabActivity;
export const ACTIVITY_IDS: readonly ActivityId[] = [
  'explorer',
  'sessions',
  'routing',
  'insights',
  'settings',
];

export const TAB_KINDS = [
  'dispatcher',
  'file',
  'diff',
  'report',
  'insights',
  'routing',
  'settings',
] as const;
export type TabKind = (typeof TAB_KINDS)[number];

/** Tab kinds that exist at most once; their id equals their kind. */
export const SINGLETON_TAB_KINDS = [
  'dispatcher',
  'report',
  'insights',
  'routing',
  'settings',
] as const;
export type SingletonTabKind = (typeof SINGLETON_TAB_KINDS)[number];

/** Serializable tab reference (only plain fields, so it survives `settings.set`). */
export interface TabRef {
  id: string;
  kind: TabKind;
  title: string;
  /** Project-relative path (`file`, `diff`). */
  path?: string;
  /** Git ref compared against (`diff`). */
  ref?: string;
}

export type DispatcherLocation = 'tab' | 'dock';

export interface ProjectLayout {
  sidebar: { visible: boolean; width: number; activity: SidebarActivity };
  dock: { visible: boolean; width: number };
  editor: { tabs: TabRef[]; activeTabId: string | null };
  dispatcherLocation: DispatcherLocation;
}

export const SIDEBAR_WIDTH_BOUNDS = { min: 180, max: 480 } as const;
export const DOCK_WIDTH_BOUNDS = { min: 280, max: 720 } as const;
export const DEFAULT_SIDEBAR_WIDTH = 260;
export const DEFAULT_DOCK_WIDTH = 380;
export const MOUNTED_TAB_LIMIT = 8;
export const LAYOUT_SAVE_DEBOUNCE_MS = 500;
export const DISPATCHER_TAB_ID = 'dispatcher';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function singletonTab(kind: SingletonTabKind): TabRef {
  return { id: kind, kind, title: kind };
}

export function defaultLayout(): ProjectLayout {
  return {
    sidebar: { visible: true, width: DEFAULT_SIDEBAR_WIDTH, activity: 'explorer' },
    dock: { visible: true, width: DEFAULT_DOCK_WIDTH },
    editor: { tabs: [singletonTab('dispatcher')], activeTabId: DISPATCHER_TAB_ID },
    dispatcherLocation: 'tab',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTabKind(value: unknown): value is TabKind {
  return (TAB_KINDS as readonly unknown[]).includes(value);
}

function sanitizeTab(value: unknown): TabRef | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) {
    return null;
  }
  if (!isTabKind(value.kind) || typeof value.title !== 'string') {
    return null;
  }
  const tab: TabRef = { id: value.id, kind: value.kind, title: value.title };
  if (typeof value.path === 'string') {
    tab.path = value.path;
  }
  if (typeof value.ref === 'string') {
    tab.ref = value.ref;
  }
  return tab;
}

/** Keeps the Dispatcher tab in sync with its location and the active tab valid. */
function normalizeEditor(
  editor: ProjectLayout['editor'],
  location: DispatcherLocation,
): ProjectLayout['editor'] {
  let tabs = editor.tabs.filter((tab) => tab.kind !== 'dispatcher');
  if (location === 'tab') {
    tabs = [singletonTab('dispatcher'), ...tabs];
  }
  const activeTabId = tabs.some((tab) => tab.id === editor.activeTabId)
    ? editor.activeTabId
    : (tabs[0]?.id ?? null);
  return { tabs, activeTabId };
}

/** Validates a stored layout; anything unusable falls back to the default for that field. */
export function sanitizeLayout(value: unknown): ProjectLayout {
  const base = defaultLayout();
  if (!isRecord(value)) {
    return base;
  }

  const sidebar = isRecord(value.sidebar) ? value.sidebar : {};
  const dock = isRecord(value.dock) ? value.dock : {};
  const editor = isRecord(value.editor) ? value.editor : {};
  const location: DispatcherLocation = value.dispatcherLocation === 'dock' ? 'dock' : 'tab';

  const tabs: TabRef[] = [];
  if (Array.isArray(editor.tabs)) {
    for (const raw of editor.tabs) {
      const tab = sanitizeTab(raw);
      if (tab && !tabs.some((existing) => existing.id === tab.id)) {
        tabs.push(tab);
      }
    }
  }

  return {
    sidebar: {
      visible: typeof sidebar.visible === 'boolean' ? sidebar.visible : base.sidebar.visible,
      width:
        typeof sidebar.width === 'number' && Number.isFinite(sidebar.width)
          ? clamp(sidebar.width, SIDEBAR_WIDTH_BOUNDS.min, SIDEBAR_WIDTH_BOUNDS.max)
          : base.sidebar.width,
      activity: (SIDEBAR_ACTIVITIES as readonly unknown[]).includes(sidebar.activity)
        ? (sidebar.activity as SidebarActivity)
        : base.sidebar.activity,
    },
    dock: {
      visible: typeof dock.visible === 'boolean' ? dock.visible : base.dock.visible,
      width:
        typeof dock.width === 'number' && Number.isFinite(dock.width)
          ? clamp(dock.width, DOCK_WIDTH_BOUNDS.min, DOCK_WIDTH_BOUNDS.max)
          : base.dock.width,
    },
    editor: normalizeEditor(
      {
        tabs,
        activeTabId: typeof editor.activeTabId === 'string' ? editor.activeTabId : null,
      },
      location,
    ),
    dispatcherLocation: location,
  };
}

export interface LayoutState extends ProjectLayout {
  /** Tab ids, most recently activated first (runtime only). */
  tabOrder: string[];
  /** One persistent target element per Dispatcher location (runtime only). */
  dispatcherTargets: Partial<Record<DispatcherLocation, HTMLElement>>;
  applyLayout: (layout: ProjectLayout) => void;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  setSidebarVisible: (visible: boolean) => void;
  toggleSidebar: () => void;
  setDockWidth: (width: number) => void;
  resetDockWidth: () => void;
  setDockVisible: (visible: boolean) => void;
  toggleDock: () => void;
  selectActivity: (activity: ActivityId) => void;
  showSidebar: (activity: SidebarActivity) => void;
  openTab: (tab: TabRef) => void;
  activateTab: (id: string) => void;
  closeTab: (id: string) => void;
  closeActiveTab: () => void;
  moveDispatcher: (location: DispatcherLocation) => void;
  focusDispatcher: () => void;
  registerDispatcherTarget: (location: DispatcherLocation, element: HTMLElement) => void;
  unregisterDispatcherTarget: (location: DispatcherLocation, element: HTMLElement) => void;
  reset: () => void;
}

function initialOrder(editor: ProjectLayout['editor']): string[] {
  const ids = editor.tabs.map((tab) => tab.id);
  return editor.activeTabId
    ? [editor.activeTabId, ...ids.filter((id) => id !== editor.activeTabId)]
    : ids;
}

function touch(order: readonly string[], id: string): string[] {
  return [id, ...order.filter((existing) => existing !== id)];
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...defaultLayout(),
  tabOrder: initialOrder(defaultLayout().editor),
  dispatcherTargets: {},

  applyLayout: (layout) => {
    const clean = sanitizeLayout(layout);
    set({ ...clean, tabOrder: initialOrder(clean.editor) });
  },

  setSidebarWidth: (width) =>
    set((s) => ({
      sidebar: {
        ...s.sidebar,
        width: clamp(width, SIDEBAR_WIDTH_BOUNDS.min, SIDEBAR_WIDTH_BOUNDS.max),
      },
    })),
  resetSidebarWidth: () => get().setSidebarWidth(DEFAULT_SIDEBAR_WIDTH),
  setSidebarVisible: (visible) => set((s) => ({ sidebar: { ...s.sidebar, visible } })),
  toggleSidebar: () => set((s) => ({ sidebar: { ...s.sidebar, visible: !s.sidebar.visible } })),

  setDockWidth: (width) =>
    set((s) => ({
      dock: { ...s.dock, width: clamp(width, DOCK_WIDTH_BOUNDS.min, DOCK_WIDTH_BOUNDS.max) },
    })),
  resetDockWidth: () => get().setDockWidth(DEFAULT_DOCK_WIDTH),
  setDockVisible: (visible) => set((s) => ({ dock: { ...s.dock, visible } })),
  toggleDock: () => set((s) => ({ dock: { ...s.dock, visible: !s.dock.visible } })),

  selectActivity: (activity) => {
    if (activity === 'explorer' || activity === 'sessions') {
      const { sidebar } = get();
      const hide = sidebar.visible && sidebar.activity === activity;
      set({ sidebar: { ...sidebar, activity, visible: !hide } });
      return;
    }
    get().openTab(singletonTab(activity));
  },
  showSidebar: (activity) => set((s) => ({ sidebar: { ...s.sidebar, activity, visible: true } })),

  openTab: (tab) =>
    set((s) => {
      const exists = s.editor.tabs.some((existing) => existing.id === tab.id);
      return {
        editor: { tabs: exists ? s.editor.tabs : [...s.editor.tabs, tab], activeTabId: tab.id },
        tabOrder: touch(s.tabOrder, tab.id),
      };
    }),

  activateTab: (id) =>
    set((s) =>
      s.editor.tabs.some((tab) => tab.id === id)
        ? { editor: { ...s.editor, activeTabId: id }, tabOrder: touch(s.tabOrder, id) }
        : {},
    ),

  closeTab: (id) =>
    set((s) => {
      if (id === DISPATCHER_TAB_ID || !s.editor.tabs.some((tab) => tab.id === id)) {
        return {};
      }
      const tabs = s.editor.tabs.filter((tab) => tab.id !== id);
      const tabOrder = s.tabOrder.filter((existing) => existing !== id);
      const activeTabId =
        s.editor.activeTabId === id
          ? (tabOrder.find((existing) => tabs.some((tab) => tab.id === existing)) ??
            tabs[0]?.id ??
            null)
          : s.editor.activeTabId;
      return { editor: { tabs, activeTabId }, tabOrder };
    }),

  closeActiveTab: () => {
    const { activeTabId } = get().editor;
    if (activeTabId) {
      get().closeTab(activeTabId);
    }
  },

  moveDispatcher: (location) =>
    set((s) => {
      if (s.dispatcherLocation === location) {
        return {};
      }
      if (location === 'dock') {
        const editor = normalizeEditor(
          {
            tabs: s.editor.tabs,
            activeTabId:
              s.editor.activeTabId === DISPATCHER_TAB_ID
                ? (s.tabOrder.find((id) => id !== DISPATCHER_TAB_ID) ?? null)
                : s.editor.activeTabId,
          },
          'dock',
        );
        return {
          dispatcherLocation: 'dock',
          dock: { ...s.dock, visible: true },
          editor,
          tabOrder: s.tabOrder.filter((id) => id !== DISPATCHER_TAB_ID),
        };
      }
      const editor = normalizeEditor(
        { tabs: s.editor.tabs, activeTabId: DISPATCHER_TAB_ID },
        'tab',
      );
      return {
        dispatcherLocation: 'tab',
        editor,
        tabOrder: touch(s.tabOrder, DISPATCHER_TAB_ID),
      };
    }),

  focusDispatcher: () => {
    if (get().dispatcherLocation === 'tab') {
      get().activateTab(DISPATCHER_TAB_ID);
    } else {
      get().setDockVisible(true);
    }
  },

  registerDispatcherTarget: (location, element) =>
    set((s) => ({ dispatcherTargets: { ...s.dispatcherTargets, [location]: element } })),
  unregisterDispatcherTarget: (location, element) =>
    set((s) => {
      if (s.dispatcherTargets[location] !== element) {
        return {};
      }
      const dispatcherTargets = { ...s.dispatcherTargets };
      delete dispatcherTargets[location];
      return { dispatcherTargets };
    }),

  reset: () => {
    const layout = defaultLayout();
    set({ ...layout, tabOrder: initialOrder(layout.editor), dispatcherTargets: {} });
  },
}));

/** The persisted (per-project) slice of the layout state. */
export function pickPersistedLayout(state: ProjectLayout): ProjectLayout {
  return {
    sidebar: { ...state.sidebar },
    dock: { ...state.dock },
    editor: {
      tabs: state.editor.tabs.map((tab) => ({ ...tab })),
      activeTabId: state.editor.activeTabId,
    },
    dispatcherLocation: state.dispatcherLocation,
  };
}

/** Ids of the tabs whose content stays mounted: the 8 most recently activated. */
export function selectMountedTabIds(state: Pick<LayoutState, 'editor' | 'tabOrder'>): string[] {
  const open = new Set(state.editor.tabs.map((tab) => tab.id));
  return state.tabOrder.filter((id) => open.has(id)).slice(0, MOUNTED_TAB_LIMIT);
}

export function layoutKeyFor(projectId: string | null): string {
  return `layout:${projectId ?? '_none'}`;
}

export interface LayoutPersistenceIo {
  load: (key: string) => Promise<unknown>;
  save: (key: string, value: ProjectLayout) => Promise<unknown>;
}

export interface LayoutPersistence {
  /** Saves the current project's layout, then loads and applies the given project's layout. */
  activate: (projectId: string | null) => Promise<void>;
  /** Writes any pending change now. */
  flush: () => void;
  dispose: () => void;
}

/**
 * Connects the layout store to `settings` (debounced writes, per-project keys).
 * - A save counts as done only once it resolves; a failed save is retried on the next flush.
 * - A failed load persists nothing for that key (so stored layouts are never overwritten with
 *   defaults); the next `activate` for the project retries the load.
 * - Changes made while a layout is loading are not saved; the loaded layout replaces them.
 */
export function createLayoutPersistence(
  io: LayoutPersistenceIo,
  delayMs: number = LAYOUT_SAVE_DEBOUNCE_MS,
): LayoutPersistence {
  /** Key of the loaded layout; null while loading, after a failed load or after dispose. */
  let currentKey: string | null = null;
  /** Last layout JSON known to be stored under `currentKey`. */
  let lastSaved: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let loadSeq = 0;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (currentKey === null) {
      return;
    }
    const key = currentKey;
    const layout = pickPersistedLayout(useLayoutStore.getState());
    const json = JSON.stringify(layout);
    if (json === lastSaved) {
      return;
    }
    io.save(key, layout).then(
      () => {
        if (currentKey === key) {
          lastSaved = json;
        }
      },
      () => {
        if (currentKey === key) {
          lastSaved = null;
        }
      },
    );
  };

  const unsubscribe = useLayoutStore.subscribe(() => {
    if (currentKey === null) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, delayMs);
  });

  return {
    activate: async (projectId) => {
      const key = layoutKeyFor(projectId);
      if (key === currentKey) {
        // Same project (e.g. core back to ready): retry a save that may have failed.
        flush();
        return;
      }
      flush();
      currentKey = null;
      lastSaved = null;
      loadSeq += 1;
      const seq = loadSeq;
      let stored: unknown;
      try {
        stored = await io.load(key);
      } catch {
        return;
      }
      if (seq !== loadSeq) {
        return;
      }
      useLayoutStore.getState().applyLayout(sanitizeLayout(stored));
      lastSaved = JSON.stringify(pickPersistedLayout(useLayoutStore.getState()));
      currentKey = key;
    },
    flush,
    dispose: () => {
      flush();
      unsubscribe();
      loadSeq += 1;
      currentKey = null;
    },
  };
}

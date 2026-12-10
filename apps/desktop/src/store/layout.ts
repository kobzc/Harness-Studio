import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { create } from 'zustand';

/**
 * Workspace layout store (ADR-0014, Arquitetura v4 §3–§5).
 *
 * Slices: `sidebar`, `dock`, `panel` (bottom panel), `editor` (typed tabs), `dispatcherLocation`,
 * `dispatcherMode` and the
 * Agent Dock panes (`dockPanes`, `maximizedPaneId`). Only these are persisted, per project, under `settings` key `layout:<projectId>` (`layout:_none` without a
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
  'prompt-lab',
] as const;
export type TabKind = (typeof TAB_KINDS)[number];

/** Tab kinds that exist at most once; their id equals their kind. */
export const SINGLETON_TAB_KINDS = [
  'dispatcher',
  'report',
  'insights',
  'routing',
  'settings',
  'prompt-lab',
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

/** Central tab, bottom panel under the editor, or the Agent Dock on the right. */
export const DISPATCHER_LOCATIONS = ['tab', 'panel', 'dock'] as const;
export type DispatcherLocation = (typeof DISPATCHER_LOCATIONS)[number];

export const DISPATCHER_MODES = ['zero', 'direct', 'orchestrator'] as const;
export type DispatcherMode = (typeof DISPATCHER_MODES)[number];
export const DEFAULT_DISPATCHER_MODE: DispatcherMode = 'zero';

export const DOCK_PANE_KINDS = ['dispatcher', 'session'] as const;
export type DockPaneKind = (typeof DOCK_PANE_KINDS)[number];
export const DISPATCHER_PANE_ID = 'dispatcher';
/** ADR-0018 §7: at most 3 session panes are visible; the 4th replaces the oldest visible. */
export const MAX_VISIBLE_SESSION_PANES = 3;

/**
 * One Agent Dock pane (a view, not a session: closing it never interrupts anything).
 * `hidden` is a closed pane that stays listed; `openedSeq` orders panes by when they were
 * opened, which is what "oldest" means (the array order is the user's display order).
 */
export interface DockPaneState {
  id: string;
  kind: DockPaneKind;
  /** Harness of a session pane; `null` for the Dispatcher pane. */
  provider: ProviderId | null;
  collapsed: boolean;
  hidden: boolean;
  openedSeq: number;
}

export interface ProjectLayout {
  sidebar: { visible: boolean; width: number; activity: SidebarActivity };
  dock: { visible: boolean; width: number };
  /** Bottom panel (hosts the Dispatcher while `dispatcherLocation` is `panel`). */
  panel: { visible: boolean; height: number; maximized: boolean };
  editor: { tabs: TabRef[]; activeTabId: string | null };
  dispatcherLocation: DispatcherLocation;
  dispatcherMode: DispatcherMode;
  /** Ordered Agent Dock panes; holds the Dispatcher pane exactly while it is docked. */
  dockPanes: DockPaneState[];
  maximizedPaneId: string | null;
}

export const SIDEBAR_WIDTH_BOUNDS = { min: 180, max: 480 } as const;
export const DOCK_WIDTH_BOUNDS = { min: 280, max: 720 } as const;
export const DEFAULT_SIDEBAR_WIDTH = 260;
export const DEFAULT_DOCK_WIDTH = 380;
export const PANEL_HEIGHT_BOUNDS = { min: 160, max: 1200 } as const;
export const DEFAULT_PANEL_HEIGHT = 300;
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
    panel: { visible: true, height: DEFAULT_PANEL_HEIGHT, maximized: false },
    editor: { tabs: [singletonTab('dispatcher')], activeTabId: DISPATCHER_TAB_ID },
    dispatcherLocation: 'tab',
    dispatcherMode: DEFAULT_DISPATCHER_MODE,
    dockPanes: [],
    maximizedPaneId: null,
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

function isProviderId(value: unknown): value is ProviderId {
  return (PROVIDER_IDS as readonly unknown[]).includes(value);
}

function sanitizePane(value: unknown, index: number): DockPaneState | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) {
    return null;
  }
  const openedSeq =
    typeof value.openedSeq === 'number' && Number.isInteger(value.openedSeq) && value.openedSeq >= 0
      ? value.openedSeq
      : index;
  const base = {
    id: value.id,
    collapsed: value.collapsed === true,
    hidden: value.hidden === true,
    openedSeq,
  };
  if (value.kind === 'dispatcher') {
    return { ...base, kind: 'dispatcher', provider: null, hidden: false };
  }
  if (value.kind === 'session' && isProviderId(value.provider)) {
    return { ...base, kind: 'session', provider: value.provider };
  }
  return null;
}

export function dispatcherPane(): DockPaneState {
  return {
    id: DISPATCHER_PANE_ID,
    kind: 'dispatcher',
    provider: null,
    collapsed: false,
    hidden: false,
    openedSeq: 0,
  };
}

/** Panes that are shown (not closed), in display order. */
export function selectVisiblePanes(state: Pick<ProjectLayout, 'dockPanes'>): DockPaneState[] {
  return state.dockPanes.filter((pane) => !pane.hidden);
}

/** Hides the oldest visible session panes until at most 3 remain. */
function enforceSessionLimit(panes: DockPaneState[]): DockPaneState[] {
  const visible = panes.filter((pane) => pane.kind === 'session' && !pane.hidden);
  const excess = visible.length - MAX_VISIBLE_SESSION_PANES;
  if (excess <= 0) {
    return panes;
  }
  const hide = new Set(
    [...visible]
      .sort((a, b) => a.openedSeq - b.openedSeq)
      .slice(0, excess)
      .map((pane) => pane.id),
  );
  return panes.map((pane) => (hide.has(pane.id) ? { ...pane, hidden: true } : pane));
}

/**
 * Keeps panes consistent: one Dispatcher pane exactly while it is docked (never hidden), unique
 * ids, the 3 visible session limit, and a maximized id that names a visible pane.
 */
function normalizePanes(
  panes: readonly DockPaneState[],
  location: DispatcherLocation,
  maximizedPaneId: string | null,
): Pick<ProjectLayout, 'dockPanes' | 'maximizedPaneId'> {
  const seen = new Set<string>();
  let list = panes.filter((pane) => {
    if (seen.has(pane.id) || (pane.kind === 'dispatcher' && location !== 'dock')) {
      return false;
    }
    seen.add(pane.id);
    return true;
  });
  if (location === 'dock' && !list.some((pane) => pane.kind === 'dispatcher')) {
    list = [dispatcherPane(), ...list];
  }
  list = enforceSessionLimit(list);
  const maximized =
    maximizedPaneId !== null && list.some((pane) => pane.id === maximizedPaneId && !pane.hidden)
      ? maximizedPaneId
      : null;
  return { dockPanes: list, maximizedPaneId: maximized };
}

/** Validates a stored layout; anything unusable falls back to the default for that field. */
export function sanitizeLayout(value: unknown): ProjectLayout {
  const base = defaultLayout();
  if (!isRecord(value)) {
    return base;
  }

  const sidebar = isRecord(value.sidebar) ? value.sidebar : {};
  const dock = isRecord(value.dock) ? value.dock : {};
  const panel = isRecord(value.panel) ? value.panel : {};
  const editor = isRecord(value.editor) ? value.editor : {};
  const location: DispatcherLocation = (DISPATCHER_LOCATIONS as readonly unknown[]).includes(
    value.dispatcherLocation,
  )
    ? (value.dispatcherLocation as DispatcherLocation)
    : 'tab';

  const tabs: TabRef[] = [];
  if (Array.isArray(editor.tabs)) {
    for (const raw of editor.tabs) {
      const tab = sanitizeTab(raw);
      if (tab && !tabs.some((existing) => existing.id === tab.id)) {
        tabs.push(tab);
      }
    }
  }

  const rawPanes: DockPaneState[] = [];
  if (Array.isArray(value.dockPanes)) {
    value.dockPanes.forEach((raw, index) => {
      const pane = sanitizePane(raw, index);
      if (pane) {
        rawPanes.push(pane);
      }
    });
  }
  const panes = normalizePanes(
    rawPanes,
    location,
    typeof value.maximizedPaneId === 'string' ? value.maximizedPaneId : null,
  );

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
    panel: {
      visible: typeof panel.visible === 'boolean' ? panel.visible : base.panel.visible,
      height:
        typeof panel.height === 'number' && Number.isFinite(panel.height)
          ? clamp(panel.height, PANEL_HEIGHT_BOUNDS.min, PANEL_HEIGHT_BOUNDS.max)
          : base.panel.height,
      maximized: panel.maximized === true,
    },
    editor: normalizeEditor(
      {
        tabs,
        activeTabId: typeof editor.activeTabId === 'string' ? editor.activeTabId : null,
      },
      location,
    ),
    dispatcherLocation: location,
    dispatcherMode: (DISPATCHER_MODES as readonly unknown[]).includes(value.dispatcherMode)
      ? (value.dispatcherMode as DispatcherMode)
      : base.dispatcherMode,
    ...panes,
  };
}

export interface LayoutState extends ProjectLayout {
  /** Owner of the layout currently in memory (runtime only). */
  layoutProjectId: string | null;
  /** Tab ids, most recently activated first (runtime only). */
  tabOrder: string[];
  /** One persistent target element per Dispatcher location (runtime only). */
  dispatcherTargets: Partial<Record<DispatcherLocation, HTMLElement>>;
  applyLayout: (layout: ProjectLayout, projectId?: string | null) => void;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  setSidebarVisible: (visible: boolean) => void;
  toggleSidebar: () => void;
  setDockWidth: (width: number) => void;
  resetDockWidth: () => void;
  setDockVisible: (visible: boolean) => void;
  toggleDock: () => void;
  setPanelHeight: (height: number) => void;
  resetPanelHeight: () => void;
  setPanelVisible: (visible: boolean) => void;
  /** Shows or hides the bottom panel; with the Dispatcher elsewhere, moves it into the panel. */
  togglePanel: () => void;
  togglePanelMaximized: () => void;
  selectActivity: (activity: ActivityId) => void;
  showSidebar: (activity: SidebarActivity) => void;
  openTab: (tab: TabRef) => void;
  activateTab: (id: string) => void;
  closeTab: (id: string) => void;
  closeActiveTab: () => void;
  moveDispatcher: (location: DispatcherLocation) => void;
  setDispatcherMode: (mode: DispatcherMode) => void;
  /** Opens (or re-opens) a session pane; a 4th visible one hides the oldest visible. */
  addSessionPane: (pane: { id: string; provider: ProviderId }) => void;
  /** Hides a pane. Only a view change: it never interrupts a session. */
  closePane: (id: string) => void;
  togglePaneCollapsed: (id: string) => void;
  toggleMaximizePane: (id: string) => void;
  /** Swaps a pane with its previous (-1) or next (+1) visible neighbour. */
  movePane: (id: string, delta: -1 | 1) => void;
  /** Drag and drop: puts `id` where `targetId` is. */
  reorderPane: (id: string, targetId: string) => void;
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
  layoutProjectId: null,
  tabOrder: initialOrder(defaultLayout().editor),
  dispatcherTargets: {},

  applyLayout: (layout, projectId = get().layoutProjectId) => {
    const clean = sanitizeLayout(layout);
    set({ ...clean, layoutProjectId: projectId, tabOrder: initialOrder(clean.editor) });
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

  setPanelHeight: (height) =>
    set((s) => ({
      panel: {
        ...s.panel,
        height: clamp(height, PANEL_HEIGHT_BOUNDS.min, PANEL_HEIGHT_BOUNDS.max),
      },
    })),
  resetPanelHeight: () => get().setPanelHeight(DEFAULT_PANEL_HEIGHT),
  setPanelVisible: (visible) => set((s) => ({ panel: { ...s.panel, visible } })),
  togglePanel: () => {
    const { dispatcherLocation, panel } = get();
    if (dispatcherLocation !== 'panel') {
      get().moveDispatcher('panel');
      return;
    }
    set({ panel: { ...panel, visible: !panel.visible } });
  },
  togglePanelMaximized: () =>
    set((s) => ({ panel: { ...s.panel, visible: true, maximized: !s.panel.maximized } })),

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
      if (location === 'tab') {
        const editor = normalizeEditor(
          { tabs: s.editor.tabs, activeTabId: DISPATCHER_TAB_ID },
          'tab',
        );
        return {
          dispatcherLocation: 'tab',
          editor,
          tabOrder: touch(s.tabOrder, DISPATCHER_TAB_ID),
          ...normalizePanes(s.dockPanes, 'tab', s.maximizedPaneId),
        };
      }
      // Leaving the tabs (or switching between the panel and the dock): the Dispatcher tab goes
      // away and the most recently used other tab becomes active.
      const editor = normalizeEditor(
        {
          tabs: s.editor.tabs,
          activeTabId:
            s.editor.activeTabId === DISPATCHER_TAB_ID
              ? (s.tabOrder.find((id) => id !== DISPATCHER_TAB_ID) ?? null)
              : s.editor.activeTabId,
        },
        location,
      );
      return {
        dispatcherLocation: location,
        ...(location === 'dock'
          ? { dock: { ...s.dock, visible: true } }
          : { panel: { ...s.panel, visible: true } }),
        editor,
        tabOrder: s.tabOrder.filter((id) => id !== DISPATCHER_TAB_ID),
        ...normalizePanes(s.dockPanes, location, s.maximizedPaneId),
      };
    }),

  setDispatcherMode: (dispatcherMode) => set({ dispatcherMode }),

  addSessionPane: ({ id, provider }) =>
    set((s) => {
      const nextSeq = s.dockPanes.reduce((max, pane) => Math.max(max, pane.openedSeq), 0) + 1;
      const existing = s.dockPanes.find((pane) => pane.id === id);
      const opened: DockPaneState = {
        id,
        kind: 'session',
        provider,
        collapsed: existing?.collapsed ?? false,
        hidden: false,
        openedSeq: nextSeq,
      };
      // A re-opened pane goes last, like a new one.
      const panes = [...s.dockPanes.filter((pane) => pane.id !== id), opened];
      return normalizePanes(panes, s.dispatcherLocation, s.maximizedPaneId);
    }),

  closePane: (id) =>
    set((s) => {
      const pane = s.dockPanes.find((candidate) => candidate.id === id);
      if (pane?.kind !== 'session') {
        return {};
      }
      return normalizePanes(
        s.dockPanes.map((candidate) =>
          candidate.id === id ? { ...candidate, hidden: true } : candidate,
        ),
        s.dispatcherLocation,
        s.maximizedPaneId,
      );
    }),

  togglePaneCollapsed: (id) =>
    set((s) => ({
      dockPanes: s.dockPanes.map((pane) =>
        pane.id === id ? { ...pane, collapsed: !pane.collapsed } : pane,
      ),
    })),

  toggleMaximizePane: (id) =>
    set((s) => {
      if (s.maximizedPaneId === id) {
        return { maximizedPaneId: null };
      }
      return s.dockPanes.some((pane) => pane.id === id && !pane.hidden)
        ? { maximizedPaneId: id }
        : {};
    }),

  movePane: (id, delta) =>
    set((s) => {
      const visibleIndexes = s.dockPanes.flatMap((pane, index) => (pane.hidden ? [] : [index]));
      const position = visibleIndexes.findIndex((index) => s.dockPanes[index]?.id === id);
      const from = visibleIndexes[position];
      const to = visibleIndexes[position + delta];
      if (position < 0 || from === undefined || to === undefined) {
        return {};
      }
      const dockPanes = [...s.dockPanes];
      [dockPanes[from], dockPanes[to]] = [
        dockPanes[to] as DockPaneState,
        dockPanes[from] as DockPaneState,
      ];
      return { dockPanes };
    }),

  reorderPane: (id, targetId) =>
    set((s) => {
      const from = s.dockPanes.findIndex((pane) => pane.id === id);
      const to = s.dockPanes.findIndex((pane) => pane.id === targetId);
      if (from < 0 || to < 0 || from === to) {
        return {};
      }
      const dockPanes = [...s.dockPanes];
      const [moved] = dockPanes.splice(from, 1);
      dockPanes.splice(to, 0, moved as DockPaneState);
      return { dockPanes };
    }),

  focusDispatcher: () => {
    const location = get().dispatcherLocation;
    if (location === 'tab') {
      get().activateTab(DISPATCHER_TAB_ID);
    } else if (location === 'panel') {
      get().setPanelVisible(true);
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
    set({
      ...layout,
      layoutProjectId: null,
      tabOrder: initialOrder(layout.editor),
      dispatcherTargets: {},
    });
  },
}));

/** The persisted (per-project) slice of the layout state. */
export function pickPersistedLayout(state: ProjectLayout): ProjectLayout {
  return {
    sidebar: { ...state.sidebar },
    dock: { ...state.dock },
    panel: { ...state.panel },
    editor: {
      tabs: state.editor.tabs.map((tab) => ({ ...tab })),
      activeTabId: state.editor.activeTabId,
    },
    dispatcherLocation: state.dispatcherLocation,
    dispatcherMode: state.dispatcherMode,
    dockPanes: state.dockPanes.map((pane) => ({ ...pane })),
    maximizedPaneId: state.maximizedPaneId,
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
  activate: (projectId: string | null, isCurrent?: () => boolean) => Promise<void>;
  /**
   * Writes any pending change now. Resolves once that write settled (never rejects), so the
   * app close can wait for the last layout change before the core is stopped (I1).
   */
  flush: () => Promise<void>;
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

  const flush = (): Promise<void> => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (currentKey === null) {
      return Promise.resolve();
    }
    const key = currentKey;
    const layout = pickPersistedLayout(useLayoutStore.getState());
    const json = JSON.stringify(layout);
    if (json === lastSaved) {
      return Promise.resolve();
    }
    return io.save(key, layout).then(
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
    timer = setTimeout(() => void flush(), delayMs);
  });

  return {
    activate: async (projectId, isCurrent = () => true) => {
      const key = layoutKeyFor(projectId);
      if (key === currentKey) {
        // Same project (e.g. core back to ready): retry a save that may have failed.
        void flush();
        return;
      }
      void flush();
      currentKey = null;
      lastSaved = null;
      loadSeq += 1;
      const seq = loadSeq;
      let stored: unknown;
      try {
        stored = await io.load(key);
      } catch {
        const layout = useLayoutStore.getState();
        if (seq === loadSeq && isCurrent() && layout.layoutProjectId !== projectId) {
          layout.applyLayout(defaultLayout(), projectId);
        }
        return;
      }
      if (seq !== loadSeq || !isCurrent()) {
        return;
      }
      useLayoutStore.getState().applyLayout(sanitizeLayout(stored), projectId);
      lastSaved = JSON.stringify(pickPersistedLayout(useLayoutStore.getState()));
      currentKey = key;
    },
    flush,
    dispose: () => {
      void flush();
      unsubscribe();
      loadSeq += 1;
      currentKey = null;
    },
  };
}

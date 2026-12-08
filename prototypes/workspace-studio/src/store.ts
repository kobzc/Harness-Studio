import { create } from 'zustand';
import {
  APPROVAL_FOLLOWUP,
  CONTEXT_WINDOW,
  type DispatchMode,
  directScript,
  type Effort,
  KNOWN_PROJECTS,
  MODELS,
  ORCHESTRATION_PLAN,
  type PlanStep,
  type Project,
  type ProviderId,
  type SessionEvent,
  type SessionRole,
  type SessionScriptStep,
  type SessionState,
  workerScript,
  ZERO_ANSWERS,
  type ZeroAnswer,
} from './data';

/** Temas aprovados: Midnight, Midnight Violet e Neon Abyss (cada um com variante clara Ice). */
export type Direction = 'm' | 'v' | 'n';
export const THEMES: { id: Direction; label: string; desc: string; swatch: [string, string, string] }[] = [
  { id: 'm', label: 'Midnight', desc: 'Azul meia-noite, ciano e violeta', swatch: ['#0a0f1f', '#7aa2f7', '#bb9af7'] },
  { id: 'v', label: 'Midnight Violet', desc: 'Roxo meia-noite, violeta neon e lavanda', swatch: ['#110d20', '#a78bfa', '#e879f9'] },
  { id: 'n', label: 'Neon Abyss', desc: 'Azul oceânico, ciano elétrico e menta', swatch: ['#071a24', '#00e1ea', '#5eead4'] },
];
export type QuotaDisplay = 'compact' | 'expanded';
export type ThemeMode = 'dark' | 'light' | 'system';
export type Activity =
  | 'dispatcher'
  | 'explorer'
  | 'radar'
  | 'routing'
  | 'tasks'
  | 'promptlab'
  | 'sessions'
  | 'settings';

export type TabKind = 'dispatcher' | 'file' | 'diff' | 'routing' | 'radar' | 'report' | 'settings';
export interface Tab {
  id: string;
  kind: TabKind;
  title: string;
  path?: string;
}

export interface Layout {
  sidebarVisible: boolean;
  sidebarWidth: number;
  activity: Activity;
  panelVisible: boolean;
  panelHeight: number;
  panelMaximized: boolean;
  panelTab: 'dispatcher' | 'output' | 'events' | 'terminal';
  dockVisible: boolean;
  dockWidth: number;
  dispatcherSlot: 'center' | 'panel';
  tabs: Tab[];
  activeTabId: string;
  dockPanes: string[];
  paneWeights: Record<string, number>;
  collapsedPanes: string[];
  maximizedPane: string | null;
}

export const DISPATCHER_TAB: Tab = { id: 'dispatcher', kind: 'dispatcher', title: 'Dispatcher' };

export const defaultLayout = (): Layout => ({
  sidebarVisible: true,
  sidebarWidth: 260,
  activity: 'explorer',
  panelVisible: false,
  panelHeight: 280,
  panelMaximized: false,
  panelTab: 'output',
  dockVisible: false,
  dockWidth: 380,
  dispatcherSlot: 'center',
  tabs: [DISPATCHER_TAB],
  activeTabId: 'dispatcher',
  dockPanes: [],
  paneWeights: {},
  collapsedPanes: [],
  maximizedPane: null,
});

export interface Session {
  id: string;
  projectId: string;
  provider: ProviderId;
  model: string;
  effort: Effort;
  role: SessionRole;
  title: string;
  state: SessionState;
  events: SessionEvent[];
  startedAt: string;
  parentId?: string;
  planStepId?: string;
  /** Tokens já ocupados no contexto ao abrir a sessão (instruções, arquivos, histórico). SIMULADO. */
  contextBase: number;
}

export type Message =
  | { id: string; kind: 'user'; text: string; mode: DispatchMode; target: string; at: string }
  | { id: string; kind: 'zero'; answer: ZeroAnswer; at: string }
  | { id: string; kind: 'zero-unknown'; text: string; at: string }
  | { id: string; kind: 'direct'; sessionId: string; at: string }
  | { id: string; kind: 'plan'; coordinatorId: string; at: string };

export interface Toast {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
}

interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

interface State {
  direction: Direction;
  quotaDisplay: QuotaDisplay;
  ctxPreview: number | null;
  theme: ThemeMode;
  projects: Project[];
  activeProjectId: string | null;
  layout: Layout;
  sessions: Record<string, Session>;
  messages: Record<string, Message[]>;
  plan: Record<string, PlanStep[]>;
  mode: DispatchMode;
  provider: ProviderId;
  model: string;
  effort: Effort;
  coordinator: { provider: ProviderId; model: string; effort: Effort };
  drafts: Record<string, string>;
  dirty: Record<string, boolean>;
  paletteOpen: boolean;
  folderPickerOpen: boolean;
  toasts: Toast[];
  confirm: ConfirmState | null;
  cursor: { line: number; col: number } | null;

  setDirection: (d: Direction) => void;
  setQuotaDisplay: (d: QuotaDisplay) => void;
  setCtxPreview: (pct: number | null) => void;
  setTheme: (t: ThemeMode) => void;
  openProject: (projectId: string) => void;
  closeProject: () => void;
  setLayout: (patch: Partial<Layout>) => void;
  selectActivity: (a: Activity) => void;
  openTab: (tab: Tab) => void;
  openFile: (path: string) => void;
  closeTab: (id: string) => void;
  moveDispatcher: (slot: 'center' | 'panel') => void;
  setMode: (m: DispatchMode) => void;
  setTarget: (p: ProviderId, model?: string, effort?: Effort) => void;
  setEffort: (e: Effort) => void;
  setCoordinator: (p: ProviderId, model: string, effort: Effort) => void;
  setDraft: (text: string) => void;
  submit: () => void;
  askZero: (id: string) => void;
  pinSession: (id: string) => void;
  unpinSession: (id: string) => void;
  movePane: (id: string, toIndex: number) => void;
  toggleCollapsePane: (id: string) => void;
  toggleMaximizePane: (id: string) => void;
  interruptSession: (id: string) => void;
  approve: (sessionId: string, approved: boolean) => void;
  setDirty: (path: string, dirty: boolean) => void;
  setPalette: (open: boolean) => void;
  setFolderPicker: (open: boolean) => void;
  toast: (text: string, action?: Toast['action']) => void;
  dismissToast: (id: string) => void;
  askConfirm: (c: ConfirmState | null) => void;
  setCursor: (c: { line: number; col: number } | null) => void;
}

const GLOBAL_KEY = 'hs-proto:global';
const layoutKey = (pid: string) => `hs-proto:layout:${pid}`;

function loadGlobal(): Partial<Pick<State, 'direction' | 'theme' | 'projects' | 'activeProjectId' | 'quotaDisplay'>> & { iter?: number } {
  try {
    return JSON.parse(localStorage.getItem(GLOBAL_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function loadLayout(pid: string | null): Layout {
  if (!pid) return defaultLayout();
  try {
    const raw = localStorage.getItem(layoutKey(pid));
    if (!raw) return defaultLayout();
    return { ...defaultLayout(), ...JSON.parse(raw) } as Layout;
  } catch {
    return defaultLayout();
  }
}

export function persist(state: State) {
  localStorage.setItem(
    GLOBAL_KEY,
    JSON.stringify({
      iter: 2,
      direction: state.direction,
      quotaDisplay: state.quotaDisplay,
      theme: state.theme,
      projects: state.projects,
      activeProjectId: state.activeProjectId,
    }),
  );
  if (state.activeProjectId) {
    localStorage.setItem(layoutKey(state.activeProjectId), JSON.stringify(state.layout));
  }
}

const nowLabel = () =>
  new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

const timers = new Map<string, number[]>();

/** Ocupação inicial de contexto por papel, para o protótipo mostrar todos os limiares. SIMULADO. */
const CONTEXT_SEED: Partial<Record<SessionRole, number>> = {
  direto: 0.18,
  coordenador: 0.57,
  análise: 0.66,
  implementação: 0.81,
  testes: 0.9,
  revisão: 0.34,
};

const g = loadGlobal();
const initialProject = g.activeProjectId ?? null;

export const useStore = create<State>((set, get) => {
  function pushEvent(sessionId: string, step: SessionScriptStep) {
    set((s) => {
      const session = s.sessions[sessionId];
      if (!session || session.state === 'interrompida') return s;
      const event = { ...step.event, t: nowLabel() } as SessionEvent;
      return {
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...session,
            state: step.state ?? session.state,
            events: [...session.events, event],
          },
        },
      };
    });
  }

  function runScript(sessionId: string, steps: SessionScriptStep[], onDone?: () => void) {
    let acc = 0;
    const ids: number[] = timers.get(sessionId) ?? [];
    steps.forEach((step, i) => {
      acc += step.delay;
      const id = window.setTimeout(() => {
        pushEvent(sessionId, step);
        if (i === steps.length - 1) onDone?.();
      }, acc);
      ids.push(id);
    });
    timers.set(sessionId, ids);
  }

  function createSession(partial: Omit<Session, 'id' | 'events' | 'startedAt' | 'state' | 'contextBase'>): Session {
    const session: Session = {
      ...partial,
      contextBase: Math.round(CONTEXT_WINDOW[partial.provider] * (CONTEXT_SEED[partial.role] ?? 0.2)),
      id: uid('s'),
      events: [],
      startedAt: nowLabel(),
      state: 'iniciando',
    };
    set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
    return session;
  }

  function addMessage(msg: Message) {
    const pid = get().activeProjectId ?? 'none';
    set((s) => ({ messages: { ...s.messages, [pid]: [...(s.messages[pid] ?? []), msg] } }));
  }

  return {
    // Iteração 2: a direção oficial 'm' passa a ser o padrão; A/B/C ficam no arquivo (Configurações).
    // Propostas A/B/C da iteração 1 saíram do catálogo: valores antigos voltam para Midnight.
    direction: THEMES.some((t) => t.id === g.direction) ? (g.direction as Direction) : 'm',
    quotaDisplay: g.quotaDisplay ?? 'compact',
    ctxPreview: null,
    theme: (g.theme as ThemeMode) ?? 'dark',
    projects: g.projects ?? [],
    activeProjectId: initialProject,
    layout: loadLayout(initialProject),
    sessions: {},
    messages: {},
    plan: {},
    mode: 'direct',
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    coordinator: { provider: 'claude', model: 'claude-opus-5-5', effort: 'medium' },
    drafts: {},
    dirty: {},
    paletteOpen: false,
    folderPickerOpen: false,
    toasts: [],
    confirm: null,
    cursor: null,

    setDirection: (direction) => set({ direction }),
    setQuotaDisplay: (quotaDisplay) => set({ quotaDisplay }),
    setCtxPreview: (ctxPreview) => set({ ctxPreview }),
    setTheme: (theme) => set({ theme }),

    openProject: (projectId) => {
      const state = get();
      if (state.activeProjectId) persist(state);
      const known = KNOWN_PROJECTS.find((p) => p.id === projectId);
      if (!known) return;
      const projects = [known, ...state.projects.filter((p) => p.id !== projectId)];
      set({ projects, activeProjectId: projectId, layout: loadLayout(projectId), cursor: null });
      get().toast(`Projeto ativo: ${known.name}`);
    },
    closeProject: () => {
      const state = get();
      if (state.activeProjectId) persist(state);
      set({ activeProjectId: null, layout: defaultLayout() });
    },

    setLayout: (patch) => set((s) => ({ layout: { ...s.layout, ...patch } })),

    selectActivity: (a) =>
      set((s) => {
        if (s.layout.activity === a && s.layout.sidebarVisible) {
          return { layout: { ...s.layout, sidebarVisible: false } };
        }
        return { layout: { ...s.layout, activity: a, sidebarVisible: true } };
      }),

    openTab: (tab) =>
      set((s) => {
        const exists = s.layout.tabs.some((t) => t.id === tab.id);
        return {
          layout: {
            ...s.layout,
            tabs: exists ? s.layout.tabs : [...s.layout.tabs, tab],
            activeTabId: tab.id,
          },
        };
      }),

    openFile: (path) =>
      get().openTab({ id: `file:${path}`, kind: 'file', title: path.split('/').pop() as string, path }),

    closeTab: (id) => {
      const s = get();
      const tab = s.layout.tabs.find((t) => t.id === id);
      if (!tab || tab.kind === 'dispatcher') return;
      const doClose = () =>
        set((st) => {
          const idx = st.layout.tabs.findIndex((t) => t.id === id);
          const tabs = st.layout.tabs.filter((t) => t.id !== id);
          const activeTabId =
            st.layout.activeTabId === id ? (tabs[Math.max(0, idx - 1)]?.id ?? '') : st.layout.activeTabId;
          const dirty = { ...st.dirty };
          if (tab.path) delete dirty[tab.path];
          return { layout: { ...st.layout, tabs, activeTabId }, dirty };
        });
      if (tab.path && s.dirty[tab.path]) {
        s.askConfirm({
          title: `Fechar ${tab.title} sem salvar?`,
          body: 'As alterações feitas neste arquivo serão descartadas. O arquivo em disco continua como estava.',
          confirmLabel: 'Descartar e fechar',
          danger: true,
          onConfirm: doClose,
        });
        return;
      }
      doClose();
    },

    moveDispatcher: (slot) =>
      set((s) => {
        if (slot === 'panel') {
          const tabs = s.layout.tabs.filter((t) => t.kind !== 'dispatcher');
          const activeTabId = s.layout.activeTabId === 'dispatcher' ? (tabs[tabs.length - 1]?.id ?? '') : s.layout.activeTabId;
          return {
            layout: {
              ...s.layout,
              dispatcherSlot: 'panel',
              tabs,
              activeTabId,
              panelVisible: true,
              panelTab: 'dispatcher',
            },
          };
        }
        return {
          layout: {
            ...s.layout,
            dispatcherSlot: 'center',
            tabs: [DISPATCHER_TAB, ...s.layout.tabs.filter((t) => t.kind !== 'dispatcher')],
            activeTabId: 'dispatcher',
            panelTab: s.layout.panelTab === 'dispatcher' ? 'output' : s.layout.panelTab,
          },
        };
      }),

    setMode: (mode) => set({ mode }),
    setTarget: (provider, model, effort) => {
      const m = model ? MODELS.find((x) => x.id === model) : MODELS.find((x) => x.provider === provider && x.availability.kind === 'ok') ?? MODELS.find((x) => x.provider === provider);
      if (!m) return;
      set({ provider, model: m.id, effort: effort ?? (m.efforts.includes(get().effort) ? get().effort : m.defaultEffort) });
    },
    setEffort: (effort) => set({ effort }),
    setCoordinator: (provider, model, effort) => set({ coordinator: { provider, model, effort } }),
    setDraft: (text) => {
      const pid = get().activeProjectId ?? 'none';
      set((s) => ({ drafts: { ...s.drafts, [pid]: text } }));
    },

    askZero: (id) => {
      const answer = ZERO_ANSWERS.find((a) => a.id === id);
      if (!answer) return;
      addMessage({ id: uid('m'), kind: 'user', text: answer.question, mode: 'zero', target: 'Chat Camada 0', at: nowLabel() });
      addMessage({ id: uid('m'), kind: 'zero', answer, at: nowLabel() });
    },

    submit: () => {
      const s = get();
      const pid = s.activeProjectId ?? 'none';
      const text = (s.drafts[pid] ?? '').trim();
      if (!text) return;
      s.setDraft('');
      if (s.mode === 'zero') {
        const lower = text.toLowerCase();
        const match = ZERO_ANSWERS.find((a) =>
          (a.id === 'quota' && /(cota|dispon|quanto)/.test(lower)) ||
          (a.id === 'changes' && /(mudou|alter|diff)/.test(lower)) ||
          (a.id === 'validated' && /(valid|teste|verific)/.test(lower)) ||
          (a.id === 'spec' && /(falta|spec|pend)/.test(lower)),
        );
        addMessage({ id: uid('m'), kind: 'user', text, mode: 'zero', target: 'Chat Camada 0', at: nowLabel() });
        addMessage(match ? { id: uid('m'), kind: 'zero', answer: match, at: nowLabel() } : { id: uid('m'), kind: 'zero-unknown', text, at: nowLabel() });
        return;
      }
      if (!s.activeProjectId) return;
      if (s.mode === 'direct') {
        const model = MODELS.find((m) => m.id === s.model);
        const session = createSession({
          projectId: s.activeProjectId,
          provider: s.provider,
          model: s.model,
          effort: s.effort,
          role: 'direto',
          title: text.length > 48 ? `${text.slice(0, 48)}…` : text,
        });
        addMessage({ id: uid('m'), kind: 'user', text, mode: 'direct', target: `${model?.label ?? s.model} · ${s.effort}`, at: nowLabel() });
        addMessage({ id: uid('m'), kind: 'direct', sessionId: session.id, at: nowLabel() });
        get().pinSession(session.id);
        runScript(session.id, directScript(`${s.model} · ${s.effort}`, s.model));
        return;
      }
      // Orquestrador
      const c = s.coordinator;
      const coord = createSession({
        projectId: s.activeProjectId,
        provider: c.provider,
        model: c.model,
        effort: c.effort,
        role: 'coordenador',
        title: 'Coordenador da tarefa',
      });
      addMessage({ id: uid('m'), kind: 'user', text, mode: 'orchestrator', target: `Coordenador ${c.model} · ${c.effort}`, at: nowLabel() });
      const steps = ORCHESTRATION_PLAN.map((p) => ({ ...p, provider: p.role === 'coordenador' ? c.provider : p.provider, model: p.role === 'coordenador' ? c.model : p.model }));
      set((st) => ({ plan: { ...st.plan, [coord.id]: steps } }));
      addMessage({ id: uid('m'), kind: 'plan', coordinatorId: coord.id, at: nowLabel() });
      get().pinSession(coord.id);
      runScript(coord.id, [
        { delay: 300, state: 'executando', event: { t: '', kind: 'model', requested: `${c.model} · ${c.effort}`, effective: c.model } },
        { delay: 900, event: { t: '', kind: 'output', text: 'Dividi a tarefa em 4 etapas. A análise vai para o Codex; o Antigravity ficou de fora porque a cota dele não tem leitura válida.' } },
        { delay: 400, event: { t: '', kind: 'tool', name: 'hs_delegate_peer', arg: 'análise → codex/gpt-6.1-terra', result: 'aceito pelo core (política v5)', ok: true } },
        { delay: 300, event: { t: '', kind: 'usage', input: 9400, output: 1180, cached: 6200 } },
      ]);
      const spawn = (key: string, role: SessionRole, delay: number) => {
        const step = steps.find((x) => x.sessionKey === key);
        if (!step) return;
        window.setTimeout(() => {
          const w = createSession({
            projectId: s.activeProjectId as string,
            provider: step.provider,
            model: step.model,
            effort: step.effort,
            role,
            title: step.title,
            parentId: coord.id,
            planStepId: step.id,
          });
          set((st) => ({
            plan: {
              ...st.plan,
              [coord.id]: (st.plan[coord.id] ?? []).map((p) => (p.id === step.id ? { ...p, sessionKey: w.id } : p)),
            },
          }));
          get().pinSession(w.id);
          runScript(w.id, workerScript(role));
        }, delay);
      };
      spawn('w-analysis', 'análise', 1600);
      spawn('w-impl', 'implementação', 2600);
      spawn('w-tests', 'testes', 3400);
    },

    pinSession: (id) =>
      set((s) => {
        if (s.layout.dockPanes.includes(id)) return { layout: { ...s.layout, dockVisible: true } };
        let panes = [...s.layout.dockPanes, id];
        if (panes.length > 3) panes = panes.slice(panes.length - 3);
        return { layout: { ...s.layout, dockPanes: panes, dockVisible: true, maximizedPane: null } };
      }),
    unpinSession: (id) => {
      const session = get().sessions[id];
      set((s) => ({
        layout: {
          ...s.layout,
          dockPanes: s.layout.dockPanes.filter((x) => x !== id),
          maximizedPane: s.layout.maximizedPane === id ? null : s.layout.maximizedPane,
        },
      }));
      if (session && (session.state === 'executando' || session.state === 'aguardando aprovação' || session.state === 'iniciando' || session.state === 'bloqueada')) {
        get().toast('O painel foi fechado; a sessão continua ativa.', { label: 'Reabrir', run: () => get().pinSession(id) });
      }
    },
    movePane: (id, toIndex) =>
      set((s) => {
        const panes = s.layout.dockPanes.filter((x) => x !== id);
        panes.splice(Math.max(0, Math.min(toIndex, panes.length)), 0, id);
        return { layout: { ...s.layout, dockPanes: panes } };
      }),
    toggleCollapsePane: (id) =>
      set((s) => {
        const c = s.layout.collapsedPanes.includes(id)
          ? s.layout.collapsedPanes.filter((x) => x !== id)
          : [...s.layout.collapsedPanes, id];
        return { layout: { ...s.layout, collapsedPanes: c } };
      }),
    toggleMaximizePane: (id) =>
      set((s) => ({ layout: { ...s.layout, maximizedPane: s.layout.maximizedPane === id ? null : id } })),

    interruptSession: (id) => {
      const session = get().sessions[id];
      if (!session) return;
      get().askConfirm({
        title: 'Interromper esta sessão?',
        body: `${session.title} para no próximo ponto seguro. O que já foi gravado no registro de eventos fica disponível; nada é desfeito automaticamente.`,
        confirmLabel: 'Interromper sessão',
        danger: true,
        onConfirm: () => {
          for (const t of timers.get(id) ?? []) window.clearTimeout(t);
          timers.delete(id);
          set((s) => ({
            sessions: {
              ...s.sessions,
              [id]: {
                ...session,
                state: 'interrompida',
                events: [...session.events, { t: nowLabel(), kind: 'status', text: 'Interrompida por você (session/cancel enviado ao harness)' }],
              },
            },
          }));
        },
      });
    },

    approve: (sessionId, approved) => {
      const session = get().sessions[sessionId];
      if (!session) return;
      if (!approved) {
        set((s) => ({
          sessions: {
            ...s.sessions,
            [sessionId]: {
              ...session,
              state: 'bloqueada',
              events: [...session.events, { t: nowLabel(), kind: 'status', text: 'Patch recusado por você. O arquivo continua intacto.' }],
            },
          },
        }));
        return;
      }
      set((s) => ({
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...session,
            events: [...session.events, { t: nowLabel(), kind: 'status', text: 'Aprovado por você' }],
          },
        },
      }));
      runScript(sessionId, APPROVAL_FOLLOWUP, () => {
        const parent = session.parentId;
        if (!parent) return;
        set((s) => ({
          plan: {
            ...s.plan,
            [parent]: (s.plan[parent] ?? []).map((p) =>
              p.id === session.planStepId ? { ...p, state: 'concluída' } : p.id === 's4' ? { ...p, state: 'executando' } : p,
            ),
          },
        }));
        const testSession = Object.values(get().sessions).find((x) => x.parentId === parent && x.role === 'testes');
        if (testSession) {
          runScript(testSession.id, [
            { delay: 600, state: 'executando', event: { t: '', kind: 'model', requested: 'claude-sonnet-5-5 · medium', effective: 'claude-sonnet-5-5' } },
            { delay: 900, event: { t: '', kind: 'tool', name: 'Read', arg: 'packages/core/test/contract', result: '12 arquivos', ok: true } },
            { delay: 900, event: { t: '', kind: 'file', path: 'packages/core/test/quota-wiring.test.ts', add: 74, del: 0, change: 'proposta' } },
          ]);
        }
      });
      set((s) => {
        const parent = session.parentId;
        if (!parent) return s;
        return {
          plan: {
            ...s.plan,
            [parent]: (s.plan[parent] ?? []).map((p) => (p.id === session.planStepId ? { ...p, state: 'executando' } : p)),
          },
        };
      });
    },

    setDirty: (path, dirty) => set((s) => ({ dirty: { ...s.dirty, [path]: dirty } })),
    setPalette: (paletteOpen) => set({ paletteOpen }),
    setFolderPicker: (folderPickerOpen) => set({ folderPickerOpen }),
    toast: (text, action) => {
      const id = uid('t');
      set((s) => ({ toasts: [...s.toasts, { id, text, action }] }));
      window.setTimeout(() => get().dismissToast(id), 5200);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    askConfirm: (confirm) => set({ confirm }),
    setCursor: (cursor) => set({ cursor }),
  };
});

export function useActiveProject(): Project | null {
  return useStore((s) => s.projects.find((p) => p.id === s.activeProjectId) ?? null);
}

export const EMPTY_MESSAGES: Message[] = [];
export const EMPTY_STEPS: PlanStep[] = [];

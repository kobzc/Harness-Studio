import {
  Activity as ActivityIcon,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Circle,
  FileCode2,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Gauge,
  ListChecks,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Monitor,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Route,
  Search,
  Send,
  Settings,
  Square,
  Sun,
  TerminalSquare,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AgentDock } from './AgentDock';
import { CodeEditor, languageLabel } from './CodeEditor';
import { KNOWN_PROJECTS, PICKER_FOLDERS } from './data';
import { Dispatcher } from './Dispatcher';
import { QuotaOrbs } from './Indicators';
import { warmCount } from './Warm';
import { type Activity, persist, type Tab, THEMES, useActiveProject, useStore } from './store';
import { clamp, Dialog, Kbd, Popover, Splitter } from './ui';
import { DiffTab, RadarTab, ReportTab, RoutingStudio, SideBar } from './Views';

/* ------------------------------ Dispatcher único (reparenting) ------------------------------ */

// Um único nó DOM hospeda a única instância React do Dispatcher. Os "slots" (centro ou painel
// inferior) só movem esse nó: estado, rascunho, rolagem e foco sobrevivem à troca de lugar.
const dispatcherNode = document.createElement('div');
dispatcherNode.style.height = '100%';
dispatcherNode.style.minHeight = '0';

function DispatcherHost() {
  return createPortal(<Dispatcher />, dispatcherNode);
}

function DispatcherSlot({ where }: { where: 'center' | 'panel' }) {
  const slot = useStore((s) => s.layout.dispatcherSlot);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (slot === where && ref.current && dispatcherNode.parentElement !== ref.current) {
      ref.current.appendChild(dispatcherNode);
    }
  });
  return <div ref={ref} className="h-full min-h-0" />;
}

/* ------------------------------ Barra superior ------------------------------ */

function Brand() {
  const selectActivity = useStore((s) => s.selectActivity);
  return (
    <button type="button" className="hs-brand" onClick={() => selectActivity('dispatcher')} aria-label="Harness Studio · abrir o Dispatcher">
      <span className="hs-brand-mark" aria-hidden="true">HS</span>
      <span className="hs-brand-name" aria-hidden="true"><b>H</b>arness <b>S</b>tudio</span>
    </button>
  );
}

/** Topo = identidade + busca. Tudo o que é estado operacional fica no rodapé. */
function TopBar() {
  const s = useStore();
  const L = s.layout;
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-line pl-2" style={{ height: 'var(--bar)', background: 'var(--chrome)', color: 'var(--chrome-fg)' }}>
      <Brand />
      <QuotaOrbs />
      <span className="flex-1" />
      <button type="button" className="hs-search" onClick={() => s.setPalette(true)} aria-label="Buscar arquivos, comandos e sessões (Ctrl+K)">
        <Search size={14} />
        <span className="flex-1 truncate text-left">Buscar arquivos, comandos e sessões</span>
        <Kbd>Ctrl+K</Kbd>
      </button>
      <div className="flex items-center gap-0.5" role="group" aria-label="Layout">
        <button type="button" className="hs-icon-btn" style={{ color: 'inherit' }} aria-pressed={L.sidebarVisible} onClick={() => s.setLayout({ sidebarVisible: !L.sidebarVisible })} aria-label="Mostrar barra lateral (Ctrl+B)"><PanelLeft size={15} /></button>
        <button type="button" className="hs-icon-btn" style={{ color: 'inherit' }} aria-pressed={L.panelVisible} onClick={() => s.setLayout({ panelVisible: !L.panelVisible })} aria-label="Mostrar painel inferior (Ctrl+J)"><PanelBottom size={15} /></button>
        <button type="button" className="hs-icon-btn" style={{ color: 'inherit' }} aria-pressed={L.dockVisible} onClick={() => s.setLayout({ dockVisible: !L.dockVisible })} aria-label="Mostrar Agent Dock (Ctrl+Alt+B)"><PanelRight size={15} /></button>
      </div>
      <div className="flex items-center" aria-label="Controles da janela (simulados no protótipo)" title="Controles de janela: no app real são os botões nativos da janela Tauri">
        <span className="grid h-[var(--bar)] w-10 place-items-center opacity-70"><Minus size={14} /></span>
        <span className="grid h-[var(--bar)] w-10 place-items-center opacity-70"><Square size={12} /></span>
        <span className="grid h-[var(--bar)] w-10 place-items-center opacity-70"><X size={15} /></span>
      </div>
    </header>
  );
}

/* ------------------------------ Activity Bar ------------------------------ */

const ACTIVITIES: { id: Activity; label: string; icon: typeof Bot; disabled?: boolean }[] = [
  { id: 'dispatcher', label: 'Dispatcher', icon: MessageSquareText },
  { id: 'explorer', label: 'Explorer', icon: FileCode2 },
  { id: 'radar', label: 'Insights e cotas', icon: Gauge },
  { id: 'routing', label: 'Roteamento', icon: Route },
  { id: 'tasks', label: 'Tarefas e relatórios', icon: ListChecks },
  { id: 'promptlab', label: 'Prompt Lab (v0.2)', icon: FlaskConical },
  { id: 'sessions', label: 'Sessões', icon: Bot },
];

function ActivityBar() {
  const L = useStore((s) => s.layout);
  const select = useStore((s) => s.selectActivity);
  const setLayout = useStore((s) => s.setLayout);
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const live = Object.values(sessions).filter((x) => x.projectId === pid && ['executando', 'aguardando aprovação', 'iniciando'].includes(x.state)).length;
  const item = (a: (typeof ACTIVITIES)[number] | { id: Activity; label: string; icon: typeof Bot }) => {
    const Icon = a.icon;
    const current = L.activity === a.id && L.sidebarVisible;
    return (
      <button
        key={a.id}
        type="button"
        className="relative grid place-items-center transition-colors"
        style={{ width: 'var(--act)', height: 'var(--act)', color: current ? 'var(--fg)' : 'var(--subtle)' }}
        aria-label={a.label}
        aria-pressed={current}
        title={a.label}
        onClick={() => {
          if (a.id === 'dispatcher') {
            if (L.dispatcherSlot === 'center') setLayout({ activeTabId: 'dispatcher' });
            else setLayout({ panelVisible: true, panelTab: 'dispatcher' });
          }
          select(a.id);
        }}
      >
        {current && <span className="absolute top-2 bottom-2 left-0 w-0.5" style={{ background: 'var(--accent)' }} />}
        <Icon size={20} strokeWidth={1.7} />
        {a.id === 'sessions' && live > 0 && (
          <span className="absolute top-1.5 right-1.5 grid min-w-4 place-items-center rounded-full px-1 hs-h tabular" style={{ background: 'var(--accent)', color: 'var(--accent-fg)', fontSize: 10, height: 16 }}>{live}</span>
        )}
      </button>
    );
  };
  return (
    <nav className="flex shrink-0 flex-col items-center border-r border-line" style={{ width: 'var(--act)', background: 'var(--chrome)' }} aria-label="Navegação principal">
      {ACTIVITIES.map(item)}
      <span className="flex-1" />
      {item({ id: 'settings', label: 'Configurações', icon: Settings })}
    </nav>
  );
}

/* ------------------------------ Área de editores ------------------------------ */

function tabIcon(tab: Tab) {
  if (tab.kind === 'dispatcher') return <MessageSquareText size={14} />;
  if (tab.kind === 'routing') return <Route size={14} />;
  if (tab.kind === 'radar') return <Gauge size={14} />;
  if (tab.kind === 'diff') return <GitBranch size={14} />;
  if (tab.kind === 'report') return <ListChecks size={14} />;
  return <FileCode2 size={14} />;
}

function EditorArea() {
  const L = useStore((s) => s.layout);
  const setLayout = useStore((s) => s.setLayout);
  const closeTab = useStore((s) => s.closeTab);
  const dirty = useStore((s) => s.dirty);
  const moveDispatcher = useStore((s) => s.moveDispatcher);
  const project = useActiveProject();
  const active = L.tabs.find((t) => t.id === L.activeTabId);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-2">
      {L.tabs.length > 0 && (
        <div className="flex shrink-0 overflow-x-auto border-b border-line bg-surface" style={{ height: 'calc(var(--row) + 8px)' }} role="tablist" aria-label="Abas abertas">
          {L.tabs.map((t) => (
            <div key={t.id} className="hs-tab" aria-selected={t.id === L.activeTabId} role="tab">
              <button type="button" className="flex items-center gap-1.5" onClick={() => setLayout({ activeTabId: t.id })} onAuxClick={(e) => e.button === 1 && closeTab(t.id)}>
                <span className="text-muted">{tabIcon(t)}</span>
                {t.title}
                {t.path && dirty[t.path] && <Circle size={8} fill="currentColor" className="text-fg" aria-label="não salvo" />}
              </button>
              {t.kind !== 'dispatcher' ? (
                <button type="button" className="hs-icon-btn" style={{ width: 20, height: 20 }} onClick={() => closeTab(t.id)} aria-label={`Fechar ${t.title}`}><X size={12} /></button>
              ) : (
                <span className="w-1" />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0" style={{ display: active?.kind === 'dispatcher' ? 'block' : 'none' }}>
          <DispatcherSlot where="center" />
        </div>
        {L.tabs.filter((t) => t.kind === 'file' && t.path).map((t) => (
          <div key={t.id} className="absolute inset-0" style={{ display: t.id === L.activeTabId ? 'block' : 'none' }}>
            <CodeEditor path={t.path as string} active={t.id === L.activeTabId} />
          </div>
        ))}
        {active?.kind === 'routing' && <div className="absolute inset-0"><RoutingStudio /></div>}
        {active?.kind === 'radar' && <div className="absolute inset-0"><RadarTab /></div>}
        {active?.kind === 'diff' && active.path && <div className="absolute inset-0"><DiffTab path={active.path} /></div>}
        {active?.kind === 'report' && <div className="absolute inset-0"><ReportTab id={active.id.replace('report:', '')} /></div>}
        {!active && (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <div className="hs-h">{project ? 'Nenhum arquivo aberto' : 'Nenhum projeto aberto'}</div>
              <p className="mt-1 hs-sm text-muted">Abra um arquivo no Explorer ou use <Kbd>Ctrl+P</Kbd>.</p>
              {L.dispatcherSlot === 'panel' && (
                <button type="button" className="hs-btn mt-3" onClick={() => moveDispatcher('center')}>Restaurar o Dispatcher ao centro</button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Painel inferior ------------------------------ */

function BottomPanel() {
  const L = useStore((s) => s.layout);
  const setLayout = useStore((s) => s.setLayout);
  const tabs: { id: typeof L.panelTab; label: string; icon: ReactNode; disabled?: boolean }[] = [
    ...(L.dispatcherSlot === 'panel' ? [{ id: 'dispatcher' as const, label: 'Dispatcher', icon: <MessageSquareText size={13} /> }] : []),
    { id: 'output', label: 'Verificação', icon: <CheckCircle2 size={13} /> },
    { id: 'events', label: 'Eventos do core', icon: <ActivityIcon size={13} /> },
    { id: 'terminal', label: 'Terminal (v0.3)', icon: <TerminalSquare size={13} />, disabled: true },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2" style={{ height: 'calc(var(--row) + 6px)' }} role="tablist" aria-label="Painel inferior">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={L.panelTab === t.id}
            disabled={t.disabled}
            title={t.disabled ? 'Terminal interativo (PTY) chega na v0.3' : undefined}
            className="hs-btn hs-btn-ghost"
            style={L.panelTab === t.id ? { color: 'var(--fg)', boxShadow: 'inset 0 -2px 0 var(--accent)', borderRadius: 0 } : { color: 'var(--muted)' }}
            onClick={() => setLayout({ panelTab: t.id })}
          >
            {t.icon}{t.label}
          </button>
        ))}
        <span className="flex-1" />
        <button type="button" className="hs-icon-btn" onClick={() => setLayout({ panelMaximized: !L.panelMaximized })} aria-label={L.panelMaximized ? 'Restaurar painel' : 'Maximizar painel'}>
          {L.panelMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
        <button type="button" className="hs-icon-btn" onClick={() => setLayout({ panelVisible: false, panelMaximized: false })} aria-label="Recolher painel"><ChevronDown size={14} /></button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0" style={{ display: L.panelTab === 'dispatcher' && L.dispatcherSlot === 'panel' ? 'block' : 'none' }}>
          <DispatcherSlot where="panel" />
        </div>
        {L.panelTab === 'output' && (
          <pre className="m-0 h-full overflow-auto p-3 hs-code hs-xs text-muted">
{`[16:01:12] verify-bundle iniciado · headSha 73b5154 · treeStateHash 5d1e…
[16:01:40] biome ci .                 ok
[16:02:31] pnpm -r typecheck          ok
[16:04:58] vitest run                 444 aprovados · 0 pulados
[16:06:10] cargo test                 35 aprovados
[16:06:10] resultado: aprovado · `}<span className="text-warn">desatualizado: o worktree mudou às 16:12</span>{`
(dados simulados)`}
          </pre>
        )}
        {L.panelTab === 'events' && (
          <pre className="m-0 h-full overflow-auto p-3 hs-code hs-xs text-muted">
{`core.status        ready · pipe \\\\.\\pipe\\harness-studio-PrgLu
quota.updated      codex observed 62% (5 h)
quota.updated      claude observed 34% (5 h)
quota.updated      antigravity unavailable · timeout 20 s
policy.updated     v5 · routing.yaml
(dados simulados)`}
          </pre>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Barra de status ------------------------------ */

function ProjectSwitcher() {
  const project = useActiveProject();
  const s = useStore();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className="hs-status-item hs-status-strong" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title="Trocar de projeto (Ctrl+O abre pasta)">
        <FolderOpen size={12} />
        <span>{project?.name ?? 'Nenhum projeto'}</span>
        <ChevronUp size={11} className="opacity-70" />
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={360} placement="top">
        <button type="button" className="hs-menu-item" onClick={() => { s.setFolderPicker(true); setOpen(false); }}>
          <FolderOpen size={14} />Abrir pasta…<span className="ml-auto"><Kbd>Ctrl+O</Kbd></span>
        </button>
        <div className="my-1 border-t border-line" />
        <div className="px-2 py-1 hs-section-title">Recentes</div>
        {s.projects.length === 0 && <div className="px-2 pb-2 hs-xs text-subtle">Nenhum projeto aberto ainda.</div>}
        {s.projects.map((p) => (
          <button key={p.id} type="button" className="hs-menu-item" data-active={p.id === s.activeProjectId} onClick={() => { s.openProject(p.id); setOpen(false); }}>
            <span className="min-w-0 flex-1">
              <span className="block">{p.name}</span>
              <span className="block truncate hs-xs text-subtle">{p.path}</span>
            </span>
            <span className="hs-xs text-subtle">{p.git ? p.git.branch : 'sem Git'}</span>
          </button>
        ))}
        {s.activeProjectId && (
          <>
            <div className="my-1 border-t border-line" />
            <button type="button" className="hs-menu-item" onClick={() => { s.closeProject(); setOpen(false); }}>Fechar projeto</button>
          </>
        )}
      </Popover>
    </>
  );
}

const MODE_STATUS = {
  direct: { label: 'Direto', icon: Send },
  orchestrator: { label: 'Orquestrador', icon: Workflow },
  zero: { label: 'Zero-Cota', icon: Zap },
} as const;

/** Rodapé = centro operacional: projeto, Git, core, modo, sessões, editor e aparência. */
function StatusBar() {
  const project = useActiveProject();
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const cursor = useStore((s) => s.cursor);
  const L = useStore((s) => s.layout);
  const mode = useStore((s) => s.mode);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const selectActivity = useStore((s) => s.selectActivity);
  const openTab = useStore((s) => s.openTab);
  const active = L.tabs.find((t) => t.id === L.activeTabId);
  const liveList = Object.values(sessions).filter((x) => x.projectId === pid && !['concluída', 'interrompida', 'falhou'].includes(x.state));
  const live = liveList.length;
  const warm = warmCount(pid);
  const M = MODE_STATUS[mode];
  return (
    <footer className="hs-statusbar" role="contentinfo">
      <ProjectSwitcher />
      {project?.git ? (
        <span className="hs-status-item" title="Branch e worktree"><GitBranch size={12} />{project.git.branch} · {project.git.worktree}</span>
      ) : project ? (
        <span className="hs-status-item opacity-70">sem Git</span>
      ) : null}
      <span className="hs-status-sep" />
      <span className="hs-status-item" title="Core local (Node) conectado"><span className="size-1.5 rounded-full" style={{ background: 'var(--ok)' }} />core pronto</span>
      <button type="button" className="hs-status-item" onClick={() => openTab({ id: 'dispatcher', kind: 'dispatcher', title: 'Dispatcher' })} title="Modo atual do Dispatcher"><M.icon size={12} />{M.label}</button>
      <button type="button" className="hs-status-item" onClick={() => selectActivity('sessions')} title="Sessões do projeto">
        <Bot size={12} />{live} {live === 1 ? 'sessão ativa' : 'sessões ativas'}
        {warm > 0 && <span className="flex items-center gap-0.5" style={{ color: 'var(--warn)' }}><Flame size={11} />{warm}</span>}
      </button>
      <span className="flex-1" />
      {active?.kind === 'file' && active.path && (
        <>
          {cursor && <span className="hs-status-item tabular">Ln {cursor.line}, Col {cursor.col}</span>}
          <span className="hs-status-item">UTF-8 · LF</span>
          <span className="hs-status-item">{languageLabel(active.path)}</span>
          <span className="hs-status-sep" />
        </>
      )}
      <span className="hs-status-item"><Zap size={12} />Zero-Cota pronto</span>
      <button type="button" className="hs-status-item" onClick={() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')} aria-label={`Tema: ${theme === 'dark' ? 'escuro' : theme === 'light' ? 'claro' : 'sistema'}`} title="Alternar tema (escuro → claro → sistema)">
        {theme === 'dark' ? <Moon size={12} /> : theme === 'light' ? <Sun size={12} /> : <Monitor size={12} />}
      </button>
      <span className="hs-sim">Protótipo · dados simulados</span>
    </footer>
  );
}

/* ------------------------------ Paleta de comandos ------------------------------ */

function CommandPalette() {
  const s = useStore();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (s.paletteOpen) {
      setQ('');
      setIdx(0);
      window.setTimeout(() => input.current?.focus(), 0);
    }
  }, [s.paletteOpen]);
  const items = useMemo(() => {
    const files = Object.keys(
      // lista plana dos arquivos simulados
      {
        'packages/core/src/main.ts': 1,
        'packages/core/src/telemetry/quota/scheduler.ts': 1,
        'apps/desktop/src/App.tsx': 1,
        'apps/desktop/src/views/overview/QuotaCard.tsx': 1,
        'apps/desktop/src-tauri/src/lib.rs': 1,
        'packages/protocol/src/routing.default.yaml': 1,
        'docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md': 1,
        'docs/releases/v0.1.md': 1,
        'README.md': 1,
        'package.json': 1,
      },
    );
    const cmds: { label: string; hint: string; run: () => void }[] = [
      { label: 'Abrir pasta…', hint: 'Projeto', run: () => s.setFolderPicker(true) },
      { label: 'Encaixar Dispatcher embaixo', hint: 'Layout', run: () => s.moveDispatcher('panel') },
      { label: 'Restaurar Dispatcher ao centro', hint: 'Layout', run: () => s.moveDispatcher('center') },
      { label: 'Abrir Routing Studio', hint: 'Roteamento', run: () => s.openTab({ id: 'routing', kind: 'routing', title: 'Routing Studio' }) },
      { label: 'Abrir Insights e cotas', hint: 'Insights', run: () => s.openTab({ id: 'radar', kind: 'radar', title: 'Insights' }) },
      { label: 'Cotas: só círculos', hint: 'Aparência', run: () => s.setQuotaDisplay('compact') },
      { label: 'Cotas: círculos com percentual', hint: 'Aparência', run: () => s.setQuotaDisplay('expanded') },
      { label: 'Tema: escuro', hint: 'Aparência', run: () => s.setTheme('dark') },
      { label: 'Tema: claro', hint: 'Aparência', run: () => s.setTheme('light') },
      { label: 'Tema: sistema', hint: 'Aparência', run: () => s.setTheme('system') },
      ...THEMES.map((t) => ({ label: `Tema: ${t.label}`, hint: 'Aparência', run: () => s.setDirection(t.id) })),
      { label: 'Modo Zero-Cota', hint: 'Dispatcher', run: () => s.setMode('zero') },
      { label: 'Modo Direto', hint: 'Dispatcher', run: () => s.setMode('direct') },
      { label: 'Modo Orquestrador', hint: 'Dispatcher', run: () => s.setMode('orchestrator') },
    ];
    const fileItems = s.activeProjectId ? files.map((f) => ({ label: f, hint: 'Arquivo', run: () => s.openFile(f) })) : [];
    const all = [...cmds, ...fileItems];
    const needle = q.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
    return all.filter((i) => i.label.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').includes(needle)).slice(0, 12);
  }, [q, s]);

  return (
    <Dialog open={s.paletteOpen} onClose={() => s.setPalette(false)} title="Comandos e arquivos" width={560} labelledBy="palette-title">
      <div className="p-2">
        <input
          ref={input}
          autoFocus
          className="hs-input w-full"
          placeholder="Digite um comando ou nome de arquivo"
          value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, items.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
            if (e.key === 'Enter' && items[idx]) { items[idx].run(); s.setPalette(false); }
          }}
          aria-label="Buscar comando ou arquivo"
        />
        <div className="mt-1 max-h-[50vh] overflow-y-auto" role="listbox">
          {items.length === 0 && <div className="px-2 py-3 hs-sm text-muted">Nada encontrado para “{q}”.</div>}
          {items.map((i, n) => (
            <button key={i.label} type="button" role="option" aria-selected={n === idx} className="hs-menu-item" data-active={n === idx} onMouseEnter={() => setIdx(n)} onClick={() => { i.run(); s.setPalette(false); }}>
              <span className="min-w-0 flex-1 truncate">{i.label}</span>
              <span className="hs-xs text-subtle">{i.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Seletor de pasta (simula o diálogo nativo) ------------------------------ */

function FolderPicker() {
  const s = useStore();
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (s.folderPickerOpen) { setSel(null); setError(null); setBusy(false); }
  }, [s.folderPickerOpen]);
  const choice = PICKER_FOLDERS.find((f) => f.path === sel);
  return (
    <Dialog open={s.folderPickerOpen} onClose={() => s.setFolderPicker(false)} title="Abrir pasta" width={560} labelledBy="picker-title">
      <div className="p-4">
        <p className="hs-xs text-warn">No app real, este passo é o seletor nativo do Windows (tauri-plugin-dialog). Aqui ele é simulado.</p>
        <div className="mt-3 overflow-hidden rounded-[var(--r-s)] border border-line">
          <div className="border-b border-line bg-surface px-3 py-1.5 hs-xs text-muted">C:\Users\PrgLu\Projetos</div>
          {PICKER_FOLDERS.map((f) => (
            <button key={f.path} type="button" className="hs-menu-item" data-active={sel === f.path} style={{ borderRadius: 0 }} onClick={() => { setSel(f.path); setError(null); }} onDoubleClick={() => setSel(f.path)}>
              <FolderOpen size={14} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="truncate hs-xs text-subtle">{f.path}</span>
            </button>
          ))}
        </div>
        {error && <div className="mt-3 flex items-start gap-2 hs-sm" style={{ color: 'var(--danger)' }} role="alert"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{error}</div>}
        {choice?.projectId && (
          <div className="mt-3 hs-xs text-muted">
            {KNOWN_PROJECTS.find((p) => p.id === choice.projectId)?.git ? 'Repositório Git detectado.' : 'Esta pasta não tem Git. Ela abre normalmente; mudanças e worktrees ficam indisponíveis.'}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="hs-btn" onClick={() => s.setFolderPicker(false)}>Cancelar</button>
          <button
            type="button"
            className="hs-btn hs-btn-primary"
            disabled={!sel || busy}
            onClick={() => {
              if (!choice) return;
              if (!choice.projectId) {
                setError('Sem permissão de leitura em C:\\Windows\\System32\\config. Escolha uma pasta do seu usuário.');
                return;
              }
              setBusy(true);
              window.setTimeout(() => {
                s.openProject(choice.projectId as string);
                s.setFolderPicker(false);
              }, 450);
            }}
          >
            {busy ? 'Cadastrando…' : 'Abrir como projeto'}
          </button>
        </div>
        <p className="mt-3 hs-xs text-subtle">Fluxo real: diálogo nativo → projects.add (valida caminho, acesso e Git) → projects.setActive → Explorer indexa e observa a pasta.</p>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Toasts e confirmação ------------------------------ */

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-50 flex flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="hs-menu hs-enter pointer-events-auto flex max-w-[420px] items-center gap-3 px-3 py-2 hs-sm">
          <span className="flex-1">{t.text}</span>
          {t.action && <button type="button" className="hs-btn" onClick={() => { t.action?.run(); dismiss(t.id); }}>{t.action.label}</button>}
          <button type="button" className="hs-icon-btn" onClick={() => dismiss(t.id)} aria-label="Dispensar"><X size={13} /></button>
        </div>
      ))}
    </div>
  );
}

function Confirm() {
  const c = useStore((s) => s.confirm);
  const ask = useStore((s) => s.askConfirm);
  return (
    <Dialog open={!!c} onClose={() => ask(null)} title={c?.title ?? ''} width={460} labelledBy="confirm-title">
      <div className="p-4">
        <p className="hs-sm text-muted">{c?.body}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="hs-btn" onClick={() => ask(null)} autoFocus>Cancelar</button>
          <button type="button" className={c?.danger ? 'hs-btn hs-btn-danger' : 'hs-btn hs-btn-primary'} onClick={() => { c?.onConfirm(); ask(null); }}>{c?.confirmLabel}</button>
        </div>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Shell ------------------------------ */

function useSystemDark() {
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => setDark(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return dark;
}

export function App() {
  const s = useStore();
  const L = s.layout;
  const systemDark = useSystemDark();
  const effective = s.theme === 'system' ? (systemDark ? 'dark' : 'light') : s.theme;
  const mainRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = useStore.subscribe((st) => persist(st));
    return unsub;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'k' || (k === 'p' && !e.shiftKey)) { e.preventDefault(); s.setPalette(true); }
      else if (k === 'b' && e.altKey) { e.preventDefault(); s.setLayout({ dockVisible: !L.dockVisible }); }
      else if (k === 'b') { e.preventDefault(); s.setLayout({ sidebarVisible: !L.sidebarVisible }); }
      else if (k === 'j') { e.preventDefault(); s.setLayout({ panelVisible: !L.panelVisible }); }
      else if (k === 'o') { e.preventDefault(); s.setFolderPicker(true); }
      else if (k === 'w' && L.activeTabId && L.activeTabId !== 'dispatcher') { e.preventDefault(); s.closeTab(L.activeTabId); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s, L]);

  // Larguras mínimas para caber em 1536×816 (KobzBook4 a 125%) e em janelas menores.
  const resizeSidebar = (d: number) => s.setLayout({ sidebarWidth: clamp(L.sidebarWidth + d, 200, 460) });
  const resizeDock = (d: number) => s.setLayout({ dockWidth: clamp(L.dockWidth - d, 300, Math.max(320, (mainRef.current?.clientWidth ?? 1200) * 0.5)) });
  const resizePanel = (d: number) => s.setLayout({ panelHeight: clamp(L.panelHeight - d, 120, Math.max(160, (centerRef.current?.clientHeight ?? 600) - 140)) });

  return (
    <div className="hs-app flex h-full flex-col overflow-hidden" data-direction={s.direction} data-theme={effective}>
      <TopBar />
      <div ref={mainRef} className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityBar />
        {L.sidebarVisible && (
          <>
            <div className="shrink-0" style={{ width: L.sidebarWidth }}>
              <SideBar />
            </div>
            <Splitter orientation="vertical" label="Redimensionar barra lateral" onDelta={resizeSidebar} onReset={() => s.setLayout({ sidebarWidth: 260 })} />
          </>
        )}
        <div ref={centerRef} className="flex min-w-0 flex-1 flex-col">
          {!(L.panelVisible && L.panelMaximized) && (
            <div className="min-h-0 flex-1">
              <EditorArea />
            </div>
          )}
          {L.panelVisible && (
            <>
              {!L.panelMaximized && <Splitter orientation="horizontal" label="Redimensionar painel inferior" onDelta={resizePanel} onReset={() => s.setLayout({ panelHeight: 280 })} />}
              <div className="shrink-0" style={L.panelMaximized ? { flex: 1, minHeight: 0 } : { height: L.panelHeight }}>
                <BottomPanel />
              </div>
            </>
          )}
          {!L.panelVisible && L.dispatcherSlot === 'panel' && (
            <div className="hidden"><DispatcherSlot where="panel" /></div>
          )}
        </div>
        {L.dockVisible && (
          <>
            <Splitter orientation="vertical" label="Redimensionar Agent Dock" onDelta={resizeDock} onReset={() => s.setLayout({ dockWidth: 380 })} />
            <div className="shrink-0" style={{ width: L.dockWidth }}>
              <AgentDock />
            </div>
          </>
        )}
      </div>
      <StatusBar />
      <DispatcherHost />
      <CommandPalette />
      <FolderPicker />
      <Toasts />
      <Confirm />
    </div>
  );
}

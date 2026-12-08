import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  FileDiff,
  GripVertical,
  Maximize2,
  Minimize2,
  OctagonX,
  PanelRightClose,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { EFFORT_LABEL, modelLabel, PROVIDERS, QUOTAS, type SessionEvent, type SessionState } from './data';
import { type Session, useStore } from './store';
import { ContextRing, PaneQuotaOrb, sessionContext } from './Indicators';
import { HeatChip, liveWarmth } from './Warm';
import { HarnessMark, Popover, SimTag, Splitter } from './ui';

export const STATE_TONE: Record<SessionState, string> = {
  iniciando: 'var(--info)',
  executando: 'var(--info)',
  'aguardando aprovação': 'var(--warn)',
  bloqueada: 'var(--danger)',
  interrompida: 'var(--subtle)',
  concluída: 'var(--ok)',
  falhou: 'var(--danger)',
};

export function StateBadge({ state }: { state: SessionState }) {
  const live = state === 'executando' || state === 'iniciando';
  return (
    <span className="hs-badge" style={{ color: STATE_TONE[state], background: `color-mix(in srgb, ${STATE_TONE[state]} 14%, transparent)` }}>
      {live ? <CircleDashed size={11} className="hs-pulse" /> : state === 'concluída' ? <Check size={11} /> : state === 'aguardando aprovação' ? <AlertTriangle size={11} /> : <Square size={9} />}
      {state}
    </span>
  );
}

function EventRow({ e, session }: { e: SessionEvent; session: Session }) {
  const approve = useStore((s) => s.approve);
  const openTab = useStore((s) => s.openTab);
  const [open, setOpen] = useState(false);
  const time = <span className="w-[54px] shrink-0 hs-xs tabular text-subtle">{e.t}</span>;
  switch (e.kind) {
    case 'status':
      return <div className="flex gap-2 py-1 hs-xs text-muted">{time}<span>{e.text}</span></div>;
    case 'model': {
      const mismatch = !e.requested.startsWith(e.effective);
      return (
        <div className="flex gap-2 py-1 hs-xs">
          {time}
          <span className={mismatch ? 'text-warn' : 'text-muted'}>
            Modelo efetivo: <span className="hs-code">{e.effective}</span>
            {mismatch ? ` (diferente do solicitado ${e.requested})` : ' · igual ao solicitado'}
          </span>
        </div>
      );
    }
    case 'output':
      return (
        <div className="flex gap-2 py-1.5">
          {time}
          <span className="hs-read" style={{ fontSize: 'var(--fs)', lineHeight: 1.5 }}>{e.text}</span>
        </div>
      );
    case 'tool':
      return (
        <div className="py-0.5">
          <button type="button" className="flex w-full items-center gap-2 rounded-[var(--r-s)] py-0.5 text-left hs-xs hover:bg-hover" onClick={() => setOpen(!open)} aria-expanded={open}>
            {time}
            {open ? <ChevronDown size={12} className="text-subtle" /> : <ChevronRight size={12} className="text-subtle" />}
            <Wrench size={12} className="text-muted" />
            <span className="hs-code">{e.name}</span>
            <span className="truncate text-muted">{e.arg}</span>
            <span className="ml-auto shrink-0" style={{ color: e.ok ? 'var(--ok)' : 'var(--danger)' }}>{e.ok ? 'ok' : 'erro'}</span>
          </button>
          {open && <div className="ml-[76px] border-l border-line pl-2 hs-xs text-muted">{e.result}</div>}
        </div>
      );
    case 'file':
      return (
        <div className="flex items-center gap-2 py-1 hs-xs">
          {time}
          <FileDiff size={12} className="text-muted" />
          <span className="hs-code truncate">{e.path}</span>
          <span className="text-ok tabular">+{e.add}</span>
          <span className="tabular" style={{ color: 'var(--danger)' }}>−{e.del}</span>
          <span className="text-subtle">{e.change}</span>
          <button type="button" className="ml-auto hs-btn hs-btn-ghost" onClick={() => openTab({ id: `diff:${e.path}`, kind: 'diff', title: `Diff ${e.path.split('/').pop()}`, path: e.path })}>Ver diff</button>
        </div>
      );
    case 'approval': {
      const pending = session.state === 'aguardando aprovação';
      return (
        <div className="my-1.5 rounded-[var(--r-m)] border p-2.5" style={{ borderColor: 'color-mix(in srgb, var(--warn) 55%, transparent)', background: 'var(--warn-soft)' }}>
          <div className="flex items-center gap-2 hs-sm hs-h"><AlertTriangle size={14} className="text-warn" />{e.text}</div>
          <div className="mt-0.5 hs-xs text-muted">{e.detail}</div>
          {pending ? (
            <div className="mt-2 flex gap-2">
              <button type="button" className="hs-btn hs-btn-primary" onClick={() => approve(session.id, true)}>Aprovar patch</button>
              <button type="button" className="hs-btn" onClick={() => approve(session.id, false)}>Recusar</button>
              <button type="button" className="hs-btn hs-btn-ghost" onClick={() => openTab({ id: 'diff:packages/core/src/main.ts', kind: 'diff', title: 'Diff main.ts', path: 'packages/core/src/main.ts' })}>Revisar diff</button>
            </div>
          ) : (
            <div className="mt-1 hs-xs text-subtle">Respondida</div>
          )}
        </div>
      );
    }
    case 'verify':
      return (
        <div className="flex gap-2 py-1 hs-xs">
          {time}
          <span style={{ color: e.ok ? 'var(--ok)' : 'var(--danger)' }}>{e.ok ? <Check size={12} className="mr-1 inline" /> : null}{e.text}</span>
        </div>
      );
    case 'usage':
      return (
        <div className="flex gap-2 py-1 hs-xs text-muted">
          {time}
          <span className="tabular">Turno: {e.input.toLocaleString('pt-BR')} entrada · {e.output.toLocaleString('pt-BR')} saída · {e.cached.toLocaleString('pt-BR')} em cache</span>
        </div>
      );
    case 'error':
      return <div className="flex gap-2 py-1 hs-xs" style={{ color: 'var(--danger)' }}>{time}{e.text}</div>;
  }
}

function SessionPane({
  session,
  index,
  total,
  collapsed,
  maximized,
}: {
  session: Session;
  index: number;
  total: number;
  collapsed: boolean;
  maximized: boolean;
}) {
  const s = useStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const quota = QUOTAS.find((q) => q.provider === session.provider);
  const usage = session.events.filter((e) => e.kind === 'usage') as Extract<SessionEvent, { kind: 'usage' }>[];
  const tokens = usage.reduce((acc, u) => acc + u.input + u.output, 0);
  const files = session.events.filter((e) => e.kind === 'file').length;
  const tools = session.events.filter((e) => e.kind === 'tool').length;
  const effective = (session.events.find((e) => e.kind === 'model') as Extract<SessionEvent, { kind: 'model' }> | undefined)?.effective;
  const active = !['concluída', 'interrompida', 'falhou'].includes(session.state);

  return (
    <section
      className="hs-pane flex min-h-0 flex-1 flex-col"
      aria-label={`Sessão ${session.title}`}
      draggable={false}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('text/hs-session');
        if (id && id !== session.id) s.movePane(id, index);
      }}
    >
      <header className="flex shrink-0 items-center gap-1.5 border-b border-line px-1.5" style={{ height: 'calc(var(--row) + 6px)' }}>
        <span
          className="grid h-full cursor-grab place-items-center px-0.5 text-subtle"
          draggable
          onDragStart={(e) => e.dataTransfer.setData('text/hs-session', session.id)}
          title="Arraste para reorganizar"
          aria-hidden="true"
        >
          <GripVertical size={14} />
        </span>
        <button type="button" className="hs-icon-btn" onClick={() => s.toggleCollapsePane(session.id)} aria-label={collapsed ? 'Expandir painel' : 'Recolher painel'} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <HarnessMark provider={session.provider} />
        <div className="min-w-0 flex-1">
          <div className="truncate hs-sm hs-h">{session.title}</div>
        </div>
        {collapsed && <StateBadge state={session.state} />}
        <span className="flex shrink-0 items-center gap-1" role="group" aria-label="Cota do harness e contexto da sessão">
          <PaneQuotaOrb provider={session.provider} />
          <ContextRing info={sessionContext(session)} scope="sessão" size={16} showLabel placement="bottom" />
        </span>
        <button type="button" className="hs-icon-btn" onClick={() => s.toggleMaximizePane(session.id)} aria-label={maximized ? 'Restaurar tamanho' : 'Maximizar no dock'}>
          {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
        <button ref={menuBtn} type="button" className="hs-icon-btn" onClick={() => setMenuOpen(!menuOpen)} aria-label="Mais ações da sessão" aria-haspopup="menu">
          <ChevronDown size={13} />
        </button>
        <button type="button" className="hs-icon-btn" onClick={() => s.unpinSession(session.id)} aria-label="Fechar painel (a sessão continua)" title="Fechar painel. A sessão continua ativa.">
          <X size={14} />
        </button>
        <Popover anchor={menuBtn.current} open={menuOpen} onClose={() => setMenuOpen(false)} align="end" width={240}>
          <button type="button" className="hs-menu-item" disabled={index === 0} onClick={() => { s.movePane(session.id, index - 1); setMenuOpen(false); }}>Mover para cima</button>
          <button type="button" className="hs-menu-item" disabled={index === total - 1} onClick={() => { s.movePane(session.id, index + 1); setMenuOpen(false); }}>Mover para baixo</button>
          <button type="button" className="hs-menu-item" onClick={() => { s.unpinSession(session.id); setMenuOpen(false); }}><PanelRightClose size={14} />Fechar painel (sessão continua)</button>
          <div className="my-1 border-t border-line" />
          <button type="button" className="hs-menu-item" disabled={!active} onClick={() => { s.interruptSession(session.id); setMenuOpen(false); }} style={active ? { color: 'var(--danger)' } : undefined}>
            <OctagonX size={14} />Interromper execução…
          </button>
        </Popover>
      </header>
      {!collapsed && (
        <>
          <div className="shrink-0 space-y-0.5 border-b border-line px-3 py-1.5 hs-xs" title={`Harness: ${PROVIDERS[session.provider].transport}`}>
            <div className="flex items-center gap-2">
              <StateBadge state={session.state} />
              <span className="min-w-0 flex-1 truncate text-muted">{session.role}{session.parentId ? ' · delegada pelo coordenador' : ''}</span>
              <HeatChip w={liveWarmth(session)} />
            </div>
            <div className="flex items-center gap-1.5 truncate">
              <span className="text-muted">Solicitado</span>
              <span>{modelLabel(session.model)} · {EFFORT_LABEL[session.effort].toLowerCase()}</span>
              <span className="text-subtle">→</span>
              <span className="text-muted">efetivo</span>
              {effective ? <span>{modelLabel(effective)}</span> : <span className="text-subtle">aguardando o harness</span>}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
            {session.events.length === 0 ? (
              <div className="py-3 text-center hs-xs text-subtle">Nenhum evento recebido ainda.</div>
            ) : (
              session.events.map((e, i) => <EventRow key={`${session.id}-${i}`} e={e} session={session} />)
            )}
          </div>
          <footer className="flex shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-line px-3 py-1 hs-xs text-muted tabular">
            <span>{tools} ferramentas</span>
            <span>{files} arquivos</span>
            <span>{tokens.toLocaleString('pt-BR')} tokens</span>
            <span className="ml-auto text-subtle">{quota?.state === 'observed' ? 'cota no cabeçalho' : 'cota indisponível'}</span>
          </footer>
        </>
      )}
    </section>
  );
}

export function AgentDock() {
  const layout = useStore((s) => s.layout);
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const pin = useStore((s) => s.pinSession);
  const setLayout = useStore((s) => s.setLayout);
  const host = useRef<HTMLDivElement>(null);
  const [listOpen, setListOpen] = useState(false);
  const listBtn = useRef<HTMLButtonElement>(null);

  const visible = layout.dockPanes.map((id) => sessions[id]).filter(Boolean) as Session[];
  const projectSessions = Object.values(sessions).filter((x) => x.projectId === pid);
  const hidden = projectSessions.filter((x) => !layout.dockPanes.includes(x.id));
  const shown = layout.maximizedPane ? visible.filter((v) => v.id === layout.maximizedPane) : visible;

  const weight = (id: string) => layout.paneWeights[id] ?? 1;
  const resize = (i: number, delta: number) => {
    const el = host.current;
    if (!el) return;
    const a = shown[i];
    const b = shown[i + 1];
    if (!a || !b) return;
    const total = shown.reduce((acc, x) => acc + weight(x.id), 0);
    const px = el.clientHeight / total;
    const da = delta / px;
    const wa = Math.max(0.25, weight(a.id) + da);
    const wb = Math.max(0.25, weight(b.id) - da);
    setLayout({ paneWeights: { ...layout.paneWeights, [a.id]: wa, [b.id]: wb } });
  };

  return (
    <aside className="flex h-full min-h-0 flex-col bg-surface" aria-label="Agent Dock">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3" style={{ height: 'calc(var(--row) + 4px)' }}>
        <span className="hs-h hs-sm">Agent Dock</span>
        <span className="hs-xs text-muted tabular">{visible.length} de 3 visíveis</span>
        <span className="flex-1" />
        <button ref={listBtn} type="button" className="hs-btn hs-btn-ghost" onClick={() => setListOpen(!listOpen)} disabled={projectSessions.length === 0}>
          Sessões{hidden.length > 0 ? ` · +${hidden.length}` : ''}
          <ChevronDown size={13} />
        </button>
        <Popover anchor={listBtn.current} open={listOpen} onClose={() => setListOpen(false)} align="end" width={300}>
          {projectSessions.map((x) => (
            <button key={x.id} type="button" className="hs-menu-item" onClick={() => { pin(x.id); setListOpen(false); }}>
              <HarnessMark provider={x.provider} size={16} />
              <span className="min-w-0 flex-1 truncate">{x.title}</span>
              <StateBadge state={x.state} />
            </button>
          ))}
          <div className="border-t border-line px-2 pt-1.5 pb-1 hs-xs text-subtle">Abrir uma 4ª sessão substitui a mais antiga visível; nenhuma sessão é encerrada.</div>
        </Popover>
        <SimTag />
      </div>
      {shown.length === 0 ? (
        <div className="grid flex-1 place-items-center p-6 text-center">
          <div>
            <div className="hs-h hs-sm">Nenhuma sessão encaixada</div>
            <p className="mt-1 hs-xs text-muted" style={{ maxWidth: 260 }}>
              Ao enviar no modo Direto ou Orquestrador, cada sessão abre aqui. Até 3 ficam visíveis; as demais ficam na lista de sessões.
            </p>
          </div>
        </div>
      ) : (
        <div ref={host} className="flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto p-1.5">
          {shown.map((session, i) => {
            const collapsed = layout.collapsedPanes.includes(session.id);
            return (
              <Fragment key={session.id}>
                <div
                  className="flex min-h-0 flex-col"
                  style={collapsed ? { flex: 'none' } : { flex: `${weight(session.id)} 1 0px`, minHeight: 120 }}
                >
                  <SessionPane
                    session={session}
                    index={layout.dockPanes.indexOf(session.id)}
                    total={visible.length}
                    collapsed={collapsed}
                    maximized={layout.maximizedPane === session.id}
                  />
                </div>
                {i < shown.length - 1 && (
                  <div className="py-0.5">
                    <Splitter orientation="horizontal" label="Redimensionar painéis de sessão" onDelta={(d) => resize(i, d)} />
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
    </aside>
  );
}

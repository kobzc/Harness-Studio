/**
 * Iteração 2 — indicadores circulares.
 *  - QuotaOrbs: um círculo por harness (núcleo = identidade do harness, arco = cota restante da janela de 5 h).
 *  - ContextRing: anel de ocupação da janela de contexto, com 4 limiares.
 * Tudo aqui lê dados SIMULADOS de data.ts; no produto as fontes são quota_snapshots, capabilities e usage.turn.
 */
import { ChevronsLeftRight, ChevronsRightLeft } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CONTEXT_WINDOW,
  type ContextLevel,
  contextColor,
  contextLevel,
  fmtTokens,
  modelLabel,
  PROVIDER_ORDER,
  PROVIDERS,
  type ProviderId,
  QUOTA_PACE,
  QUOTAS,
  quotaTone,
  type SessionEvent,
} from './data';
import { EMPTY_MESSAGES, type Session, useStore } from './store';
import { HarnessMark, SimTag } from './ui';

/* ------------------------------ Cartão flutuante (hover + foco) ------------------------------ */

export function HoverCard({
  children,
  content,
  width = 300,
  placement = 'bottom',
}: {
  children: (props: { ref: React.RefObject<HTMLButtonElement | null>; open: boolean; bind: Record<string, unknown> }) => ReactNode;
  content: ReactNode;
  width?: number;
  placement?: 'bottom' | 'top';
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 90);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 140);
  };

  useEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const h = card.current?.offsetHeight ?? 220;
    let left = r.left + r.width / 2 - width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = placement === 'bottom' ? r.bottom + 8 : r.top - h - 8;
    if (placement === 'bottom' && top + h > window.innerHeight - 8) top = r.top - h - 8;
    if (placement === 'top' && top < 8) top = r.bottom + 8;
    setPos({ left, top });
  }, [open, width, placement]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const bind = { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
  const host = typeof document !== 'undefined' ? (document.querySelector('.hs-app') ?? document.body) : null;
  return (
    <>
      {children({ ref, open, bind })}
      {open &&
        host &&
        createPortal(
          <div
            ref={card}
            role="tooltip"
            className="hs-menu hs-enter fixed z-50 p-0"
            style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width }}
            onMouseEnter={show}
            onMouseLeave={hide}
          >
            {content}
          </div>,
          host,
        )}
    </>
  );
}

/* ------------------------------ Contexto: cálculo ------------------------------ */

export interface ContextInfo {
  provider: ProviderId | null;
  model: string | null;
  used: number;
  window: number;
  pct: number;
  level: ContextLevel;
  parts: { label: string; tokens: number }[];
}

function build(provider: ProviderId, model: string, parts: { label: string; tokens: number }[], override?: number | null): ContextInfo {
  const window = CONTEXT_WINDOW[provider];
  let used = parts.reduce((a, p) => a + p.tokens, 0);
  if (override != null) {
    const target = Math.round((override / 100) * window);
    const scale = target / Math.max(1, used);
    parts = parts.map((p) => ({ ...p, tokens: Math.round(p.tokens * scale) }));
    used = target;
  }
  const pct = Math.min(100, (used / window) * 100);
  return { provider, model, used, window, pct, level: contextLevel(pct), parts };
}

export function sessionContext(session: Session): ContextInfo {
  const usage = session.events.filter((e) => e.kind === 'usage') as Extract<SessionEvent, { kind: 'usage' }>[];
  const turns = usage.reduce((a, u) => a + u.input + u.output, 0);
  const instructions = Math.round(session.contextBase * 0.22);
  const files = Math.round(session.contextBase * 0.48);
  const history = session.contextBase - instructions - files + turns;
  return build(session.provider, session.model, [
    { label: 'Instruções e ferramentas', tokens: instructions },
    { label: 'Arquivos anexados', tokens: files },
    { label: 'Histórico e resultados', tokens: history },
  ]);
}

/** Contexto da conversa do Dispatcher com o alvo atual (Direto) ou o coordenador (Orquestrador). */
export function useDispatcherContext(): ContextInfo | null {
  const mode = useStore((s) => s.mode);
  const provider = useStore((s) => (s.mode === 'orchestrator' ? s.coordinator.provider : s.provider));
  const model = useStore((s) => (s.mode === 'orchestrator' ? s.coordinator.model : s.model));
  const messages = useStore((s) => s.messages[s.activeProjectId ?? 'none'] ?? EMPTY_MESSAGES);
  const draft = useStore((s) => s.drafts[s.activeProjectId ?? 'none'] ?? '');
  const override = useStore((s) => s.ctxPreview);
  if (mode === 'zero') return null;
  const userTurns = messages.filter((m) => m.kind === 'user').length;
  const results = messages.filter((m) => m.kind === 'plan' || m.kind === 'direct').length;
  return build(
    provider,
    model,
    [
      { label: 'Instruções do projeto e ferramentas', tokens: 14_200 },
      { label: 'Arquivos anexados', tokens: 9_600 + userTurns * 2_400 },
      { label: 'Histórico da conversa', tokens: userTurns * 6_800 + results * 9_000 + Math.round(draft.length / 4) },
    ],
    override,
  );
}

/* ------------------------------ Anel de contexto ------------------------------ */

const LEVELS: ContextLevel[] = ['confortável', 'atenção', 'próximo do limite', 'crítico'];
const LEVEL_RANGE: Record<ContextLevel, string> = {
  confortável: '< 60%',
  atenção: '60–79%',
  'próximo do limite': '80–89%',
  crítico: '≥ 90%',
};
const LEVEL_ADVICE: Record<ContextLevel, string> = {
  confortável: 'Espaço de sobra para os próximos turnos.',
  atenção: 'Turnos longos ou arquivos grandes podem pressionar o limite.',
  'próximo do limite': 'Resuma a conversa ou continue numa sessão nova antes de um turno grande.',
  crítico: 'O próximo turno pode ser truncado. Abra uma sessão nova com handoff (v0.2).',
};

export function Ring({ pct, size = 18, stroke = 2.5, color, track = 'var(--line-strong)', children, dashed }: { pct: number | null; size?: number; stroke?: number; color: string; track?: string; children?: ReactNode; dashed?: boolean }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const val = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} strokeDasharray={dashed ? '2 2.4' : undefined} />
      {pct != null && (
        <circle
          className="hs-ctx-arc"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(val / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 400ms cubic-bezier(0.16,1,0.3,1), stroke 200ms' }}
        />
      )}
      {children}
    </svg>
  );
}

function ContextCard({ info, scope, preview }: { info: ContextInfo; scope: string; preview?: boolean }) {
  const color = contextColor(info.level);
  const setPreview = useStore((s) => s.setCtxPreview);
  const current = useStore((s) => s.ctxPreview);
  const free = Math.max(0, info.window - info.used);
  return (
    <div className="p-3">
      <div className="flex items-center gap-2">
        <span className="hs-h hs-sm">Contexto · {scope}</span>
        <span className="flex-1" />
        <span className="hs-badge" style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}>{info.level}</span>
      </div>
      <div className="mt-1 hs-xs text-muted">
        {info.provider ? `${PROVIDERS[info.provider].label} / ${modelLabel(info.model ?? '')}` : ''} · janela de {fmtTokens(info.window)} tokens
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="hs-kpi-sm">{Math.round(info.pct)}%</span>
        <span className="hs-xs text-muted tabular">{fmtTokens(info.used)} usados · {fmtTokens(free)} livres</span>
      </div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full" style={{ gap: 2, background: 'var(--hover)' }}>
        {info.parts.map((p, i) => (
          <span
            key={p.label}
            style={{ width: `${(p.tokens / info.window) * 100}%`, background: color, opacity: 1 - i * 0.25 }}
            title={`${p.label}: ${fmtTokens(p.tokens)}`}
          />
        ))}
      </div>
      <ul className="mt-2 space-y-0.5 hs-xs">
        {info.parts.map((p, i) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className="size-2 rounded-sm" style={{ background: color, opacity: 1 - i * 0.25 }} />
            <span className="flex-1 text-muted">{p.label}</span>
            <span className="tabular">{fmtTokens(p.tokens)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 hs-xs" style={{ color: info.level === 'confortável' ? 'var(--muted)' : color }}>{LEVEL_ADVICE[info.level]}</p>
      <div className="mt-2 grid grid-cols-4 gap-1">
        {LEVELS.map((l) => (
          <div key={l} className="rounded-[var(--r-s)] px-1.5 py-1 text-center" style={{ border: `1px solid ${l === info.level ? contextColor(l) : 'var(--line)'}` }}>
            <div className="mx-auto mb-0.5 size-1.5 rounded-full" style={{ background: contextColor(l) }} />
            <div className="hs-xs" style={{ fontSize: 10, lineHeight: 1.2 }}>{l}</div>
            <div className="text-subtle tabular" style={{ fontSize: 10 }}>{LEVEL_RANGE[l]}</div>
          </div>
        ))}
      </div>
      {preview && (
        <div className="mt-3 border-t border-line pt-2">
          <div className="mb-1 flex items-center gap-2 hs-xs text-muted">Prévia dos limiares <SimTag /></div>
          <div className="hs-seg">
            {([null, 35, 68, 86, 95] as (number | null)[]).map((v) => (
              <button key={String(v)} type="button" aria-pressed={current === v} onClick={() => setPreview(v)}>{v == null ? 'Real' : `${v}%`}</button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-2 hs-xs text-subtle">Fonte no produto: usage.turn do harness + janela em capabilities. Estimativa local, 0 tokens.</div>
    </div>
  );
}

export function ContextRing({ info, scope, size = 18, showLabel = true, preview, placement = 'top' }: { info: ContextInfo | null; scope: string; size?: number; showLabel?: boolean; preview?: boolean; placement?: 'top' | 'bottom' }) {
  if (!info) {
    return (
      <span className="hs-ctx" title="Zero-Cota não usa contexto de modelo">
        <Ring pct={null} size={size} color="var(--subtle)" dashed />
        {showLabel && <span>sem contexto de modelo</span>}
      </span>
    );
  }
  const color = contextColor(info.level);
  return (
    <HoverCard width={300} placement={placement} content={<ContextCard info={info} scope={scope} preview={preview} />}>
      {({ ref, bind }) => (
        <button
          ref={ref}
          type="button"
          className={`hs-ctx ${info.level === 'crítico' ? 'hs-ctx-critical' : ''}`}
          aria-label={`Contexto ${scope}: ${Math.round(info.pct)}%, ${info.level}`}
          {...bind}
        >
          <Ring pct={info.pct} size={size} color={color} />
          {showLabel && (
            <span className="tabular" style={{ color: info.level === 'confortável' ? 'var(--muted)' : color }}>
              {Math.round(info.pct)}%
            </span>
          )}
        </button>
      )}
    </HoverCard>
  );
}

/* ------------------------------ Círculos de cota por harness ------------------------------ */

function Orb({ provider, size = 16 }: { provider: ProviderId; size?: number }) {
  const q = QUOTAS.find((x) => x.provider === provider);
  const remaining = q?.state === 'observed' ? q.windows[0].remaining : null;
  const core = size * 0.3;
  return (
    <Ring pct={remaining} size={size} stroke={2} color={quotaTone(remaining)} dashed={remaining == null}>
      <circle
        className="hs-orb-core"
        cx={size / 2}
        cy={size / 2}
        r={core}
        fill={remaining == null ? 'none' : PROVIDERS[provider].colorVar}
        stroke={PROVIDERS[provider].colorVar}
        strokeWidth={remaining == null ? 1.4 : 0}
      />
    </Ring>
  );
}

function QuotaCard({ provider, note }: { provider: ProviderId; note?: ReactNode }) {
  const q = QUOTAS.find((x) => x.provider === provider);
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const mode = useStore((s) => s.mode);
  const targetProvider = useStore((s) => (s.mode === 'orchestrator' ? s.coordinator.provider : s.provider));
  const targetModel = useStore((s) => (s.mode === 'orchestrator' ? s.coordinator.model : s.model));
  const target = { provider: targetProvider, model: targetModel };
  const dctx = useDispatcherContext();
  if (!q) return null;
  const pace = QUOTA_PACE[provider];
  const active = Object.values(sessions).filter((x) => x.projectId === pid && x.provider === provider && !['concluída', 'interrompida', 'falhou'].includes(x.state));
  const observed = q.state === 'observed';
  const tone = observed ? quotaTone(q.windows[0].remaining) : 'var(--danger)';
  return (
    <div className="p-3">
      {note && <div className="mb-2 rounded-[var(--r-s)] bg-hover px-2 py-1 hs-xs text-muted">{note}</div>}
      <div className="flex items-center gap-2">
        <HarnessMark provider={provider} size={18} />
        <span className="hs-h">{PROVIDERS[provider].label}</span>
        <span className="hs-xs text-subtle">{PROVIDERS[provider].plan}</span>
        <span className="flex-1" />
        <span className="hs-badge" style={{ color: observed ? 'var(--ok)' : 'var(--danger)', background: observed ? 'var(--ok-soft)' : 'var(--danger-soft)' }}>
          {observed ? 'Observado' : 'Sem leitura'}
        </span>
      </div>
      {observed ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {q.windows.map((w, i) => (
            <div key={w.label}>
              <div className="hs-xs text-muted">{w.label}</div>
              <div className="flex items-baseline gap-1">
                <span className={i === 0 ? 'hs-kpi-sm' : 'hs-h'}>{w.remaining}%</span>
                <span className="hs-xs text-muted">restante</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-hover">
                <div className="h-full rounded-full" style={{ width: `${w.remaining}%`, background: i === 0 ? tone : 'var(--muted)' }} />
              </div>
              <div className="mt-0.5 hs-xs text-subtle">renova {w.resetsAt}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2 hs-xs" style={{ color: 'var(--danger)' }}>
          {q.reason}
          {q.lastValid && <div className="mt-1 text-muted">Última leitura válida: {q.lastValid.remaining}% às {q.lastValid.at}. Nunca exibimos falta de leitura como 0%.</div>}
        </div>
      )}
      {observed && pace.perHour != null && (
        <div className="mt-2 hs-xs" style={{ color: pace.exhaustAt ? 'var(--warn)' : 'var(--muted)' }}>
          Ritmo: −{pace.perHour}%/h · {pace.exhaustAt ? `no ritmo atual esgota às ${pace.exhaustAt}, antes da renovação` : 'dura até a renovação'}
        </div>
      )}
      <div className="mt-2 border-t border-line pt-2 hs-xs">
        <div className="mb-1 text-muted">Contexto</div>
        {mode !== 'zero' && target.provider === provider && dctx ? (
          <div className="flex items-center gap-2">
            <Ring pct={dctx.pct} size={14} stroke={2} color={contextColor(dctx.level)} />
            <span>Dispatcher · {modelLabel(target.model)}</span>
            <span className="ml-auto tabular" style={{ color: contextColor(dctx.level) }}>{Math.round(dctx.pct)}%</span>
          </div>
        ) : null}
        {active.slice(0, 3).map((x) => {
          const c = sessionContext(x);
          return (
            <div key={x.id} className="mt-0.5 flex items-center gap-2">
              <Ring pct={c.pct} size={14} stroke={2} color={contextColor(c.level)} />
              <span className="min-w-0 truncate">{x.title}</span>
              <span className="ml-auto tabular" style={{ color: contextColor(c.level) }}>{Math.round(c.pct)}%</span>
            </div>
          );
        })}
        {active.length === 0 && !(mode !== 'zero' && target.provider === provider) && <div className="text-subtle">Nenhuma sessão ativa neste harness.</div>}
      </div>
      <div className="mt-2 flex items-center gap-2 hs-xs text-subtle">
        <span className="min-w-0 flex-1 truncate">Lido às {q.readAt} · {q.ageLabel} · {q.source}</span>
        <SimTag />
      </div>
    </div>
  );
}

/** Sessões visíveis no Agent Dock, por harness. Um harness "encaixado" mostra a cota no painel. */
export function useDockedPanes(): Record<ProviderId, string[]> {
  const dockVisible = useStore((s) => s.layout.dockVisible);
  const panes = useStore((s) => s.layout.dockPanes);
  const maximized = useStore((s) => s.layout.maximizedPane);
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const out: Record<ProviderId, string[]> = { codex: [], claude: [], antigravity: [] };
  if (!dockVisible) return out;
  for (const id of maximized ? [maximized] : panes) {
    const x = sessions[id];
    if (x && x.projectId === pid) out[x.provider].push(id);
  }
  return out;
}

function quotaLabel(p: ProviderId, remaining: number | null) {
  return `${PROVIDERS[p].label}: ${remaining == null ? 'sem leitura de cota' : `${remaining}% disponível na janela de 5 h`}`;
}

/** Os 3 círculos ao lado da marca, na barra superior. Harness com painel visível no Dock vira "fantasma". */
export function QuotaOrbs() {
  const display = useStore((s) => s.quotaDisplay);
  const setDisplay = useStore((s) => s.setQuotaDisplay);
  const openTab = useStore((s) => s.openTab);
  const docked = useDockedPanes();
  const sessions = useStore((s) => s.sessions);
  const expanded = display === 'expanded';
  return (
    <div className="hs-orbs" role="group" aria-label="Cotas dos harnesses">
      {PROVIDER_ORDER.map((p) => {
        const q = QUOTAS.find((x) => x.provider === p);
        const remaining = q?.state === 'observed' ? q.windows[0].remaining : null;
        const inDock = docked[p];
        const ghost = inDock.length > 0;
        const note = ghost ? (
          <>Exibida no Agent Dock, no painel {inDock.length === 1 ? `"${sessions[inDock[0]]?.title}"` : `de ${inDock.length} sessões`}. Volta para cá quando o painel for fechado ou ocultado.</>
        ) : undefined;
        return (
          <HoverCard key={p} width={310} placement="bottom" content={<QuotaCard provider={p} note={note} />}>
            {({ ref, bind }) => (
              <button
                ref={ref}
                type="button"
                className={`hs-orb ${expanded ? 'hs-orb-expanded' : ''} ${ghost ? 'hs-orb-ghost' : ''} ${!ghost && remaining != null && remaining < 20 ? 'hs-orb-low' : ''}`}
                aria-label={ghost ? `${PROVIDERS[p].label}: cota exibida no Agent Dock` : quotaLabel(p, remaining)}
                onClick={() => openTab({ id: 'radar', kind: 'radar', title: 'Insights' })}
                {...bind}
              >
                {ghost ? <GhostOrb provider={p} /> : <Orb provider={p} size={14} />}
                {expanded && (
                  <span style={{ color: ghost ? 'var(--subtle)' : remaining == null ? 'var(--danger)' : undefined }}>
                    {ghost ? 'dock' : remaining == null ? '—' : `${remaining}%`}
                  </span>
                )}
              </button>
            )}
          </HoverCard>
        );
      })}
      <button
        type="button"
        className="hs-orbs-toggle hs-icon-btn"
        onClick={() => setDisplay(expanded ? 'compact' : 'expanded')}
        aria-label={expanded ? 'Mostrar só os círculos' : 'Mostrar círculos com percentual'}
        title={expanded ? 'Compacto: só círculos' : 'Expandido: círculo + percentual'}
      >
        {expanded ? <ChevronsRightLeft size={11} /> : <ChevronsLeftRight size={11} />}
      </button>
    </div>
  );
}

function GhostOrb({ provider, size = 14 }: { provider: ProviderId; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={size / 2 - 1} fill="none" stroke={PROVIDERS[provider].colorVar} strokeWidth={1.2} opacity={0.55} />
      <circle cx={size / 2} cy={size / 2} r={1.6} fill={PROVIDERS[provider].colorVar} opacity={0.55} />
    </svg>
  );
}

/** Cota do harness no cabeçalho do painel da sessão. A cota é do harness (compartilhada), não da sessão. */
export function PaneQuotaOrb({ provider }: { provider: ProviderId }) {
  const display = useStore((s) => s.quotaDisplay);
  const openTab = useStore((s) => s.openTab);
  const docked = useDockedPanes();
  const q = QUOTAS.find((x) => x.provider === provider);
  const remaining = q?.state === 'observed' ? q.windows[0].remaining : null;
  const shared = docked[provider].length;
  const note = shared > 1 ? <>Cota compartilhada pelas {shared} sessões de {PROVIDERS[provider].label} no Dock. Cada sessão tem o próprio contexto.</> : <>Cota do harness {PROVIDERS[provider].label}, compartilhada por todas as sessões dele.</>;
  return (
    <HoverCard width={310} placement="bottom" content={<QuotaCard provider={provider} note={note} />}>
      {({ ref, bind }) => (
        <button
          ref={ref}
          type="button"
          className={`hs-orb ${display === 'expanded' ? 'hs-orb-expanded' : ''} ${remaining != null && remaining < 20 ? 'hs-orb-low' : ''}`}
          aria-label={`Cota do harness. ${quotaLabel(provider, remaining)}`}
          onClick={() => openTab({ id: 'radar', kind: 'radar', title: 'Insights' })}
          {...bind}
        >
          <Orb provider={provider} size={16} />
          {display === 'expanded' && <span style={{ color: remaining == null ? 'var(--danger)' : undefined }}>{remaining == null ? '—' : `${remaining}%`}</span>}
        </button>
      )}
    </HoverCard>
  );
}

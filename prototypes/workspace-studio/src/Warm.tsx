/**
 * Warm Chats — temperatura de cache das sessões (Relatório Mestre v2 §5.2, v3 §4.4, Plano v2 T3.6).
 * Regras que a interface torna visíveis:
 *  - "Retomável" (a sessão existe e o harness aceita retomar) é diferente de "cache disponível".
 *  - Claude informa o cache (statusLine); Codex e Antigravity usam ESTIMATIVA HEURÍSTICA rotulada.
 *  - A afinidade de cache é só o 5º critério (desempate), desligado até a calibração empírica.
 *  - Revisão independente sempre abre sessão nova.
 *  - Nada de keep-alive ou pré-aquecimento: o app nunca envia mensagem para manter cache quente.
 * Todos os números são SIMULADOS.
 */
import { CircleDashed, Flame, Hourglass, Plus, RotateCcw, Snowflake } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { contextColor, contextLevel, fmtTokens, modelLabel, PROVIDERS, type ProviderId, type SessionRole } from './data';
import { HoverCard, Ring } from './Indicators';
import { type Session, useStore } from './store';
import { HarnessMark, Popover, SimTag } from './ui';

export type Heat = 'quente' | 'resfriando' | 'fria' | 'desconhecido';
export type HeatSource = 'provedor' | 'heurística' | 'sem dado';

export interface Warmth {
  key: string;
  title: string;
  task: string;
  provider: ProviderId;
  model: string;
  role: SessionRole;
  lastActivity: string;
  ctxPct: number;
  heat: Heat;
  source: HeatSource;
  /** Segundos até o TTL do cache vencer (≈ quando heurístico). */
  ttlSec: number | null;
  hitRatio: number | null;
  cacheRead: number;
  cacheWrite: number;
  resumable: boolean;
  /** Motivo pelo qual não deve ser reaproveitada para outra tarefa. */
  unsuitable?: string;
  live: boolean;
  sessionId?: string;
}

export const HEAT_META: Record<Heat, { label: string; icon: typeof Flame; color: string; hint: string }> = {
  quente: { label: 'Quente', icon: Flame, color: 'var(--warn)', hint: 'Cache provavelmente ativo: retomar tende a ler do cache.' },
  resfriando: { label: 'Resfriando', icon: Hourglass, color: 'var(--accent-2)', hint: 'Perto de vencer o TTL. O app NÃO envia mensagens para mantê-lo vivo.' },
  fria: { label: 'Fria', icon: Snowflake, color: 'var(--info)', hint: 'Cache vencido. Retomar reaproveita o histórico, mas reprocessa o contexto.' },
  desconhecido: { label: 'Sem dado', icon: CircleDashed, color: 'var(--subtle)', hint: 'Sem telemetria de cache para esta sessão.' },
};

const SOURCE_LABEL: Record<HeatSource, string> = {
  provedor: 'informado pelo provedor',
  heurística: 'estimativa heurística',
  'sem dado': 'sem telemetria',
};

/** Sessões anteriores do projeto (fora do Dock). SIMULADO. */
const HISTORY: Warmth[] = [
  { key: 'h1', title: 'Revisar ADR-0018 (sessões)', task: 'R.7 Agent Dock', provider: 'claude', model: 'claude-sonnet-5-5', role: 'análise', lastActivity: 'há 2 min', ctxPct: 34, heat: 'quente', source: 'provedor', ttlSec: 214, hitRatio: 0.91, cacheRead: 412_000, cacheWrite: 38_000, resumable: true, live: false },
  { key: 'h2', title: 'Mapear leitores de cota', task: 'R.5 Raiz do QuotaScheduler', provider: 'codex', model: 'gpt-6.1-terra', role: 'análise', lastActivity: 'há 4 min', ctxPct: 22, heat: 'resfriando', source: 'heurística', ttlSec: 70, hitRatio: 0.86, cacheRead: 268_000, cacheWrite: 24_000, resumable: true, live: false },
  { key: 'h3', title: 'Revisão independente de fs_write_file', task: 'R.4 Edição manual', provider: 'claude', model: 'claude-opus-5-5', role: 'revisão', lastActivity: 'há 6 min', ctxPct: 48, heat: 'quente', source: 'provedor', ttlSec: 96, hitRatio: 0.88, cacheRead: 190_000, cacheWrite: 21_000, resumable: true, unsuitable: 'Revisão independente: toda nova revisão abre sessão nova, mesmo com cache quente.', live: false },
  { key: 'h4', title: 'Implementar migração routing v2', task: 'R.8 Routing Studio', provider: 'codex', model: 'gpt-6.2-sol', role: 'implementação', lastActivity: 'há 38 min', ctxPct: 76, heat: 'fria', source: 'heurística', ttlSec: 0, hitRatio: 0.79, cacheRead: 530_000, cacheWrite: 61_000, resumable: true, unsuitable: 'Contexto em 76%: acima do limiar de troca (70%). Prefira sessão nova com pacote de passagem.', live: false },
  { key: 'h5', title: 'Pesquisar plugin dialog do Tauri', task: 'R.2 Ciclo de projetos', provider: 'antigravity', model: 'gemini-4-neon', role: 'análise', lastActivity: 'há 2 h', ctxPct: 12, heat: 'desconhecido', source: 'sem dado', ttlSec: null, hitRatio: null, cacheRead: 0, cacheWrite: 0, resumable: true, live: false },
];

export function liveWarmth(x: Session): Warmth {
  const reported = x.provider === 'claude';
  const running = !['concluída', 'interrompida', 'falhou'].includes(x.state);
  const pct = Math.min(99, (x.contextBase / ({ codex: 272_000, claude: 200_000, antigravity: 1_000_000 } as const)[x.provider]) * 100);
  const review = x.role === 'revisão';
  return {
    key: x.id,
    sessionId: x.id,
    title: x.title,
    task: x.parentId ? 'Plano do coordenador' : 'Despacho direto',
    provider: x.provider,
    model: x.model,
    role: x.role,
    lastActivity: running ? 'agora' : 'há 1 min',
    ctxPct: Math.round(pct),
    heat: x.provider === 'antigravity' ? 'desconhecido' : 'quente',
    source: x.provider === 'antigravity' ? 'sem dado' : reported ? 'provedor' : 'heurística',
    ttlSec: x.provider === 'antigravity' ? null : reported ? 290 : 240,
    hitRatio: x.provider === 'antigravity' ? null : reported ? 0.9 : 0.84,
    cacheRead: Math.round(x.contextBase * 0.8),
    cacheWrite: Math.round(x.contextBase * 0.12),
    resumable: true,
    unsuitable: review ? 'Revisão independente: toda nova revisão abre sessão nova.' : pct >= 70 ? `Contexto em ${Math.round(pct)}%: acima do limiar de troca (70%).` : undefined,
    live: true,
  };
}

export function useWarmList(): Warmth[] {
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  if (!pid) return [];
  const live = Object.values(sessions).filter((x) => x.projectId === pid).map(liveWarmth);
  return [...live, ...HISTORY];
}

export function warmCount(pid: string | null): number {
  return pid ? HISTORY.filter((h) => h.heat === 'quente').length : 0;
}

const fmtTtl = (sec: number | null, src: HeatSource) => {
  if (sec == null) return '—';
  if (sec <= 0) return 'vencido';
  const t = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return src === 'heurística' ? `≈ ${t}` : t;
};

export function WarmCard({ w }: { w: Warmth }) {
  const M = HEAT_META[w.heat];
  const cacheAvail = w.heat === 'quente' ? (w.source === 'provedor' ? 'sim' : 'provável') : w.heat === 'resfriando' ? 'por pouco tempo' : 'não';
  return (
    <div className="p-3 hs-xs">
      <div className="flex items-center gap-2">
        <HarnessMark provider={w.provider} size={16} />
        <span className="min-w-0 flex-1 truncate hs-h hs-sm">{w.title}</span>
        <HeatChip w={w} plain />
      </div>
      <div className="mt-1 text-muted">{w.task} · {w.role} · {PROVIDERS[w.provider].label} / {modelLabel(w.model)}</div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
        <span className="text-muted">Última atividade</span><span>{w.lastActivity}</span>
        <span className="text-muted">Contexto</span>
        <span className="flex items-center gap-1.5"><Ring pct={w.ctxPct} size={12} stroke={2} color={contextColor(contextLevel(w.ctxPct))} />{w.ctxPct}%</span>
        <span className="text-muted">Retomável</span><span>{w.resumable ? 'sim (resumeRef)' : 'não'}</span>
        <span className="text-muted">Cache disponível</span><span style={{ color: M.color }}>{cacheAvail}</span>
        <span className="text-muted">TTL restante</span><span className="tabular">{fmtTtl(w.ttlSec, w.source)}</span>
        <span className="text-muted">Acertos de cache</span><span className="tabular">{w.hitRatio == null ? '—' : `${Math.round(w.hitRatio * 100)}%`}</span>
        <span className="text-muted">Cache lido / escrito</span><span className="tabular">{w.cacheRead ? `${fmtTokens(w.cacheRead)} / ${fmtTokens(w.cacheWrite)}` : '—'}</span>
      </div>
      <div className="mt-2 rounded-[var(--r-s)] bg-hover px-2 py-1 text-muted">
        Fonte: <span className="text-fg">{SOURCE_LABEL[w.source]}</span>
        {w.source === 'heurística' && ' (última atividade + taxa observada de leitura de cache; não é TTL do servidor)'}
        {w.source === 'provedor' && ' (statusLine do Claude Code)'}
      </div>
      {w.unsuitable && <div className="mt-2" style={{ color: 'var(--warn)' }}>Inadequada para reaproveitar: {w.unsuitable}</div>}
      <div className="mt-2 flex items-center gap-2 text-subtle">
        <span className="flex-1">{M.hint}</span>
        <SimTag />
      </div>
    </div>
  );
}

export function HeatChip({ w, plain, compact }: { w: Warmth; plain?: boolean; compact?: boolean }) {
  const M = HEAT_META[w.heat];
  const chip = (
    <>
      <M.icon size={11} aria-hidden="true" />
      {!compact && <span>{M.label}{w.source === 'heurística' && w.heat !== 'desconhecido' ? ' ≈' : ''}</span>}
    </>
  );
  if (plain) return <span className="hs-heat" data-heat={w.heat} style={{ color: M.color }}>{chip}</span>;
  return (
    <HoverCard width={320} placement="bottom" content={<WarmCard w={w} />}>
      {({ ref, bind }) => (
        <button ref={ref} type="button" className="hs-heat" data-heat={w.heat} style={{ color: M.color }} aria-label={`Cache: ${M.label}, ${SOURCE_LABEL[w.source]}`} {...bind}>
          {chip}
        </button>
      )}
    </HoverCard>
  );
}

/** Seletor do compositor: nova sessão (padrão) ou retomar uma existente do mesmo harness. */
export function ResumePicker({ provider, value, onChange }: { provider: ProviderId; value: string | null; onChange: (key: string | null) => void }) {
  const list = useWarmList().filter((w) => w.provider === provider);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const picked = list.find((w) => w.key === value);
  const order: Heat[] = ['quente', 'resfriando', 'fria', 'desconhecido'];
  const sorted = [...list].sort((a, b) => order.indexOf(a.heat) - order.indexOf(b.heat));
  const PickedIcon = picked ? HEAT_META[picked.heat].icon : Plus;
  return (
    <>
      <button ref={btn} type="button" className="hs-chip" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title="Nova sessão ou retomar uma existente">
        <PickedIcon size={13} style={{ color: picked ? HEAT_META[picked.heat].color : 'var(--muted)' }} />
        <span className="max-w-[160px] truncate">{picked ? `Retomar · ${picked.title}` : 'Nova sessão'}</span>
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={380} placement="top">
        <button type="button" className="hs-menu-item" data-active={value == null} onClick={() => { onChange(null); setOpen(false); }}>
          <Plus size={14} /><span className="flex-1">Nova sessão <span className="hs-xs text-subtle">· padrão</span></span>
        </button>
        <div className="my-1 border-t border-line" />
        <div className="px-2 py-1 hs-section-title">Sessões de {PROVIDERS[provider].label} neste projeto</div>
        {sorted.length === 0 && <div className="px-2 pb-2 hs-xs text-subtle">Nenhuma sessão anterior deste harness.</div>}
        {sorted.map((w) => {
          const disabled = !w.resumable || !!w.unsuitable;
          return (
            <button key={w.key} type="button" className="hs-menu-item items-start" disabled={disabled} data-active={value === w.key} onClick={() => { onChange(w.key); setOpen(false); }} title={w.unsuitable}>
              <RotateCcw size={13} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{w.title}</span>
                <span className="block truncate hs-xs text-subtle">{w.task} · {modelLabel(w.model)} · {w.lastActivity} · contexto {w.ctxPct}%</span>
                {w.unsuitable && <span className="block hs-xs" style={{ color: 'var(--warn)' }}>{w.unsuitable}</span>}
              </span>
              <HeatChip w={w} plain />
            </button>
          );
        })}
        <div className="border-t border-line px-2 pt-1.5 pb-1 hs-xs text-subtle">
          Retomar não garante cache quente. A afinidade de cache é só o último critério de desempate do roteamento e fica desligada até a calibração. Revisões sempre abrem sessão nova.
        </div>
      </Popover>
    </>
  );
}

const GROUPS: { heat: Heat; title: string }[] = [
  { heat: 'quente', title: 'Quentes' },
  { heat: 'resfriando', title: 'Resfriando' },
  { heat: 'fria', title: 'Frias' },
  { heat: 'desconhecido', title: 'Sem telemetria de cache' },
];

export function WarmSessionsList({ onPick }: { onPick: (w: Warmth) => void }) {
  const list = useWarmList();
  if (list.length === 0) return null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {GROUPS.map((g) => {
        const items = list.filter((w) => w.heat === g.heat);
        if (items.length === 0) return null;
        const M = HEAT_META[g.heat];
        return (
          <div key={g.heat} className="pb-1">
            <div className="flex items-center gap-1.5 px-3 pt-2 pb-1 hs-section-title" style={{ color: M.color }}>
              <M.icon size={12} />{g.title}<span className="text-subtle">· {items.length}</span>
            </div>
            {items.map((w) => (
              <div key={w.key} className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-hover">
                <HarnessMark provider={w.provider} size={16} />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onPick(w)}>
                  <span className="block truncate hs-sm">{w.title}{w.live && <span className="ml-1.5 hs-xs text-accent">ativa</span>}</span>
                  <span className="block truncate hs-xs text-subtle">{w.task} · {modelLabel(w.model)} · {w.lastActivity}</span>
                  {w.unsuitable && <span className="block truncate hs-xs" style={{ color: 'var(--warn)' }} title={w.unsuitable}>Não reaproveitar: {w.unsuitable}</span>}
                </button>
                <Ring pct={w.ctxPct} size={14} stroke={2} color={contextColor(contextLevel(w.ctxPct))} />
                <HeatChip w={w} compact />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Cartão de Insights: cache e reaproveitamento. Separa o que é medido do que é estimado. */
export function CacheInsights({ Card }: { Card: (p: { title: string; icon?: ReactNode; source?: string; children: ReactNode; action?: ReactNode }) => ReactNode }) {
  const read = 6_420_000;
  const write = 712_000;
  const fresh = 3_180_000;
  const hit = read / (read + fresh);
  return Card({
    title: 'Cache e Warm Chats · 7 dias',
    icon: <Flame size={14} />,
    source: 'usage.turn (cacheRead, cacheWrite) · statusLine do Claude · heurística para Codex e Antigravity',
    children: (
      <div>
        <div className="grid grid-cols-3 gap-2">
          <div><div className="hs-kpi-sm">{Math.round(hit * 100)}%</div><div className="hs-xs text-muted">acertos de cache (tokens de entrada)</div></div>
          <div><div className="hs-kpi-sm">{fmtTokens(read)}</div><div className="hs-xs text-muted">lidos do cache · {fmtTokens(write)} escritos</div></div>
          <div><div className="hs-kpi-sm">14 <span className="hs-xs text-muted">de 41</span></div><div className="hs-xs text-muted">despachos retomaram sessão</div></div>
        </div>
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full" style={{ gap: 2 }} title="Entrada por origem">
          <span style={{ width: `${(read / (read + fresh + write)) * 100}%`, background: 'var(--ok)' }} />
          <span style={{ width: `${(write / (read + fresh + write)) * 100}%`, background: 'var(--accent-2)' }} />
          <span style={{ width: `${(fresh / (read + fresh + write)) * 100}%`, background: 'var(--line-strong)' }} />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 hs-xs text-muted">
          <span className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: 'var(--ok)' }} />lido do cache</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: 'var(--accent-2)' }} />escrito no cache</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: 'var(--line-strong)' }} />entrada sem cache</span>
        </div>
        <ul className="mt-3 space-y-1 hs-xs">
          <li className="flex justify-between"><span className="text-muted">Por harness</span><span>Claude 93% <span className="text-subtle">informado</span> · Codex ≈ 81% <span className="text-subtle">heurístico</span> · Antigravity —</span></li>
          <li className="flex justify-between"><span className="text-muted">Economia de cache</span><span>US$ 1,70 <span className="hs-badge ml-1" style={{ color: 'var(--warn)', background: 'var(--warn-soft)' }}>estimada</span></span></li>
          <li className="flex justify-between"><span className="text-muted">Desempate por cache</span><span className="text-subtle">desligado · experimento pareado 3 de 10 pares</span></li>
        </ul>
      </div>
    ),
  });
}

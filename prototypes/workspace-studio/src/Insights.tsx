/**
 * Iteração 2 — Dashboard de insights operacionais (substitui o "Radar de cotas").
 * Hierarquia: 1) decisão agora (economia, gasto, Zero-Cota, verificação) → 2) cotas e risco →
 * 3) para onde foi o gasto → 4) roteamento compensa? → 5) operação e contexto → 6) saúde do app.
 * Todos os números são SIMULADOS; as fontes reais estão nomeadas em cada cartão.
 */
import { ArrowDownRight, ArrowUpRight, Bot, CheckCircle2, CircleAlert, Gauge, Lock, RefreshCw, Route, Sparkles, TerminalSquare, Zap } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  APP_HEALTH,
  contextColor,
  DAILY_SPEND,
  fmtTokens,
  fmtUsd,
  INSIGHTS,
  LAST_TASK,
  MODEL_USAGE,
  modelLabel,
  type Period,
  PROVIDER_ORDER,
  PROVIDERS,
  type ProviderId,
  QUOTA_PACE,
  QUOTAS,
  quotaTone,
  ROUTED_VS_MANUAL,
  SAVINGS_SOURCES,
  TASK_FLOW,
} from './data';
import { ContextRing, Ring, sessionContext } from './Indicators';
import { useStore } from './store';
import { CacheInsights } from './Warm';
import { HarnessMark, SimTag } from './ui';

/** Cor de série nos gráficos. O rosa do Claude entra mais suave para não dominar as barras empilhadas. */
const seriesColor = (p: ProviderId) => (p === 'claude' ? 'color-mix(in srgb, var(--h-claude) 66%, var(--surface-2))' : PROVIDERS[p].colorVar);

/* ------------------------------ Tooltip compartilhado ------------------------------ */

function useTip() {
  const [tip, setTip] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  const show = (e: React.MouseEvent, body: ReactNode) => setTip({ x: e.clientX, y: e.clientY, body });
  const hide = () => setTip(null);
  const host = document.querySelector('.hs-app') ?? document.body;
  const node = tip
    ? createPortal(
        <div className="hs-tip" style={{ left: Math.min(tip.x + 12, window.innerWidth - 240), top: tip.y + 14 }}>{tip.body}</div>,
        host,
      )
    : null;
  return { show, hide, node };
}

/* ------------------------------ Primitivos ------------------------------ */

function Card({ title, icon, source, children, className = '', hero, action }: { title: string; icon?: ReactNode; source?: string; children: ReactNode; className?: string; hero?: boolean; action?: ReactNode }) {
  return (
    <section className={`hs-card flex flex-col ${hero ? 'hs-card-hero' : ''} ${className}`}>
      <header className="mb-2 flex items-center gap-2">
        {icon && <span className="text-muted">{icon}</span>}
        <h3 className="hs-eyebrow">{title}</h3>
        <span className="flex-1" />
        {action}
      </header>
      <div className="min-h-0 flex-1">{children}</div>
      {source && <footer className="mt-3 truncate hs-xs text-subtle" title={source}>Fonte: {source}</footer>}
    </section>
  );
}

function Delta({ value, goodWhen, suffix = '%' }: { value: number; goodWhen: 'up' | 'down'; suffix?: string }) {
  const good = goodWhen === 'up' ? value >= 0 : value <= 0;
  const Icon = value >= 0 ? ArrowUpRight : ArrowDownRight;
  const color = good ? 'var(--ok)' : 'var(--danger)';
  return (
    <span className="inline-flex items-center gap-0.5 hs-xs tabular" style={{ color }}>
      <Icon size={12} />
      {value > 0 ? '+' : ''}
      {value}
      {suffix}
    </span>
  );
}

function Sparkline({ values, color = 'var(--accent)', label, fmt }: { values: number[]; color?: string; label: string; fmt: (n: number) => string }) {
  const tip = useTip();
  const w = 120;
  const h = 34;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i: number) => (i / (values.length - 1)) * (w - 6) + 3;
  const y = (v: number) => h - 4 - ((v - min) / Math.max(1e-6, max - min)) * (h - 10);
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${d} L${x(values.length - 1)},${h} L${x(0)},${h} Z`;
  const gid = `g-${label.replace(/\W/g, '')}`;
  return (
    <>
      <svg width={w} height={h} role="img" aria-label={`${label}: ${values.map(fmt).join(', ')}`} onMouseLeave={tip.hide}>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} />
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={3} fill={color} stroke="var(--surface)" strokeWidth={2} />
        {values.map((v, i) => (
          <rect key={`${label}-${i}`} x={x(i) - w / values.length / 2} y={0} width={w / values.length} height={h} fill="transparent" onMouseMove={(e) => tip.show(e, <span>{label}: <b>{fmt(v)}</b></span>)} />
        ))}
      </svg>
      {tip.node}
    </>
  );
}

/* ------------------------------ Seções ------------------------------ */

function KpiRow({ period }: { period: Period }) {
  const k = INSIGHTS[period];
  const tiles: { title: string; icon: ReactNode; value: string; sub: ReactNode; spark: number[]; fmt: (n: number) => string; hero?: boolean; source: string; color?: string }[] = [
    {
      title: 'Economia por roteamento',
      icon: <Route size={14} />,
      value: fmtUsd(k.savings),
      sub: <><span className="text-fg tabular">{k.savingsPct}%</span> abaixo do envio manual ao modelo preferido</>,
      spark: k.spark.savings,
      fmt: fmtUsd,
      hero: true,
      source: 'ledger de runs × baseline manual por classe',
      color: 'var(--ok)',
    },
    {
      title: 'Custo equivalente de API',
      icon: <Gauge size={14} />,
      value: fmtUsd(k.spend),
      sub: <><Delta value={k.spendDelta} goodWhen="down" /> vs. período anterior · coberto pelas assinaturas</>,
      spark: k.spark.spend,
      fmt: fmtUsd,
      source: 'usage.turn × tabela de preços versionada',
    },
    {
      title: 'Respostas Zero-Cota',
      icon: <Zap size={14} />,
      value: `${k.zeroAnswers}`,
      sub: <><span className="text-fg tabular">{fmtTokens(k.zeroTokensAvoided)}</span> tokens evitados</>,
      spark: k.spark.zero,
      fmt: (n) => `${n} respostas`,
      source: 'chat.ask (Camada 0)',
      color: 'var(--info)',
    },
    {
      title: 'Tarefas verificadas',
      icon: <CheckCircle2 size={14} />,
      value: `${k.verifiedRate}%`,
      sub: <><Delta value={k.verifiedDelta} goodWhen="up" suffix=" p.p." /> · concluídas com evidência do verify</>,
      spark: k.spark.verified,
      fmt: (n) => `${n}%`,
      source: 'verification_runs + Spec',
    },
  ];
  return (
    <div className="grid gap-3 @3xl:grid-cols-2 @6xl:grid-cols-4">
      {tiles.map((t) => (
        <Card key={t.title} title={t.title} icon={t.icon} hero={t.hero} source={t.source}>
          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <div className="hs-kpi" style={t.hero ? { color: 'var(--ok)' } : undefined}>{t.value}</div>
              <div className="mt-1 hs-xs text-muted">{t.sub}</div>
            </div>
            <Sparkline values={t.spark} label={t.title} fmt={t.fmt} color={t.color} />
          </div>
        </Card>
      ))}
    </div>
  );
}

function QuotaNow() {
  return (
    <div className="grid gap-3 @4xl:grid-cols-3">
      {PROVIDER_ORDER.map((p) => {
        const q = QUOTAS.find((x) => x.provider === p);
        if (!q) return null;
        const observed = q.state === 'observed';
        const five = q.windows[0].remaining;
        const week = q.windows[1]?.remaining ?? null;
        const pace = QUOTA_PACE[p];
        const risk = observed && pace.exhaustAt;
        return (
          <Card
            key={p}
            title={PROVIDERS[p].label}
            icon={<HarnessMark provider={p} size={16} />}
            source={`${q.source} · lido às ${q.readAt}`}
            action={
              <span className="hs-badge" style={{ color: observed ? (risk ? 'var(--warn)' : 'var(--ok)') : 'var(--danger)', background: observed ? (risk ? 'var(--warn-soft)' : 'var(--ok-soft)') : 'var(--danger-soft)' }}>
                {observed ? (risk ? 'Risco de esgotar' : 'Folga') : 'Sem leitura'}
              </span>
            }
          >
            <div className="flex items-center gap-4">
              <div className="relative grid place-items-center">
                <Ring pct={observed ? five : null} size={84} stroke={7} color={quotaTone(observed ? five : null)} track="var(--hover)" dashed={!observed} />
                <div className="absolute text-center">
                  <div className="hs-kpi-sm">{observed ? `${five}%` : '—'}</div>
                  <div className="text-subtle" style={{ fontSize: 10 }}>5 h</div>
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2 hs-xs">
                {observed ? (
                  <>
                    <div>
                      <div className="flex justify-between text-muted"><span>Semana</span><span className="tabular text-fg">{week}%</span></div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-hover"><div className="h-full rounded-full" style={{ width: `${week}%`, background: 'var(--muted)' }} /></div>
                    </div>
                    <div className="text-muted">Renova às <span className="text-fg">{q.windows[0].resetsAt}</span></div>
                    <div style={{ color: risk ? 'var(--warn)' : 'var(--muted)' }}>
                      {pace.perHour != null ? `Ritmo −${pace.perHour}%/h · ${risk ? `esgota às ${pace.exhaustAt}` : 'dura até renovar'}` : 'Ritmo indisponível'}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ color: 'var(--danger)' }}>{q.reason}</div>
                    {q.lastValid && <div className="text-muted">Última válida: <span className="text-fg">{q.lastValid.remaining}%</span> às {q.lastValid.at}</div>}
                  </>
                )}
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function SpendChart() {
  const tip = useTip();
  const H = 150;
  const max = Math.max(...DAILY_SPEND.map((d) => d.codex + d.claude + d.antigravity));
  const top = Math.ceil(max / 2) * 2;
  const ticks = [0, top / 2, top];
  const total = DAILY_SPEND.reduce((a, d) => a + d.codex + d.claude + d.antigravity, 0);
  const byP = PROVIDER_ORDER.map((p) => ({ p, v: DAILY_SPEND.reduce((a, d) => a + d[p], 0) }));
  return (
    <Card title="Gasto por período · últimos 7 dias" icon={<Gauge size={14} />} source="usage.turn agregado por dia e harness (custo equivalente de API)">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 hs-xs">
        <span className="text-muted">Total <span className="hs-h text-fg tabular">{fmtUsd(total)}</span></span>
        {byP.map(({ p, v }) => (
          <span key={p} className="flex items-center gap-1.5 text-muted">
            <span className="size-2 rounded-full" style={{ background: seriesColor(p) }} />
            {PROVIDERS[p].label} <span className="text-fg tabular">{fmtUsd(v)}</span>
          </span>
        ))}
      </div>
      <div className="flex gap-2" onMouseLeave={tip.hide}>
        <div className="flex flex-col justify-between pb-5 text-right hs-xs text-subtle tabular" style={{ height: H + 20 }}>
          {[...ticks].reverse().map((t) => <span key={t}>{t}</span>)}
        </div>
        <div className="relative flex-1">
          <div className="absolute inset-x-0 top-0" style={{ height: H }}>
            {ticks.map((t) => (
              <div key={t} className="absolute inset-x-0 border-t border-dashed" style={{ bottom: `${(t / top) * 100}%`, borderColor: 'var(--line)' }} />
            ))}
          </div>
          <div className="relative flex items-end justify-between gap-2" style={{ height: H }}>
            {DAILY_SPEND.map((d) => {
              const sum = d.codex + d.claude + d.antigravity;
              return (
                <div
                  key={d.day}
                  className="flex h-full flex-1 flex-col-reverse items-stretch"
                  style={{ gap: 2, maxWidth: 46 }}
                  onMouseMove={(e) =>
                    tip.show(
                      e,
                      <div>
                        <div className="hs-h">{d.day} · {fmtUsd(sum)}</div>
                        {PROVIDER_ORDER.map((p) => <div key={p} className="flex justify-between gap-4 text-muted"><span>{PROVIDERS[p].label}</span><span className="tabular text-fg">{fmtUsd(d[p])}</span></div>)}
                      </div>,
                    )
                  }
                >
                  {PROVIDER_ORDER.map((p, i) => (
                    <div
                      key={p}
                      style={{
                        height: `${(d[p] / top) * 100}%`,
                        background: seriesColor(p),
                        borderRadius: i === PROVIDER_ORDER.length - 1 ? '4px 4px 0 0' : 0,
                      }}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between gap-2 hs-xs text-subtle">
            {DAILY_SPEND.map((d) => <span key={d.day} className="flex-1 text-center" style={{ maxWidth: 46 }}>{d.day}</span>)}
          </div>
        </div>
      </div>
      {tip.node}
    </Card>
  );
}

function LastTask() {
  const total = LAST_TASK.steps.reduce((a, s) => a + s.cost, 0);
  const saved = LAST_TASK.manualCost - LAST_TASK.routedCost;
  return (
    <Card title="Última tarefa" icon={<CheckCircle2 size={14} />} source="ledger da tarefa (soma sem duplicar revisões)">
      <div className="hs-h">{LAST_TASK.title}</div>
      <div className="mt-0.5 hs-xs text-muted">Concluída às {LAST_TASK.finishedAt} · {LAST_TASK.duration} · verificada</div>
      <div className="mt-3 flex items-baseline gap-3">
        <span className="hs-kpi-sm">{fmtUsd(LAST_TASK.routedCost)}</span>
        <span className="hs-xs text-muted">vs. <span className="tabular line-through">{fmtUsd(LAST_TASK.manualCost)}</span> se fosse tudo no modelo preferido</span>
      </div>
      <div className="mt-1 hs-xs" style={{ color: 'var(--ok)' }}>Economia de {fmtUsd(saved)} ({Math.round((saved / LAST_TASK.manualCost) * 100)}%)</div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full" style={{ gap: 2 }}>
        {LAST_TASK.steps.map((s) => (
          <span key={s.label} title={`${s.label}: ${fmtUsd(s.cost)}`} style={{ width: `${(s.cost / total) * 100}%`, background: seriesColor(s.provider) }} />
        ))}
      </div>
      <ul className="mt-2 space-y-1 hs-xs">
        {LAST_TASK.steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <HarnessMark provider={s.provider} size={14} />
            <span className="w-24 shrink-0 text-muted">{s.label}</span>
            <span className="min-w-0 flex-1 truncate">{modelLabel(s.model)}</span>
            <span className="tabular text-muted">{fmtTokens(s.tokens)}</span>
            <span className="w-16 text-right tabular">{fmtUsd(s.cost)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RoutedVsManual() {
  return (
    <Card title="Roteado × manual · tarefas N2 (12 pares)" icon={<Route size={14} />} source="experimento pareado por classe; manual = tudo no modelo preferido">
      <div className="mb-3 flex items-center gap-4 hs-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm" style={{ background: 'var(--accent)' }} />Roteado pela política</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm" style={{ background: 'var(--line-strong)' }} />Delegado manualmente</span>
        <span className="ml-auto">escala: manual = 100%</span>
      </div>
      <div className="space-y-3">
        {ROUTED_VS_MANUAL.map((m) => {
          const pct = Math.round((m.routed / m.manual) * 100);
          const fmt = (v: number) => (m.unit === 'US$' ? fmtUsd(v) : `${String(v).replace('.', ',')} ${m.unit}`);
          return (
            <div key={m.metric}>
              <div className="mb-1 flex items-baseline justify-between hs-xs">
                <span className="text-muted">{m.metric}</span>
                <span className="tabular"><span className="hs-h">{fmt(m.routed)}</span> <span className="text-subtle">vs {fmt(m.manual)}</span> <span style={{ color: 'var(--ok)' }}>−{100 - pct}%</span></span>
              </div>
              <div className="space-y-0.5">
                <div className="h-2 rounded-r" style={{ width: `${pct}%`, background: 'var(--accent)', borderRadius: '0 4px 4px 0' }} />
                <div className="h-2" style={{ width: '100%', background: 'var(--line-strong)', borderRadius: '0 4px 4px 0' }} />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function SavingsSources() {
  const max = Math.max(...SAVINGS_SOURCES.map((s) => s.value));
  const total = SAVINGS_SOURCES.reduce((a, s) => a + s.value, 0);
  return (
    <Card title="De onde vem a economia · 7 dias" icon={<Sparkles size={14} />} source="ledger + Script Registry + chat.ask + cache de sessão">
      <div className="mb-3 flex items-baseline gap-2"><span className="hs-kpi-sm" style={{ color: 'var(--ok)' }}>{fmtUsd(total)}</span><span className="hs-xs text-muted">economia total · estimativa comparativa, não cobrança</span></div>
      <ul className="space-y-2.5">
        {SAVINGS_SOURCES.map((s) => (
          <li key={s.label}>
            <div className="flex items-baseline justify-between hs-xs">
              <span>{s.label}</span>
              <span className="tabular">{fmtUsd(s.value)} <span className="text-subtle">· {Math.round((s.value / total) * 100)}%</span></span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-hover"><div className="h-full rounded-full" style={{ width: `${(s.value / max) * 100}%`, background: 'var(--ok)' }} /></div>
            <div className="mt-0.5 flex items-center gap-1.5 hs-xs text-subtle">
              <span className="hs-badge" style={s.label.startsWith('Roteamento') ? { color: 'var(--ok)', background: 'var(--ok-soft)' } : { color: 'var(--warn)', background: 'var(--warn-soft)' }}>
                {s.label.startsWith('Roteamento') ? 'demonstrada' : 'estimada'}
              </span>
              {s.detail}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 hs-xs text-subtle">Sem dupla contagem: cada token evitado conta para uma única origem, na ordem script N0 → Zero-Cota → roteamento → cache. "Demonstrada" exige experimento pareado (≥ 10 pares, IC 95%).</p>
    </Card>
  );
}

function Operations() {
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const live = Object.values(sessions).filter((x) => x.projectId === pid && !['concluída', 'interrompida', 'falhou'].includes(x.state));
  const flow = [
    { label: 'Verificadas', v: TASK_FLOW.verified, color: 'var(--ok)', icon: <CheckCircle2 size={12} /> },
    { label: 'Sem evidência', v: TASK_FLOW.unverified, color: 'var(--warn)', icon: <CircleAlert size={12} /> },
    { label: 'Em andamento', v: TASK_FLOW.running, color: 'var(--info)', icon: <Bot size={12} /> },
    { label: 'Bloqueadas', v: TASK_FLOW.blocked, color: 'var(--danger)', icon: <Lock size={12} /> },
  ];
  const total = flow.reduce((a, f) => a + f.v, 0);
  return (
    <Card title="Operação · 7 dias" icon={<Bot size={14} />} source="tasks + runs + sessions">
      <div className="grid grid-cols-3 gap-2">
        <div><div className="hs-kpi-sm">{live.length}</div><div className="hs-xs text-muted">sessões ativas agora</div></div>
        <div><div className="hs-kpi-sm">{TASK_FLOW.verified + TASK_FLOW.unverified}</div><div className="hs-xs text-muted">tarefas concluídas</div></div>
        <div><div className="hs-kpi-sm" style={{ color: TASK_FLOW.blocked ? 'var(--danger)' : undefined }}>{TASK_FLOW.blocked}</div><div className="hs-xs text-muted">bloqueadas</div></div>
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full" style={{ gap: 2 }}>
        {flow.map((f) => <span key={f.label} style={{ width: `${(f.v / total) * 100}%`, background: f.color }} title={`${f.label}: ${f.v}`} />)}
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 hs-xs">
        {flow.map((f) => (
          <li key={f.label} className="flex items-center gap-1.5">
            <span style={{ color: f.color }}>{f.icon}</span>
            <span className="flex-1 text-muted">{f.label}</span>
            <span className="tabular">{f.v}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 rounded-[var(--r-s)] border border-line px-2 py-1.5 hs-xs text-muted">
        <TerminalSquare size={12} className="mr-1 inline" />Eficiência: <span className="text-fg">1,6</span> tarefas verificadas por 100 mil tokens · <span className="text-fg">64</span> scripts N0 sem LLM
      </div>
    </Card>
  );
}

function ModelsUsed() {
  const max = Math.max(...MODEL_USAGE.map((m) => m.share));
  return (
    <Card title="Modelos mais usados · turnos" icon={<Sparkles size={14} />} source="usage.turn (modelo efetivo, não o solicitado)">
      <ul className="space-y-2">
        {MODEL_USAGE.map((m) => (
          <li key={m.model}>
            <div className="flex items-baseline justify-between gap-2 hs-xs">
              <span className="flex min-w-0 items-center gap-1.5"><span className="size-2 shrink-0 rounded-full" style={{ background: PROVIDERS[m.provider].colorVar }} /><span className="truncate">{modelLabel(m.model)}</span></span>
              <span className="tabular text-muted"><span className="text-fg">{m.share}%</span> · {m.turns}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-hover"><div className="h-full rounded-full" style={{ width: `${(m.share / max) * 100}%`, background: seriesColor(m.provider) }} /></div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-3 hs-xs text-muted">
        {PROVIDER_ORDER.map((p) => <span key={p} className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: PROVIDERS[p].colorVar }} />{PROVIDERS[p].label}</span>)}
      </div>
    </Card>
  );
}

const SAMPLE_CTX: { title: string; provider: ProviderId; pct: number }[] = [
  { title: 'Implementar fs_write_file', provider: 'codex', pct: 91 },
  { title: 'Revisar migração routing v2', provider: 'claude', pct: 83 },
  { title: 'Analisar leitores de cota', provider: 'antigravity', pct: 64 },
  { title: 'Responder Spec §4', provider: 'claude', pct: 22 },
];

function ContextRisk() {
  const sessions = useStore((s) => s.sessions);
  const pid = useStore((s) => s.activeProjectId);
  const live = Object.values(sessions).filter((x) => x.projectId === pid && !['concluída', 'interrompida', 'falhou'].includes(x.state));
  const rows = live.length > 0
    ? live.map((x) => ({ key: x.id, title: x.title, provider: x.provider, info: sessionContext(x) }))
    : null;
  const near = rows ? rows.filter((r) => r.info.pct >= 80).length : SAMPLE_CTX.filter((r) => r.pct >= 80).length;
  return (
    <Card title="Contexto e risco de estouro" icon={<CircleAlert size={14} />} source="usage.turn por sessão ÷ janela em capabilities" action={!rows ? <SimTag label="Exemplo" /> : undefined}>
      <div className="mb-2 flex items-baseline gap-2">
        <span className="hs-kpi-sm" style={{ color: near ? 'var(--danger)' : 'var(--ok)' }}>{near}</span>
        <span className="hs-xs text-muted">{near === 1 ? 'sessão perto do limite (≥ 80%)' : 'sessões perto do limite (≥ 80%)'}</span>
      </div>
      <ul className="space-y-1.5">
        {rows
          ? rows.map((r) => (
              <li key={r.key} className="flex items-center gap-2 hs-xs">
                <HarnessMark provider={r.provider} size={14} />
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <ContextRing info={r.info} scope="sessão" size={16} placement="top" />
              </li>
            ))
          : SAMPLE_CTX.map((r) => {
              const level = r.pct >= 90 ? 'crítico' : r.pct >= 80 ? 'próximo do limite' : r.pct >= 60 ? 'atenção' : 'confortável';
              const color = contextColor(level);
              return (
                <li key={r.title} className="flex items-center gap-2 hs-xs">
                  <HarnessMark provider={r.provider} size={14} />
                  <span className="min-w-0 flex-1 truncate">{r.title}</span>
                  <span className="text-subtle">{level}</span>
                  <Ring pct={r.pct} size={16} color={color} />
                  <span className="w-8 text-right tabular" style={{ color: level === 'confortável' ? 'var(--muted)' : color }}>{r.pct}%</span>
                </li>
              );
            })}
      </ul>
      {!rows && <p className="mt-2 hs-xs text-subtle">Sem sessões ativas neste projeto: exemplo ilustrativo. Inicie sessões no Dispatcher para ver os anéis reais do protótipo.</p>}
    </Card>
  );
}

function AppHealth() {
  return (
    <Card title="Saúde do Harness Studio" icon={<Gauge size={14} />} source="perf.ndjson + core.status + quota.updated">
      <div className="grid gap-2 @3xl:grid-cols-3 @6xl:grid-cols-6">
        {APP_HEALTH.map((h) => (
          <div key={h.label} className="rounded-[var(--r-m)] border border-line px-3 py-2" title={h.hint}>
            <div className="flex items-center gap-1.5 hs-xs text-muted">
              {h.ok ? <CheckCircle2 size={12} style={{ color: 'var(--ok)' }} /> : <CircleAlert size={12} style={{ color: 'var(--warn)' }} />}
              <span className="truncate">{h.label}</span>
            </div>
            <div className="mt-1 hs-h tabular" style={{ fontSize: 16 }}>{h.value}</div>
            <div className="hs-xs text-subtle">{h.target}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------ Aba e barra lateral ------------------------------ */

export function InsightsTab() {
  const [period, setPeriod] = useState<Period>('7d');
  const toast = useStore((s) => s.toast);
  return (
    <div className="@container h-full overflow-y-auto bg-surface-2">
      <div className="mx-auto px-6 py-5" style={{ maxWidth: 1320 }}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <h1 className="hs-h" style={{ fontSize: 20, letterSpacing: '-0.01em' }}>Insights operacionais</h1>
            <p className="mt-0.5 hs-sm text-muted">Quanto você tem, quanto gastou, quanto o roteamento economizou e onde está o risco.</p>
          </div>
          <span className="flex-1" />
          <SimTag label="Dados simulados" />
          <div className="hs-seg" role="group" aria-label="Período">
            {(['hoje', '7d', '30d'] as Period[]).map((p) => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>{p === 'hoje' ? 'Hoje' : p === '7d' ? '7 dias' : '30 dias'}</button>
            ))}
          </div>
          <button type="button" className="hs-btn" onClick={() => toast('quota.refresh enviado (simulado): leituras sem turno de modelo.')}>
            <RefreshCw size={13} />Atualizar cotas
          </button>
        </div>

        <div className="mt-5"><KpiRow period={period} /></div>

        <h2 className="mt-7 mb-2 hs-eyebrow">Cotas agora · janela de 5 h</h2>
        <QuotaNow />

        <div className="mt-7 grid gap-3 @6xl:grid-cols-[1.5fr_1fr]">
          <SpendChart />
          <LastTask />
        </div>

        <div className="mt-3 grid gap-3 @5xl:grid-cols-2 @7xl:grid-cols-3">
          <RoutedVsManual />
          <SavingsSources />
          <CacheInsights Card={(p) => <Card {...p} />} />
        </div>

        <div className="mt-3 grid gap-3 @5xl:grid-cols-2 @7xl:grid-cols-3">
          <Operations />
          <ModelsUsed />
          <ContextRisk />
        </div>

        <div className="mt-3 mb-4"><AppHealth /></div>
      </div>
    </div>
  );
}

export function InsightsSide() {
  const openTab = useStore((s) => s.openTab);
  const k = INSIGHTS['7d'];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="hs-section-title flex-1">INSIGHTS E COTAS</span>
        <SimTag />
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto border-t border-line px-3 py-3">
        {PROVIDER_ORDER.map((p) => {
          const q = QUOTAS.find((x) => x.provider === p);
          const five = q?.state === 'observed' ? q.windows[0].remaining : null;
          return (
            <div key={p} className="flex items-center gap-2.5 rounded-[var(--r-s)] px-1 py-1.5">
              <Ring pct={five} size={28} stroke={3} color={quotaTone(five)} dashed={five == null} />
              <div className="min-w-0 flex-1">
                <div className="hs-sm">{PROVIDERS[p].label}</div>
                <div className="hs-xs text-muted">{five == null ? `sem leitura · última ${q?.lastValid?.remaining}% às ${q?.lastValid?.at}` : `renova ${q?.windows[0].resetsAt}${QUOTA_PACE[p].exhaustAt ? ` · esgota ${QUOTA_PACE[p].exhaustAt}` : ''}`}</div>
              </div>
              <span className="hs-h tabular" style={{ color: five == null ? 'var(--danger)' : undefined }}>{five == null ? '—' : `${five}%`}</span>
            </div>
          );
        })}
        <div className="my-2 border-t border-line" />
        {[
          ['Economia (7 d)', fmtUsd(k.savings), 'var(--ok)'],
          ['Custo equivalente', fmtUsd(k.spend), undefined],
          ['Zero-Cota', `${k.zeroAnswers} respostas`, undefined],
          ['Verificadas', `${k.verifiedRate}%`, undefined],
        ].map(([l, v, c]) => (
          <div key={l} className="flex items-baseline justify-between px-1 py-0.5 hs-sm">
            <span className="text-muted">{l}</span>
            <span className="tabular hs-h" style={{ color: c }}>{v}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-line p-2">
        <button type="button" className="hs-btn hs-btn-primary w-full justify-center" onClick={() => openTab({ id: 'radar', kind: 'radar', title: 'Insights' })}>Abrir dashboard</button>
      </div>
    </div>
  );
}

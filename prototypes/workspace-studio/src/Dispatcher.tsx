import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  Check,
  ChevronDown,
  CircleDashed,
  FolderOpen,
  GitBranch,
  Info,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
  Workflow,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type Availability,
  type DispatchMode,
  EFFORT_LABEL,
  type Effort,
  MODELS,
  modelLabel,
  type PlanStep,
  PROVIDER_ORDER,
  PROVIDERS,
  type ProviderId,
  QUOTAS,
  ZERO_ANSWERS,
} from './data';
import { EMPTY_MESSAGES, EMPTY_STEPS, type Message, useActiveProject, useStore } from './store';
import { ContextRing, useDispatcherContext } from './Indicators';
import { ResumePicker, useWarmList } from './Warm';
import { HarnessMark, Popover, SimTag } from './ui';

const MODE_INFO: Record<DispatchMode, { label: string; icon: typeof Send; hint: string }> = {
  direct: { label: 'Direto', icon: Send, hint: 'Você escolhe harness, modelo e esforço. O prompt vai para uma sessão acompanhada no Agent Dock.' },
  orchestrator: { label: 'Orquestrador', icon: Workflow, hint: 'Um coordenador divide o trabalho e delega a outros agentes, sempre dentro do Routing Studio.' },
  zero: { label: 'Zero-Cota', icon: Zap, hint: 'Respostas locais do SQLite, Git e Spec. Nenhum modelo é acionado.' },
};

export function availabilityTone(a: Availability): { color: string; label: string } {
  switch (a.kind) {
    case 'ok':
      return { color: 'var(--ok)', label: 'Disponível' };
    case 'warn':
      return { color: 'var(--warn)', label: 'Atenção' };
    case 'confirm':
      return { color: 'var(--warn)', label: 'Exige confirmação' };
    case 'blocked':
      return { color: 'var(--danger)', label: 'Bloqueado' };
    case 'unverified':
      return { color: 'var(--subtle)', label: 'Não verificado' };
  }
}

/* ----------------------------- Seletor de harness/modelo ----------------------------- */

function ModelPicker({
  provider,
  model,
  effort,
  onPick,
  onEffort,
  prefix,
}: {
  provider: ProviderId;
  model: string;
  effort: Effort;
  onPick: (p: ProviderId, m: string) => void;
  onEffort: (e: Effort) => void;
  prefix?: string;
}) {
  const [open, setOpen] = useState<null | 'model' | 'effort'>(null);
  const modelBtn = useRef<HTMLButtonElement>(null);
  const effortBtn = useRef<HTMLButtonElement>(null);
  const current = MODELS.find((m) => m.id === model);
  const tone = current ? availabilityTone(current.availability) : null;

  return (
    <>
      <button
        ref={modelBtn}
        type="button"
        className="hs-chip"
        aria-haspopup="menu"
        aria-expanded={open === 'model'}
        onClick={() => setOpen(open === 'model' ? null : 'model')}
      >
        {prefix && <span className="text-muted">{prefix}</span>}
        <HarnessMark provider={provider} size={16} />
        <span>{PROVIDERS[provider].label}</span>
        <span className="text-subtle">/</span>
        <span className="hs-h">{current?.label ?? model}</span>
        {tone && current?.availability.kind !== 'ok' && (
          <span className="inline-block size-1.5 rounded-full" style={{ background: tone.color }} aria-label={tone.label} />
        )}
        <ChevronDown size={13} className="text-subtle" />
      </button>
      <button
        ref={effortBtn}
        type="button"
        className="hs-chip"
        aria-haspopup="menu"
        aria-expanded={open === 'effort'}
        onClick={() => setOpen(open === 'effort' ? null : 'effort')}
        title="Esforço de raciocínio"
      >
        <span className="text-muted">Esforço</span>
        <span className="hs-h">{EFFORT_LABEL[effort]}</span>
        <ChevronDown size={13} className="text-subtle" />
      </button>

      <Popover anchor={modelBtn.current} open={open === 'model'} onClose={() => setOpen(null)} width={400} placement="top">
        {PROVIDER_ORDER.map((p) => {
          const q = QUOTAS.find((x) => x.provider === p);
          return (
            <div key={p} className="mb-1 last:mb-0">
              <div className="flex items-center gap-2 px-2 pt-2 pb-1">
                <HarnessMark provider={p} size={16} />
                <span className="hs-h hs-sm">{PROVIDERS[p].label}</span>
                <span className="hs-xs text-subtle">{PROVIDERS[p].plan}</span>
                <span className="flex-1" />
                <span className="hs-xs tabular" style={{ color: q?.state === 'observed' ? 'var(--muted)' : 'var(--danger)' }}>
                  {q?.state === 'observed' ? `5 h: ${q.windows[0].remaining}%` : 'cota indisponível'}
                </span>
              </div>
              {MODELS.filter((m) => m.provider === p).map((m) => {
                const t = availabilityTone(m.availability);
                const disabled = m.availability.kind === 'blocked' || m.availability.kind === 'unverified';
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={m.id === model}
                    className="hs-menu-item"
                    data-active={m.id === model}
                    disabled={disabled}
                    onClick={() => {
                      onPick(p, m.id);
                      setOpen(null);
                    }}
                  >
                    <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: t.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={m.id === model ? 'hs-h' : ''}>{m.label}</span>
                        {m.availability.kind !== 'ok' && (
                          <span className="hs-xs" style={{ color: t.color }}>{t.label}</span>
                        )}
                        {m.id === model && <Check size={13} className="ml-auto text-accent" />}
                      </span>
                      {'reason' in m.availability && (
                        <span className="block hs-xs text-muted" style={{ lineHeight: 1.4 }}>{m.availability.reason}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
        <div className="border-t border-line px-2 py-2 hs-xs text-muted">
          Lista vinda de <span className="hs-code">capabilities</span> + política v5 + guard de cobrança. <SimTag />
        </div>
      </Popover>

      <Popover anchor={effortBtn.current} open={open === 'effort'} onClose={() => setOpen(null)} width={220} placement="top">
        {(['low', 'medium', 'high', 'xhigh'] as Effort[]).map((e) => {
          const supported = current?.efforts.includes(e) ?? true;
          return (
            <button
              key={e}
              type="button"
              role="menuitemradio"
              aria-checked={e === effort}
              className="hs-menu-item"
              disabled={!supported}
              onClick={() => {
                onEffort(e);
                setOpen(null);
              }}
            >
              <span className="flex-1">{EFFORT_LABEL[e]}</span>
              {!supported && <span className="hs-xs">não suportado</span>}
              {e === effort && <Check size={13} className="text-accent" />}
            </button>
          );
        })}
      </Popover>
    </>
  );
}

/* ----------------------------- Compositor ----------------------------- */

function Composer() {
  const project = useActiveProject();
  const s = useStore();
  const pid = s.activeProjectId ?? 'none';
  const draft = s.drafts[pid] ?? '';
  const current = MODELS.find((m) => m.id === (s.mode === 'orchestrator' ? s.coordinator.model : s.model));
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => setConfirmed(false), [s.model, s.coordinator.model, s.mode]);

  const needsConfirm = s.mode !== 'zero' && current?.availability.kind === 'confirm' && !confirmed;
  const blocked = s.mode !== 'zero' && (current?.availability.kind === 'blocked' || !project);
  const canSend = draft.trim().length > 0 && !blocked && !needsConfirm;
  const ctx = useDispatcherContext();
  const [resume, setResume] = useState<string | null>(null);

  const sendLabel =
    s.mode === 'zero'
      ? 'Perguntar · 0 tokens'
      : s.mode === 'direct'
        ? `Enviar para ${PROVIDERS[s.provider].label}`
        : 'Iniciar orquestração';

  return (
    <div className="hs-pane @container mx-auto w-full" style={{ maxWidth: 880, background: 'var(--surface-2)' }}>
      <div className="flex items-center gap-1 border-b border-line px-2 pt-2 pb-1.5" role="tablist" aria-label="Modo do Dispatcher">
        {(Object.keys(MODE_INFO) as DispatchMode[]).map((m) => {
          const Icon = MODE_INFO[m].icon;
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={s.mode === m}
              className="hs-btn hs-btn-ghost"
              style={
                s.mode === m
                  ? { background: 'var(--accent-soft)', color: 'var(--fg)', borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' }
                  : { color: 'var(--muted)' }
              }
              onClick={() => s.setMode(m)}
              title={MODE_INFO[m].hint}
            >
              <Icon size={14} />
              {MODE_INFO[m].label}
            </button>
          );
        })}
        <span className="flex-1" />
        <span className="hidden truncate pr-1 hs-xs text-subtle @2xl:inline" style={{ maxWidth: '58%' }}>{MODE_INFO[s.mode].hint}</span>
      </div>

      <textarea
        value={draft}
        onChange={(e) => s.setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canSend) {
            e.preventDefault();
            s.submit();
          }
        }}
        placeholder={
          s.mode === 'zero'
            ? 'Pergunte sobre cotas, mudanças, validação ou pendências da Spec'
            : s.mode === 'direct'
              ? 'Descreva o que o agente deve fazer. Use @arquivo para anexar contexto.'
              : 'Descreva o objetivo. O coordenador propõe o plano de delegação antes de executar.'
        }
        rows={2}
        className="block w-full resize-y bg-transparent px-3 py-2 outline-none hs-read"
        style={{ color: 'var(--fg)', minHeight: 52, maxHeight: 260 }}
        aria-label="Mensagem para o Dispatcher"
      />

      <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
        {s.mode === 'direct' && (
          <ModelPicker
            provider={s.provider}
            model={s.model}
            effort={s.effort}
            onPick={(p, m) => { s.setTarget(p, m); setResume(null); }}
            onEffort={s.setEffort}
          />
        )}
        {s.mode === 'direct' && <ResumePicker provider={s.provider} value={resume} onChange={setResume} />}
        {s.mode === 'orchestrator' && (
          <>
            <ModelPicker
              prefix="Coordenador"
              provider={s.coordinator.provider}
              model={s.coordinator.model}
              effort={s.coordinator.effort}
              onPick={(p, m) => {
                const mm = MODELS.find((x) => x.id === m);
                s.setCoordinator(p, m, mm?.efforts.includes(s.coordinator.effort) ? s.coordinator.effort : (mm?.defaultEffort ?? 'medium'));
              }}
              onEffort={(e) => s.setCoordinator(s.coordinator.provider, s.coordinator.model, e)}
            />
            <button type="button" className="hs-chip" onClick={() => s.openTab({ id: 'routing', kind: 'routing', title: 'Routing Studio' })}>
              <ShieldCheck size={14} className="text-muted" />
              Política v5 · Copiloto
            </button>
          </>
        )}
        {s.mode === 'zero' &&
          ZERO_ANSWERS.map((a) => (
            <button key={a.id} type="button" className="hs-chip" onClick={() => s.askZero(a.id)}>
              {a.question}
            </button>
          ))}
        <span className="flex-1" />
        <ContextRing info={ctx} scope={s.mode === 'orchestrator' ? 'coordenador' : 'conversa'} preview showLabel={s.mode !== 'zero'} />
        <button type="button" className="hs-btn hs-btn-primary" disabled={!canSend} onClick={() => { if (resume && s.mode === 'direct') s.toast('Retomar a sessão escolhida chega na v0.2. No protótipo, o envio abre uma sessão nova.'); s.submit(); }}>
          {s.mode === 'zero' ? <Zap size={14} /> : <Send size={14} />}
          {sendLabel}
        </button>
      </div>

      {s.mode !== 'zero' && (
        <div className="flex items-center gap-x-4 overflow-hidden whitespace-nowrap border-t border-line px-3 py-1 hs-xs text-muted" aria-live="polite">
          {!project ? (
            <span className="flex items-center gap-1.5 text-warn"><FolderOpen size={13} /> Abra um projeto para despachar. O modo Zero-Cota funciona sem projeto.</span>
          ) : current?.availability.kind === 'blocked' ? (
            <span className="flex items-center gap-1.5" style={{ color: 'var(--danger)' }}><Ban size={13} /> {current.availability.reason}</span>
          ) : (
            <>
              <span className="flex items-center gap-1.5"><ShieldCheck size={13} className="text-ok" /> Guard: sem cobrança extra</span>
              <span className="flex items-center gap-1.5"><Lock size={13} /> {s.mode === 'direct' ? 'Somente leitura' : 'Escrita só com sua aprovação'}</span>
              <span className="flex items-center gap-1.5"><GitBranch size={13} /> {project.git ? `worktree ${project.git.worktree}` : 'sem Git'}</span>
              {current && 'reason' in current.availability && (
                <span className="flex min-w-0 items-center gap-1.5 text-warn" title={current.availability.reason}><AlertTriangle size={13} className="shrink-0" /><span className="truncate">{current.availability.reason}</span></span>
              )}
              {needsConfirm && (
                <label className="flex items-center gap-1.5 text-fg">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  Confirmo o nível de serviço deste modelo
                </label>
              )}
              <span className="ml-auto shrink-0">Prévia local · 0 tokens</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Plano de delegação (3 assinaturas visuais) ----------------------------- */

const STEP_TONE: Record<PlanStep['state'], string> = {
  concluída: 'var(--ok)',
  executando: 'var(--info)',
  'aguardando aprovação': 'var(--warn)',
  'na fila': 'var(--subtle)',
  bloqueada: 'var(--danger)',
};

function StepStateIcon({ state }: { state: PlanStep['state'] }) {
  if (state === 'concluída') return <Check size={13} style={{ color: STEP_TONE[state] }} />;
  if (state === 'executando') return <CircleDashed size={13} className="hs-pulse" style={{ color: STEP_TONE[state] }} />;
  if (state === 'aguardando aprovação') return <AlertTriangle size={13} style={{ color: STEP_TONE[state] }} />;
  if (state === 'bloqueada') return <Lock size={13} style={{ color: STEP_TONE[state] }} />;
  return <CircleDashed size={13} style={{ color: STEP_TONE[state] }} />;
}

function ReasonList({ step }: { step: PlanStep }) {
  return (
    <ul className="mt-1 space-y-0.5 hs-xs text-muted">
      {step.reason.map((r) => (
        <li key={r} className="flex gap-1.5"><span className="text-subtle">•</span>{r}</li>
      ))}
      {step.excluded && (
        <li className="flex gap-1.5" style={{ color: 'var(--danger)' }}><Ban size={11} className="mt-0.5 shrink-0" />{step.excluded}</li>
      )}
    </ul>
  );
}

/** Direção A: faixas por harness numa linha do tempo de etapas. */
function PlanLanes({ steps, onPick, selected }: { steps: PlanStep[]; onPick: (id: string) => void; selected: string }) {
  const lanes = PROVIDER_ORDER;
  return (
    <div className="overflow-x-auto">
      <div className="grid" style={{ gridTemplateColumns: `128px repeat(${steps.length}, minmax(130px, 1fr))` }}>
        <div />
        {steps.map((st, i) => (
          <div key={st.id} className="px-2 pb-1 hs-xs text-subtle tabular">Etapa {i + 1}</div>
        ))}
        {lanes.map((lane) => (
          <div key={lane} className="contents">
            <div className="flex items-center gap-2 border-t border-line px-2 py-2 hs-sm">
              <HarnessMark provider={lane} size={16} />
              {PROVIDERS[lane].label}
            </div>
            {steps.map((st) => (
              <div key={st.id} className="border-t border-l border-line p-1.5" style={{ minHeight: 52 }}>
                {st.provider === lane && (
                  <button
                    type="button"
                    onClick={() => onPick(st.id)}
                    className="w-full rounded-[var(--r-s)] border px-2 py-1.5 text-left transition-colors"
                    style={{
                      borderColor: selected === st.id ? 'var(--accent)' : 'var(--line-strong)',
                      background: `color-mix(in srgb, ${PROVIDERS[lane].colorVar} 12%, var(--surface-2))`,
                    }}
                  >
                    <span className="flex items-center gap-1.5 hs-sm hs-h"><StepStateIcon state={st.state} />{st.title}</span>
                    <span className="block hs-xs text-muted">{st.role} · {modelLabel(st.model)} · {EFFORT_LABEL[st.effort].toLowerCase()}</span>
                  </button>
                )}
                {lane === 'antigravity' && st.excluded && (
                  <span className="block px-1 hs-xs" style={{ color: 'var(--danger)' }} title={st.excluded}>descartado</span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Direção B: mapa de linhas — cada etapa é uma estação, a cor da linha é o harness. */
/** O que o coordenador enxerga de cache e cota antes de delegar (hs_peers_status). */
function PeersStrip() {
  const list = useWarmList();
  const by = (h: string) => list.filter((w) => w.heat === h).length;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 hs-xs text-muted">
      <span className="text-fg">Visível ao coordenador:</span>
      <span>{by('quente')} quentes · {by('resfriando')} resfriando · {by('fria')} frias</span>
      <span>{list.filter((w) => w.unsuitable).length} inadequadas para reaproveitar</span>
      <span className="ml-auto text-subtle">Cache = 5º critério (desempate), desligado até calibrar · revisões sempre em sessão nova</span>
    </div>
  );
}

function PlanCard({ coordinatorId }: { coordinatorId: string }) {
  const steps = useStore((s) => s.plan[coordinatorId] ?? EMPTY_STEPS);
  const sessions = useStore((s) => s.sessions);
  const pin = useStore((s) => s.pinSession);
  const [selected, setSelected] = useState('s3');
  const step = steps.find((x) => x.id === selected) ?? steps[0];
  if (!step) return null;
  const linked = step.sessionKey ? sessions[step.sessionKey] : undefined;
  const done = steps.filter((x) => x.state === 'concluída').length;

  return (
    <div className="hs-pane hs-enter @container">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Workflow size={15} className="text-accent" />
        <span className="hs-h">Plano de delegação</span>
        <span className="hs-xs text-muted tabular">{done} de {steps.length} etapas concluídas</span>
        <span className="flex-1" />
        <span className="hs-xs text-muted tabular">Orçamento: 3 de 6 delegações · profundidade 1 de 2 · 3 de 3 sessões simultâneas</span>
        <SimTag />
      </div>
      <PeersStrip />
      <div className="p-3">
        <PlanLanes steps={steps} onPick={setSelected} selected={step.id} />
      </div>
      <div className="grid gap-3 border-t border-line p-3 @2xl:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StepStateIcon state={step.state} />
            <span className="hs-h">{step.title}</span>
            <span className="hs-xs text-muted">{step.role} · {PROVIDERS[step.provider].label} / {modelLabel(step.model)} · {EFFORT_LABEL[step.effort].toLowerCase()}</span>
          </div>
          <div className="mt-1 hs-xs text-subtle">Motivo do roteamento, na ordem de decisão da política:</div>
          <ReasonList step={step} />
        </div>
        <div className="flex items-start gap-2">
          {linked ? (
            <button type="button" className="hs-btn" onClick={() => pin(linked.id)}>Ver sessão no Agent Dock</button>
          ) : (
            <span className="hs-xs text-subtle">Sem sessão ainda</span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- Mensagens ----------------------------- */

function MessageView({ msg }: { msg: Message }) {
  const session = useStore((s) => (msg.kind === 'direct' ? s.sessions[msg.sessionId] : undefined));
  const pin = useStore((s) => s.pinSession);
  const setMode = useStore((s) => s.setMode);
  const askZero = useStore((s) => s.askZero);

  if (msg.kind === 'user') {
    return (
      <div className="hs-enter">
        <div className="flex items-center gap-2 hs-xs text-subtle">
          <span className="tabular">{msg.at}</span>
          <span>Você → {msg.target}</span>
        </div>
        <div className="mt-1 hs-read" style={{ maxWidth: '72ch' }}>{msg.text}</div>
      </div>
    );
  }
  if (msg.kind === 'zero') {
    const a = msg.answer;
    return (
      <div className="hs-pane hs-enter" style={{ maxWidth: 640 }}>
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <Zap size={14} className="text-accent" />
          <span className="hs-h hs-sm">{a.title}</span>
          <span className="hs-badge" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>0 tokens</span>
          <span className="flex-1" />
          <SimTag />
        </div>
        <dl className="divide-y divide-line">
          {a.rows.map((r) => (
            <div key={r.label} className="flex items-center gap-3 px-3 py-1.5 hs-sm">
              <dt className="min-w-0 flex-1 truncate text-muted">{r.label}</dt>
              <dd className="tabular" style={{ color: r.tone ? `var(--${r.tone})` : 'var(--fg)' }}>{r.value}</dd>
            </div>
          ))}
        </dl>
        {a.note && (
          <div className="flex gap-2 border-t border-line px-3 py-2 hs-xs" style={{ color: 'var(--warn)' }}><AlertTriangle size={13} className="shrink-0" />{a.note}</div>
        )}
        <div className="border-t border-line px-3 py-1.5 hs-xs text-subtle">Fontes: {a.sources.join(', ')} · atualizado às {a.asOf}</div>
      </div>
    );
  }
  if (msg.kind === 'zero-unknown') {
    return (
      <div className="hs-pane hs-enter p-3" style={{ maxWidth: 640 }}>
        <div className="flex items-center gap-2 hs-sm"><Info size={14} className="text-info" /> A Camada 0 não tem resposta local para isso.</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ZERO_ANSWERS.map((z) => (
            <button key={z.id} type="button" className="hs-chip" onClick={() => askZero(z.id)}>{z.question}</button>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2 hs-xs text-muted">
          Para usar um modelo, troque o modo explicitamente:
          <button type="button" className="hs-btn" onClick={() => setMode('direct')}>Mudar para Direto</button>
        </div>
      </div>
    );
  }
  if (msg.kind === 'direct' && session) {
    return (
      <div className="flex items-center gap-3 hs-enter hs-sm">
        <HarnessMark provider={session.provider} />
        <span>Sessão criada: <span className="hs-h">{session.title}</span></span>
        <span className="text-muted">{session.state}</span>
        <button type="button" className="hs-btn" onClick={() => pin(session.id)}>Acompanhar no Agent Dock</button>
      </div>
    );
  }
  if (msg.kind === 'plan') return <PlanCard coordinatorId={msg.coordinatorId} />;
  return null;
}

/* ----------------------------- Dispatcher ----------------------------- */

function Welcome() {
  const openPicker = useStore((s) => s.setFolderPicker);
  const projects = useStore((s) => s.projects);
  const openProject = useStore((s) => s.openProject);
  return (
    <div className="mx-auto w-full py-10" style={{ maxWidth: 720 }}>
      <h1 className="hs-h" style={{ fontSize: 22, letterSpacing: '-0.01em' }}>Abra uma pasta para começar</h1>
      <p className="mt-2 text-muted hs-read" style={{ maxWidth: '62ch' }}>
        O Harness Studio trabalha sobre um projeto local. Ao abrir uma pasta, o Explorer carrega os arquivos, o Git é detectado e os agentes passam a enxergar o projeto.
      </p>
      <div className="mt-5 flex gap-2">
        <button type="button" className="hs-btn hs-btn-primary" onClick={() => openPicker(true)}>
          <FolderOpen size={14} /> Abrir pasta…
        </button>
      </div>
      <div className="mt-8">
        <div className="hs-section-title">Recentes</div>
        {projects.length === 0 ? (
          <p className="mt-2 hs-sm text-subtle">Nenhum projeto aberto ainda.</p>
        ) : (
          <ul className="mt-2 space-y-0.5">
            {projects.map((p) => (
              <li key={p.id}>
                <button type="button" className="hs-menu-item" onClick={() => openProject(p.id)}>
                  <FolderOpen size={14} className="text-muted" />
                  <span className="hs-h">{p.name}</span>
                  <span className="truncate hs-xs text-subtle">{p.path}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-8 rounded-[var(--r-m)] border border-line p-3 hs-sm text-muted">
        <Sparkles size={14} className="mr-1.5 inline text-accent" />
        Sem projeto você ainda pode usar o modo <span className="text-fg">Zero-Cota</span> para ver cotas, sem acionar nenhum modelo.
      </div>
    </div>
  );
}

export function Dispatcher() {
  const project = useActiveProject();
  const slot = useStore((s) => s.layout.dispatcherSlot);
  const moveDispatcher = useStore((s) => s.moveDispatcher);
  const messages = useStore((s) => s.messages[s.activeProjectId ?? 'none'] ?? EMPTY_MESSAGES);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-2">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-2.5" style={{ height: 'calc(var(--row) + 10px)' }}>
        <span className="hs-h hs-sm">Dispatcher</span>
        <span className="hs-xs text-subtle">{project ? project.name : 'sem projeto'}</span>
        <span className="flex-1" />
        {slot === 'center' ? (
          <button type="button" className="hs-btn hs-btn-ghost" onClick={() => moveDispatcher('panel')} title="Encaixar o Dispatcher no painel inferior">
            <ArrowDownToLine size={14} /> Encaixar embaixo
          </button>
        ) : (
          <button type="button" className="hs-btn hs-btn-ghost" onClick={() => moveDispatcher('center')} title="Levar o Dispatcher de volta para a área central">
            <ArrowUpFromLine size={14} /> Restaurar ao centro
          </button>
        )}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!project && messages.length === 0 ? (
          <Welcome />
        ) : messages.length === 0 ? (
          <div className="mx-auto w-full py-8" style={{ maxWidth: 720 }}>
            <h2 className="hs-h" style={{ fontSize: 18 }}>O que vamos fazer em {project?.name}?</h2>
            <p className="mt-1.5 hs-sm text-muted" style={{ maxWidth: '64ch' }}>
              Escolha o modo abaixo. Direto envia para um agente que você escolhe; Orquestrador monta um plano entre os harnesses autorizados; Zero-Cota responde com dados locais.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex w-full flex-col gap-4" style={{ maxWidth: 920 }}>
            {messages.map((m) => (
              <MessageView key={m.id} msg={m} />
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 px-4 pb-3">
        <Composer />
      </div>
    </div>
  );
}

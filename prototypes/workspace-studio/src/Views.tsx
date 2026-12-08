import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  File,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  History,
  Lock,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { InsightsSide } from './Insights';
import { useWarmList, WarmSessionsList } from './Warm';
import {
  CLASSES,
  EFFORT_LABEL,
  type Effort,
  FILE_TREE,
  type FileNode,
  GIT_CHANGES,
  MODELS,
  modelLabel,
  POLICY_HISTORY,
  PROVIDER_ORDER,
  PROVIDERS,
  type ProviderId,
  QUOTAS,
  type QuotaView,
  ROUTE_MATRIX,
  type RouteCell,
  TASK_ROLES,
  type TaskClass,
  type TaskRole,
} from './data';
import { EMPTY_MESSAGES, THEMES, type QuotaDisplay, type ThemeMode, useActiveProject, useStore } from './store';
import { HarnessMark, SimTag } from './ui';

function PaneHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-1 px-3" style={{ height: 'calc(var(--row) + 6px)' }}>
      <span className="hs-section-title flex-1">{title}</span>
      {children}
    </div>
  );
}

function NoProject() {
  const open = useStore((s) => s.setFolderPicker);
  return (
    <div className="px-3 py-4 hs-sm text-muted">
      Nenhum projeto aberto.
      <button type="button" className="hs-btn mt-2" onClick={() => open(true)}><FolderOpen size={14} />Abrir pasta…</button>
    </div>
  );
}

/* ------------------------------ Explorer ------------------------------ */

const KIND_TONE: Record<string, string> = { M: 'var(--warn)', A: 'var(--ok)', D: 'var(--danger)', U: 'var(--ok)' };

function TreeNode({ node, depth, filter }: { node: FileNode; depth: number; filter: string }) {
  const [open, setOpen] = useState(depth < 1 || node.path === 'packages/core' || node.path === 'packages/core/src' || node.path === 'packages');
  const openFile = useStore((s) => s.openFile);
  const activeTab = useStore((s) => s.layout.activeTabId);
  const dirty = useStore((s) => s.dirty);
  const change = GIT_CHANGES.find((c) => c.path === node.path);
  const matches = (n: FileNode): boolean => n.path.toLowerCase().includes(filter) || (n.children?.some(matches) ?? false);
  if (filter && !matches(node)) return null;
  const pad = { paddingLeft: 8 + depth * 12 };
  if (node.kind === 'dir') {
    const isOpen = open || filter.length > 0;
    return (
      <>
        <button type="button" className="hs-row flex w-full items-center gap-1 pr-2 text-left hs-sm hover:bg-hover" style={pad} onClick={() => setOpen(!open)} aria-expanded={isOpen}>
          {isOpen ? <ChevronDown size={13} className="text-subtle" /> : <ChevronRight size={13} className="text-subtle" />}
          {isOpen ? <FolderOpen size={14} className="text-muted" /> : <Folder size={14} className="text-muted" />}
          <span className="truncate">{node.name}</span>
        </button>
        {isOpen && node.children?.map((c) => <TreeNode key={c.path} node={c} depth={depth + 1} filter={filter} />)}
      </>
    );
  }
  const selected = activeTab === `file:${node.path}`;
  return (
    <button
      type="button"
      className="hs-row flex w-full items-center gap-1.5 pr-2 text-left hs-sm hover:bg-hover"
      style={{ ...pad, paddingLeft: 8 + depth * 12 + 16, background: selected ? 'var(--active)' : undefined }}
      onClick={() => openFile(node.path)}
    >
      <File size={14} className="shrink-0 text-subtle" />
      <span className="truncate" style={{ color: change ? KIND_TONE[change.kind] : undefined }}>{node.name}</span>
      {dirty[node.path] && <span className="size-1.5 shrink-0 rounded-full bg-fg" aria-label="não salvo" />}
      {change && (
        <span className="ml-auto flex shrink-0 items-center gap-1 hs-xs">
          {change.agent !== 'human' && <HarnessMark provider={change.agent} size={14} />}
          <span style={{ color: KIND_TONE[change.kind] }}>{change.kind}</span>
        </span>
      )}
    </button>
  );
}

function ExplorerSide() {
  const project = useActiveProject();
  const [filter, setFilter] = useState('');
  const [section, setSection] = useState<'files' | 'changes'>('files');
  const openTab = useStore((s) => s.openTab);
  if (!project) return <NoProject />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title={project.name}>
        <SimTag label="Árvore simulada" />
      </PaneHeader>
      <div className="px-2 pb-2">
        <div className="relative">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-subtle" />
          <input className="hs-input w-full pl-8" placeholder="Filtrar arquivos (Ctrl+P busca no projeto)" value={filter} onChange={(e) => setFilter(e.target.value.toLowerCase())} aria-label="Filtrar arquivos" />
        </div>
        <div className="mt-2 flex gap-1" role="tablist">
          <button type="button" role="tab" aria-selected={section === 'files'} className="hs-btn hs-btn-ghost flex-1 justify-center" style={section === 'files' ? { background: 'var(--active)' } : undefined} onClick={() => setSection('files')}>Arquivos</button>
          <button type="button" role="tab" aria-selected={section === 'changes'} className="hs-btn hs-btn-ghost flex-1 justify-center" style={section === 'changes' ? { background: 'var(--active)' } : undefined} onClick={() => setSection('changes')} disabled={!project.git}>
            Mudanças {project.git ? `· ${GIT_CHANGES.length}` : ''}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {section === 'files' ? (
          FILE_TREE.map((n) => <TreeNode key={n.path} node={n} depth={0} filter={filter} />)
        ) : (
          GIT_CHANGES.map((c) => (
            <button key={c.path} type="button" className="hs-row flex w-full items-center gap-2 px-3 text-left hs-sm hover:bg-hover" onClick={() => openTab({ id: `diff:${c.path}`, kind: 'diff', title: `Diff ${c.path.split('/').pop()}`, path: c.path })}>
              <span className="w-3 shrink-0 hs-xs hs-h" style={{ color: KIND_TONE[c.kind] }}>{c.kind}</span>
              <span className="min-w-0 flex-1 truncate">{c.path.split('/').pop()}</span>
              {c.agent !== 'human' ? <HarnessMark provider={c.agent} size={14} /> : <span className="hs-xs text-subtle">você</span>}
              <span className="hs-xs tabular text-ok">+{c.add}</span>
              <span className="hs-xs tabular" style={{ color: 'var(--danger)' }}>−{c.del}</span>
            </button>
          ))
        )}
      </div>
      {!project.git && (
        <div className="border-t border-line px-3 py-2 hs-xs text-muted">Esta pasta não é um repositório Git. Mudanças, worktrees e diffs ficam indisponíveis; os arquivos continuam acessíveis.</div>
      )}
    </div>
  );
}

/* ------------------------------ Radar ------------------------------ */

function QuotaMeter({ remaining }: { remaining: number | null }) {
  if (remaining === null) {
    return <div className="h-1.5 rounded-full" style={{ background: 'repeating-linear-gradient(90deg, var(--line) 0 6px, transparent 6px 10px)' }} aria-label="Sem leitura" />;
  }
  const tone = remaining < 20 ? 'var(--danger)' : remaining < 40 ? 'var(--warn)' : 'var(--ok)';
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-hover" role="meter" aria-valuenow={remaining} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full" style={{ width: `${remaining}%`, background: tone }} />
    </div>
  );
}

export function QuotaBlock({ q, dense }: { q: QuotaView; dense?: boolean }) {
  const stateLabel = q.state === 'observed' ? 'Observado' : q.state === 'unavailable' ? 'Indisponível' : 'Não se aplica';
  const stateTone = q.state === 'observed' ? 'var(--ok)' : q.state === 'unavailable' ? 'var(--danger)' : 'var(--subtle)';
  return (
    <div className={dense ? 'px-3 py-2' : 'hs-pane p-4'}>
      <div className="flex items-center gap-2">
        <HarnessMark provider={q.provider} />
        <span className="hs-h">{PROVIDERS[q.provider].label}</span>
        <span className="hs-badge" style={{ color: stateTone, background: `color-mix(in srgb, ${stateTone} 14%, transparent)` }}>{stateLabel}</span>
        <span className="flex-1" />
        <span className="hs-xs text-subtle tabular">{q.ageLabel}</span>
      </div>
      <div className={dense ? 'mt-2 space-y-2' : 'mt-3 grid grid-cols-2 gap-4'}>
        {q.windows.map((w) => (
          <div key={w.label}>
            <div className="mb-1 flex items-baseline justify-between hs-xs">
              <span className="text-muted">{w.label}</span>
              {w.remaining === null ? (
                <span className="text-subtle">sem leitura</span>
              ) : (
                <span className="tabular"><span className="hs-h" style={{ fontSize: dense ? 'var(--fs-sm)' : 18 }}>{w.remaining}%</span> <span className="text-muted">restante · renova {w.resetsAt}</span></span>
              )}
            </div>
            <QuotaMeter remaining={w.remaining} />
          </div>
        ))}
      </div>
      {q.state === 'unavailable' && (
        <div className="mt-2 hs-xs" style={{ color: 'var(--danger)' }}>
          {q.reason}
          {q.lastValid && <span className="block text-muted">Última leitura válida: {q.lastValid.remaining}% às {q.lastValid.at}. Ausência de leitura nunca é exibida como 0%.</span>}
        </div>
      )}
      {!dense && <div className="mt-3 border-t border-line pt-2 hs-xs text-subtle">Fonte: {q.source} · lido às {q.readAt}</div>}
    </div>
  );
}

/** Iteração 2: o antigo "Radar de cotas" virou o Dashboard de insights (Insights.tsx). */
export { InsightsTab as RadarTab } from './Insights';

/* ------------------------------ Routing ------------------------------ */

function RoutingSide() {
  const openTab = useStore((s) => s.openTab);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="Roteamento · política v5"><SimTag /></PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 hs-sm">
        <div className="hs-xs text-muted">Coordenador</div>
        <div className="mt-1 flex items-center gap-2"><HarnessMark provider="claude" size={16} />Opus 5.5 · médio · Copiloto</div>
        <div className="mt-3 hs-xs text-muted">Harnesses autorizados</div>
        {PROVIDER_ORDER.map((p) => (
          <div key={p} className="mt-1 flex items-center gap-2">
            <HarnessMark provider={p} size={16} />{PROVIDERS[p].label}
            <span className="ml-auto hs-xs text-muted">{p === 'antigravity' ? 'Pesquisa e Análise' : 'todos os papéis'}</span>
          </div>
        ))}
        <div className="mt-3 hs-xs text-muted">Limites</div>
        <ul className="mt-1 space-y-0.5 hs-xs">
          <li>Até 3 sessões simultâneas · profundidade 2</li>
          <li>Piso de cota para delegar: 20%</li>
          <li>Revisão sempre em outro harness</li>
          <li>1 escritor por worktree · escrita com aprovação</li>
        </ul>
      </div>
      <div className="border-t border-line p-2">
        <button type="button" className="hs-btn w-full justify-center" onClick={() => openTab({ id: 'routing', kind: 'routing', title: 'Routing Studio' })}>Abrir Routing Studio</button>
      </div>
    </div>
  );
}

function CellEditor({ role, cls, cell, onChange }: { role: TaskRole; cls: TaskClass; cell: RouteCell; onChange: (c: RouteCell) => void }) {
  const options = MODELS.filter((m) => m.availability.kind !== 'unverified');
  const model = MODELS.find((m) => m.id === cell.model);
  return (
    <div className="flex flex-col gap-1">
      <select
        className="hs-input w-full"
        style={{ height: 'var(--row)', fontSize: 'var(--fs-sm)' }}
        value={cell.model}
        aria-label={`Modelo para ${role} ${cls}`}
        onChange={(e) => {
          const m = MODELS.find((x) => x.id === e.target.value);
          if (!m) return;
          onChange({ ...cell, provider: m.provider, model: m.id, effort: m.efforts.includes(cell.effort) ? cell.effort : m.defaultEffort });
        }}
      >
        {PROVIDER_ORDER.map((p) => (
          <optgroup key={p} label={PROVIDERS[p].label}>
            {options.filter((m) => m.provider === p).map((m) => (
              <option key={m.id} value={m.id} disabled={m.availability.kind === 'blocked'}>
                {m.label}{m.availability.kind === 'blocked' ? ' (bloqueado)' : ''}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="flex items-center gap-1">
        <HarnessMark provider={cell.provider} size={14} />
        <select
          className="hs-input flex-1"
          style={{ height: 'calc(var(--row) - 4px)', fontSize: 'var(--fs-xs)', padding: '0 6px' }}
          value={cell.effort}
          aria-label={`Esforço para ${role} ${cls}`}
          onChange={(e) => onChange({ ...cell, effort: e.target.value as Effort })}
        >
          {(model?.efforts ?? ['medium']).map((e) => <option key={e} value={e}>{EFFORT_LABEL[e]}</option>)}
        </select>
      </div>
      <span className="truncate hs-xs text-subtle" title={cell.alternatives.join(', ')}>alt.: {cell.alternatives.join(', ')}</span>
    </div>
  );
}

export function RoutingStudio() {
  const [matrix, setMatrix] = useState(ROUTE_MATRIX);
  const [version, setVersion] = useState(5);
  const [dirty, setDirty] = useState(false);
  const [allowed, setAllowed] = useState<Record<ProviderId, boolean>>({ codex: true, claude: true, antigravity: true });
  const [floor, setFloor] = useState(20);
  const [maxSessions, setMaxSessions] = useState(3);
  const [crossReview, setCrossReview] = useState(true);
  const [simRole, setSimRole] = useState<TaskRole>('Implementação');
  const [simClass, setSimClass] = useState<TaskClass>('N2');
  const toast = useStore((s) => s.toast);
  const coordinator = useStore((s) => s.coordinator);

  const decision = useMemo(() => {
    const cell = matrix[simRole][simClass];
    const q = QUOTAS.find((x) => x.provider === cell.provider);
    const steps: { label: string; ok: boolean; text: string }[] = [
      { label: '1. Pronta', ok: true, text: 'Sem dependências pendentes' },
      { label: '2. Permissão', ok: allowed[cell.provider], text: allowed[cell.provider] ? `${PROVIDERS[cell.provider].label} autorizado neste projeto` : `${PROVIDERS[cell.provider].label} fora da allowlist do projeto` },
      { label: '3. Cota e cobrança', ok: q?.state === 'observed' && (q.windows[0].remaining ?? 0) >= floor, text: q?.state === 'observed' ? `Janela 5 h em ${q.windows[0].remaining}% (piso ${floor}%) · sem cobrança extra` : 'Sem leitura de cota válida: delegação automática bloqueada' },
      { label: '4. Adequação', ok: true, text: `${simRole} ${simClass} → ${modelLabel(cell.model)} · ${EFFORT_LABEL[cell.effort].toLowerCase()}` },
      { label: '5. Cache', ok: true, text: 'Desempate desligado até haver experimento pareado' },
    ];
    const blockedAt = steps.find((s) => !s.ok);
    return { cell, steps, blockedAt };
  }, [matrix, simRole, simClass, allowed, floor]);

  return (
    <div className="@container h-full overflow-y-auto bg-surface-2">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface-2 px-6 py-3">
        <h1 className="hs-h" style={{ fontSize: 18 }}>Routing Studio</h1>
        <span className="hs-badge" style={{ background: 'var(--accent-soft)', color: 'var(--fg)' }}>política v{version}{dirty ? ' · rascunho' : ''}</span>
        <span className="hs-xs text-muted">.harness-studio/routing.yaml</span>
        <span className="flex-1" />
        <SimTag />
        <button type="button" className="hs-btn" disabled={!dirty} onClick={() => { setMatrix(ROUTE_MATRIX); setDirty(false); }}>Descartar</button>
        <button
          type="button"
          className="hs-btn hs-btn-primary"
          disabled={!dirty}
          onClick={() => {
            setVersion((v) => v + 1);
            setDirty(false);
            toast(`routing.apply concluído (simulado): política v${version + 1} gravada, 0 tokens. Sessões abertas recebem o delta no próximo prompt.`);
          }}
        >
          Aplicar política
        </button>
      </div>

      <div className="grid gap-6 px-6 py-5 @5xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <section>
            <h2 className="hs-h">Harnesses autorizados neste projeto</h2>
            <p className="mt-0.5 hs-xs text-muted">Quem pode receber código deste repositório. Vale para despacho manual e para o orquestrador.</p>
            <div className="mt-2 grid gap-2 @2xl:grid-cols-3">
              {PROVIDER_ORDER.map((p) => (
                <label key={p} className="hs-pane flex cursor-pointer items-center gap-2 px-3 py-2">
                  <input type="checkbox" checked={allowed[p]} onChange={(e) => { setAllowed({ ...allowed, [p]: e.target.checked }); setDirty(true); }} />
                  <HarnessMark provider={p} />
                  <span className="flex-1">{PROVIDERS[p].label}</span>
                  <span className="hs-xs text-subtle">{PROVIDERS[p].plan}</span>
                </label>
              ))}
            </div>
          </section>

          <section>
            <h2 className="hs-h">Preferências por papel e classe</h2>
            <p className="mt-0.5 hs-xs text-muted">Modelo preferido, esforço e alternativas autorizadas. Uma alternativa só é usada com motivo registrado e visível; nunca em silêncio.</p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[640px] border-separate" style={{ borderSpacing: 0 }}>
                <thead>
                  <tr>
                    <th className="w-[128px] py-1.5 text-left hs-xs font-normal text-muted">Papel</th>
                    {CLASSES.map((c) => <th key={c} className="px-2 py-1.5 text-left hs-xs font-normal text-muted">{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {TASK_ROLES.map((role) => (
                    <tr key={role}>
                      <td className="border-t border-line py-2 pr-2 align-top hs-sm hs-h">{role}</td>
                      {CLASSES.map((cls) => (
                        <td key={cls} className="border-t border-line px-2 py-2 align-top">
                          <CellEditor
                            role={role}
                            cls={cls}
                            cell={matrix[role][cls]}
                            onChange={(c) => { setMatrix({ ...matrix, [role]: { ...matrix[role], [cls]: c } }); setDirty(true); }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid gap-4 @2xl:grid-cols-2">
            <div className="hs-pane p-4">
              <h3 className="hs-h hs-sm">Orquestrador</h3>
              <div className="mt-2 flex items-center gap-2 hs-sm"><HarnessMark provider={coordinator.provider} />{modelLabel(coordinator.model)} · {EFFORT_LABEL[coordinator.effort].toLowerCase()}</div>
              <div className="mt-3 space-y-1.5 hs-sm">
                <label className="flex items-center gap-2"><input type="radio" name="omode" defaultChecked />Copiloto: propõe cada delegação para você aprovar</label>
                <label className="flex items-center gap-2 text-subtle"><input type="radio" name="omode" disabled />Semi-autônomo <span className="hs-xs">(v0.3, exige Gate de escrita)</span></label>
              </div>
            </div>
            <div className="hs-pane p-4">
              <h3 className="hs-h hs-sm">Orçamento e limites de delegação</h3>
              <label className="mt-2 flex items-center justify-between gap-2 hs-sm">Sessões simultâneas
                <input type="number" min={1} max={3} value={maxSessions} onChange={(e) => { setMaxSessions(Number(e.target.value)); setDirty(true); }} className="hs-input w-16" />
              </label>
              <label className="mt-2 flex items-center justify-between gap-2 hs-sm">Piso de cota para delegar (%)
                <input type="number" min={0} max={90} value={floor} onChange={(e) => { setFloor(Number(e.target.value)); setDirty(true); }} className="hs-input w-16" />
              </label>
              <div className="mt-2 flex items-center justify-between hs-sm">Profundidade máxima <span className="tabular">2 <Lock size={12} className="ml-1 inline text-subtle" /></span></div>
              <div className="mt-1 flex items-center justify-between hs-sm">Delegações por tarefa <span className="tabular">6</span></div>
            </div>
            <div className="hs-pane p-4">
              <h3 className="hs-h hs-sm">Revisão independente</h3>
              <label className="mt-2 flex items-center gap-2 hs-sm"><input type="checkbox" checked={crossReview} onChange={(e) => { setCrossReview(e.target.checked); setDirty(true); }} />Revisor em harness diferente do implementador</label>
              <div className="mt-1 flex items-center gap-2 hs-sm text-muted"><Lock size={12} />Sempre em sessão nova (invariante da spec)</div>
            </div>
            <div className="hs-pane p-4">
              <h3 className="hs-h hs-sm">Escrita e worktrees</h3>
              <div className="mt-2 space-y-1 hs-sm text-muted">
                <div className="flex items-center gap-2"><Lock size={12} />1 escritor por worktree, leitores ilimitados</div>
                <div className="flex items-center gap-2"><Lock size={12} />Toda escrita de agente pede aprovação</div>
                <div className="flex items-center gap-2"><Lock size={12} />Merge para main sempre manual</div>
              </div>
              <div className="mt-2 hs-xs text-subtle">Itens com cadeado são invariantes: a política não pode afrouxá-los.</div>
            </div>
          </section>
        </div>

        <aside className="space-y-4">
          <div className="hs-pane p-4">
            <h3 className="hs-h hs-sm">Simular uma decisão</h3>
            <p className="mt-0.5 hs-xs text-muted">Mesma ordem que o orquestrador e o despacho manual seguem. Não aciona modelos.</p>
            <div className="mt-2 flex gap-2">
              <select className="hs-input flex-1" value={simRole} onChange={(e) => setSimRole(e.target.value as TaskRole)} aria-label="Papel">
                {TASK_ROLES.map((r) => <option key={r}>{r}</option>)}
              </select>
              <select className="hs-input w-20" value={simClass} onChange={(e) => setSimClass(e.target.value as TaskClass)} aria-label="Classe">
                {CLASSES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <ol className="mt-3 space-y-1.5">
              {decision.steps.map((st) => {
                const reached = !decision.blockedAt || decision.steps.indexOf(st) <= decision.steps.indexOf(decision.blockedAt);
                return (
                  <li key={st.label} className="flex gap-2 hs-xs" style={{ opacity: reached ? 1 : 0.4 }}>
                    {st.ok ? <Check size={13} className="mt-px shrink-0 text-ok" /> : <Ban size={13} className="mt-px shrink-0" style={{ color: 'var(--danger)' }} />}
                    <span><span className="hs-h">{st.label}</span> <span className="text-muted">{st.text}</span></span>
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 rounded-[var(--r-s)] border border-line p-2 hs-sm">
              {decision.blockedAt ? (
                <span style={{ color: 'var(--danger)' }}>Bloqueado em “{decision.blockedAt.label}”. Tentaria a alternativa autorizada: {decision.cell.alternatives[0]}.</span>
              ) : (
                <span>Resultado: <HarnessMark provider={decision.cell.provider} size={14} /> {modelLabel(decision.cell.model)} · {EFFORT_LABEL[decision.cell.effort].toLowerCase()}</span>
              )}
            </div>
          </div>
          <div className="hs-pane p-4">
            <h3 className="flex items-center gap-2 hs-h hs-sm"><History size={14} />Versões da política</h3>
            <ol className="mt-2 space-y-2">
              {POLICY_HISTORY.map((h) => (
                <li key={h.version} className="hs-xs">
                  <div className="flex items-center gap-2"><span className="hs-h tabular">v{h.version}</span><span className="text-subtle">{h.at} · {h.who}</span></div>
                  <div className="text-muted">{h.change}</div>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------ Tarefas, Sessões, Prompt Lab, Configurações ------------------------------ */

function TasksSide() {
  const openTab = useStore((s) => s.openTab);
  const project = useActiveProject();
  if (!project) return <NoProject />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="Tarefas e relatórios"><SimTag /></PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {[
          { id: 'T-12', title: 'Conectar QuotaScheduler ao core', state: 'em andamento', tone: 'var(--info)' },
          { id: 'T-11', title: 'Seletor nativo de pasta', state: 'pronta', tone: 'var(--subtle)' },
          { id: 'T-10', title: 'Tokens semânticos de tema', state: 'concluída sem evidência', tone: 'var(--danger)' },
          { id: 'T-09', title: 'Routing Studio v0', state: 'verificada', tone: 'var(--ok)' },
        ].map((t) => (
          <button key={t.id} type="button" className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-hover" onClick={() => openTab({ id: `report:${t.id}`, kind: 'report', title: `Relatório ${t.id}` })}>
            <FileText size={14} className="mt-0.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate hs-sm">{t.title}</span>
              <span className="hs-xs" style={{ color: t.tone }}>{t.id} · {t.state}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SessionsSide() {
  const pin = useStore((s) => s.pinSession);
  const toast = useStore((s) => s.toast);
  const list = useWarmList();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="Sessões e Warm Chats"><SimTag /></PaneHeader>
      {list.length === 0 ? (
        <p className="px-3 hs-sm text-muted">Nenhuma sessão ainda. Envie algo no Dispatcher em modo Direto ou Orquestrador.</p>
      ) : (
        <WarmSessionsList
          onPick={(w) => (w.live && w.sessionId ? pin(w.sessionId) : toast(w.unsuitable ? `Não reaproveitar: ${w.unsuitable}` : 'Para retomar, escolha a sessão em "Nova sessão ▸ Retomar" no Dispatcher. Retomar sessões reais chega na v0.2.'))}
        />
      )}
      <div className="space-y-1 border-t border-line px-3 py-2 hs-xs text-subtle">
        <div>O Orquestrador vê esta mesma lista (hs_peers_status). O desempate por cache fica desligado até a calibração.</div>
        <div>Nenhuma mensagem é enviada para manter o cache quente.</div>
      </div>
    </div>
  );
}

function Unavailable({ title, phase, body }: { title: string; phase: string; body: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title={title} />
      <div className="px-3 hs-sm">
        <span className="hs-badge" style={{ background: 'var(--hover)', color: 'var(--muted)' }}><Clock size={11} />Indisponível nesta fase · {phase}</span>
        <p className="mt-2 text-muted">{body}</p>
      </div>
    </div>
  );
}

function SettingsSide() {
  const direction = useStore((s) => s.direction);
  const setDirection = useStore((s) => s.setDirection);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const quotaDisplay = useStore((s) => s.quotaDisplay);
  const setQuotaDisplay = useStore((s) => s.setQuotaDisplay);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="Configurações" />
      <div className="space-y-4 px-3 hs-sm">
        <fieldset>
          <legend className="hs-xs text-muted">Tema</legend>
          <div className="mt-1 flex gap-1">
            {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
              <button key={t} type="button" className="hs-btn flex-1 justify-center" aria-pressed={theme === t} style={theme === t ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined} onClick={() => setTheme(t)}>
                {t === 'dark' ? 'Escuro' : t === 'light' ? 'Claro' : 'Sistema'}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="hs-xs text-muted">Tema de cores</legend>
          <div className="mt-1 space-y-1">
            {THEMES.map((t) => (
              <button key={t.id} type="button" className="hs-menu-item" data-active={direction === t.id} onClick={() => setDirection(t.id)}>
                <span className="flex shrink-0 overflow-hidden rounded-full border border-line" aria-hidden>
                  {t.swatch.map((c) => <span key={c} className="size-3" style={{ background: c }} />)}
                </span>
                <span className="flex-1"><span className="block">{t.label}</span><span className="hs-xs text-subtle">{t.desc}</span></span>
                {direction === t.id && <Check size={13} className="text-accent" />}
              </button>
            ))}
          </div>
          <p className="mt-1 hs-xs text-subtle">No modo claro, todos usam a base Ice com o acento do tema.</p>
        </fieldset>
        <fieldset>
          <legend className="hs-xs text-muted">Círculos de cota</legend>
          <div className="mt-1 flex gap-1">
            {([['compact', 'Só círculos'], ['expanded', 'Com percentual']] as [QuotaDisplay, string][]).map(([id, label]) => (
              <button key={id} type="button" className="hs-btn flex-1 justify-center" aria-pressed={quotaDisplay === id} style={quotaDisplay === id ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined} onClick={() => setQuotaDisplay(id)}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 hs-xs text-subtle">Ficam ao lado da marca, no topo. Quando um painel do harness está visível no Agent Dock, a cota passa para o cabeçalho desse painel.</p>
        </fieldset>
        <fieldset>
          <legend className="hs-xs text-muted">Gemini Dock</legend>
          <p className="mt-1 hs-xs text-muted">Encaixe da janela do Gemini ao lado do app. <span className="text-subtle">Indisponível nesta fase · v0.2.</span> Nunca será apresentado como consumo zero garantido.</p>
        </fieldset>
      </div>
    </div>
  );
}

export function SideBar() {
  const activity = useStore((s) => s.layout.activity);
  const messages = useStore((s) => s.messages[s.activeProjectId ?? 'none'] ?? EMPTY_MESSAGES);
  const project = useActiveProject();
  const content = (() => {
    switch (activity) {
      case 'explorer':
        return <ExplorerSide />;
      case 'radar':
        return <InsightsSide />;
      case 'routing':
        return <RoutingSide />;
      case 'tasks':
        return <TasksSide />;
      case 'sessions':
        return <SessionsSide />;
      case 'settings':
        return <SettingsSide />;
      case 'promptlab':
        return <Unavailable title="Prompt Lab" phase="v0.2" body="Conversas somente leitura com os 3 CLIs para elaborar prompts, com botão para promover ao Dispatcher. Nada aqui consome cota nesta fase." />;
      case 'dispatcher':
        return (
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader title="Conversas" />
            <div className="px-3 hs-sm text-muted">
              {project ? (
                <>
                  <div className="text-fg">{project.name}</div>
                  <div className="hs-xs">{messages.length} mensagens nesta conversa</div>
                </>
              ) : (
                'Sem projeto: só o modo Zero-Cota está disponível.'
              )}
            </div>
          </div>
        );
    }
  })();
  return <div className="flex h-full min-h-0 flex-col bg-surface">{content}</div>;
}

/* ------------------------------ Diff e relatório ------------------------------ */

export function DiffTab({ path }: { path: string }) {
  const change = GIT_CHANGES.find((c) => c.path === path);
  const left = ['  const server = await startServer({', '    ...options,', '    onError(err) {'];
  const right = ['  const services = createProductionServices(paths);', '  const server = await startServer({', '    ...options,', '    quotaScheduler: services.quota,', '    onError(err) {'];
  return (
    <div className="flex h-full flex-col bg-surface-2">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2 hs-sm">
        <GitBranch size={14} className="text-muted" />
        <span className="hs-code">{path}</span>
        {change && <span className="hs-xs tabular text-ok">+{change.add}</span>}
        {change && <span className="hs-xs tabular" style={{ color: 'var(--danger)' }}>−{change.del}</span>}
        <span className="flex-1" />
        <SimTag label="Diff simulado" />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 overflow-auto hs-code" style={{ fontSize: 13, background: 'var(--ed-bg)' }}>
        <pre className="m-0 border-r border-line p-3">{left.map((l) => <div key={l}>{l}</div>)}</pre>
        <pre className="m-0 p-3">
          {right.map((l) => (
            <div key={l} style={/createProduction|quotaScheduler/.test(l) ? { background: 'var(--ok-soft)' } : undefined}>{l}</div>
          ))}
        </pre>
      </div>
    </div>
  );
}

export function ReportTab({ id }: { id: string }) {
  return (
    <div className="h-full overflow-y-auto bg-surface-2 p-6">
      <div className="mx-auto" style={{ maxWidth: 760 }}>
        <div className="flex items-center gap-2"><h1 className="hs-h" style={{ fontSize: 18 }}>Relatório {id}</h1><SimTag /></div>
        <p className="mt-1 hs-sm text-muted">Gerado por report.build, vinculado ao SHA testado.</p>
        <dl className="mt-4 divide-y divide-line border-y border-line hs-sm">
          {[
            ['Arquivos alterados', '2 (+24 −3)'],
            ['Não rastreados', '1 · quota-wiring.test.ts'],
            ['Testes pulados', '0'],
            ['verify-bundle', '452 / 452 · 9c41e07 · árvore limpa'],
            ['Agentes', 'Codex (implementação), Claude Code (testes)'],
          ].map(([k, v]) => (
            <div key={k} className="flex py-2"><dt className="w-48 text-muted">{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
        <div className="mt-4 flex items-center gap-2 hs-xs text-muted"><AlertTriangle size={13} className="text-warn" />Resumo do agente limitado a ~120 tokens; riscos sempre aparecem por completo.</div>
        <button type="button" className="hs-btn mt-4" disabled title="Disponível quando o editor externo estiver integrado (tauri-plugin-opener)"><ExternalLink size={14} />Abrir no VS Code</button>
      </div>
    </div>
  );
}

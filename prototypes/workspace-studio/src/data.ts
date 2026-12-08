/**
 * TODOS os dados deste arquivo são SIMULADOS para o protótipo.
 * Nomes de modelos, planos e regras de cobrança espelham o catálogo e o guard reais
 * (packages/protocol/src/routing.default.yaml, packages/core/src/billing/*),
 * mas cotas, sessões, eventos e respostas são fictícios.
 */

export type ProviderId = 'codex' | 'antigravity' | 'claude';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh';
export type DispatchMode = 'direct' | 'orchestrator' | 'zero';

export const PROVIDERS: Record<
  ProviderId,
  { label: string; mark: string; plan: string; transport: string; colorVar: string }
> = {
  codex: {
    label: 'Codex',
    mark: 'CX',
    plan: 'codex:plus',
    transport: 'codex app-server',
    colorVar: 'var(--h-codex)',
  },
  antigravity: {
    label: 'Antigravity',
    mark: 'AG',
    plan: 'antigravity:pro',
    transport: 'agy acp',
    colorVar: 'var(--h-agy)',
  },
  claude: {
    label: 'Claude Code',
    mark: 'CC',
    plan: 'claude:pro',
    transport: 'claude stream-json',
    colorVar: 'var(--h-claude)',
  },
};

export const PROVIDER_ORDER: ProviderId[] = ['codex', 'claude', 'antigravity'];

export type Availability =
  | { kind: 'ok' }
  | { kind: 'confirm'; reason: string }
  | { kind: 'warn'; reason: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'unverified'; reason: string };

export interface ModelOption {
  id: string;
  provider: ProviderId;
  label: string;
  efforts: Effort[];
  defaultEffort: Effort;
  availability: Availability;
  note?: string;
}

export const MODELS: ModelOption[] = [
  {
    id: 'gpt-6.1-terra',
    provider: 'codex',
    label: 'gpt-6.1-terra',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'high',
    availability: { kind: 'ok' },
    note: 'Preferido para implementação N2',
  },
  {
    id: 'gpt-6.2-sol',
    provider: 'codex',
    label: 'gpt-6.2-sol',
    efforts: ['medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    availability: { kind: 'ok' },
  },
  {
    id: 'gpt-6.2-astra',
    provider: 'codex',
    label: 'gpt-6.2-astra',
    efforts: ['high'],
    defaultEffort: 'high',
    availability: {
      kind: 'confirm',
      reason:
        'O modelo informa serviceTier "priority" por padrão. Confirme o nível de serviço antes de enviar: o envio nunca troca de modelo sozinho.',
    },
  },
  {
    id: 'gpt-6-luna',
    provider: 'codex',
    label: 'gpt-6-luna',
    efforts: ['low'],
    defaultEffort: 'low',
    availability: {
      kind: 'unverified',
      reason: 'Não apareceu no model/list da M0. Fica oculto do despacho até ser confirmado.',
    },
  },
  {
    id: 'claude-haiku-5-5',
    provider: 'claude',
    label: 'Haiku 5.5',
    efforts: ['low', 'medium', 'high'],
    defaultEffort: 'medium',
    availability: { kind: 'ok' },
  },
  {
    id: 'claude-sonnet-5-5',
    provider: 'claude',
    label: 'Sonnet 5.5',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    availability: { kind: 'ok' },
  },
  {
    id: 'claude-opus-5-5',
    provider: 'claude',
    label: 'Opus 5.5',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    availability: {
      kind: 'warn',
      reason: 'Janela de 5 h com 34% restante. Opus consome a janela mais rápido.',
    },
  },
  {
    id: 'claude-fable-5-2',
    provider: 'claude',
    label: 'Fable 5.2',
    efforts: ['medium'],
    defaultEffort: 'medium',
    availability: {
      kind: 'blocked',
      reason:
        'Bloqueado pelo guard de cobrança: no plano Pro, Fable cobra usage credits sem pedir consentimento (allow_additional_billing = false).',
    },
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'antigravity',
    label: 'gemini-4-hydrogen',
    efforts: ['low', 'medium', 'high'],
    defaultEffort: 'medium',
    availability: {
      kind: 'warn',
      reason: 'Cota do Antigravity indisponível: última leitura válida há 2 h 14 min.',
    },
  },
  {
    id: 'gemini-4-neon',
    provider: 'antigravity',
    label: 'gemini-4-neon',
    efforts: ['medium', 'high'],
    defaultEffort: 'medium',
    availability: {
      kind: 'warn',
      reason: 'Cota do Antigravity indisponível: última leitura válida há 2 h 14 min.',
    },
  },
  {
    id: 'partner-3p',
    provider: 'antigravity',
    label: 'Modelos parceiros (3P)',
    efforts: ['medium'],
    defaultEffort: 'medium',
    availability: {
      kind: 'blocked',
      reason:
        'Clientes agy acp próprios recebem apenas modelos Gemini. Modelos parceiros ficam restritos às IDEs licenciadas.',
    },
  },
];

export const EFFORT_LABEL: Record<Effort, string> = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
  xhigh: 'Muito alto',
};

export interface Project {
  id: string;
  name: string;
  path: string;
  git: { branch: string; worktree: string; ahead: number } | null;
  lastOpened: string;
}

export const KNOWN_PROJECTS: Project[] = [
  {
    id: 'p-hs',
    name: 'Harness Studio',
    path: 'C:\\Users\\PrgLu\\Projetos\\Harness Studio',
    git: { branch: 'v0.1/mvp', worktree: 'principal', ahead: 0 },
    lastOpened: 'hoje, 16:02',
  },
  {
    id: 'p-port',
    name: 'Portfólio Pessoal',
    path: 'C:\\Users\\PrgLu\\Projetos\\Portfólio Pessoal',
    git: null,
    lastOpened: 'ontem, 21:40',
  },
  {
    id: 'p-fin',
    name: 'api-financas',
    path: 'C:\\Users\\PrgLu\\Projetos\\api-financas',
    git: { branch: 'main', worktree: 'principal', ahead: 2 },
    lastOpened: '3 dez, 10:15',
  },
];

/** Pastas que o seletor nativo simulado oferece. */
export const PICKER_FOLDERS = [
  { name: 'Harness Studio', path: 'C:\\Users\\PrgLu\\Projetos\\Harness Studio', projectId: 'p-hs' },
  { name: 'Portfólio Pessoal', path: 'C:\\Users\\PrgLu\\Projetos\\Portfólio Pessoal', projectId: 'p-port' },
  { name: 'api-financas', path: 'C:\\Users\\PrgLu\\Projetos\\api-financas', projectId: 'p-fin' },
  { name: 'Sem permissão', path: 'C:\\Windows\\System32\\config', projectId: null },
];

export interface FileNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  children?: FileNode[];
}

const f = (path: string): FileNode => ({ name: path.split('/').pop() as string, path, kind: 'file' });
const d = (path: string, children: FileNode[]): FileNode => ({
  name: path.split('/').pop() as string,
  path,
  kind: 'dir',
  children,
});

export const FILE_TREE: FileNode[] = [
  d('apps', [
    d('apps/desktop', [
      d('apps/desktop/src', [
        f('apps/desktop/src/App.tsx'),
        d('apps/desktop/src/views', [f('apps/desktop/src/views/overview/QuotaCard.tsx')]),
      ]),
      d('apps/desktop/src-tauri', [f('apps/desktop/src-tauri/src/lib.rs')]),
    ]),
  ]),
  d('docs', [
    d('docs/spec', [f('docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md')]),
    f('docs/releases/v0.1.md'),
  ]),
  d('packages', [
    d('packages/core', [
      d('packages/core/src', [
        f('packages/core/src/main.ts'),
        d('packages/core/src/telemetry', [f('packages/core/src/telemetry/quota/scheduler.ts')]),
      ]),
    ]),
    d('packages/protocol', [f('packages/protocol/src/routing.default.yaml')]),
  ]),
  f('package.json'),
  f('README.md'),
];

export const FILE_CONTENT: Record<string, string> = {
  'packages/core/src/main.ts': `import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type RpcServerHandle, type StartServerOptions, startServer } from './rpc/server.js';

export interface CoreMainOptions extends StartServerOptions {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  installSignalHandlers?: boolean;
}

/**
 * Boots the @hs/core daemon on the configured named pipe.
 * Diagnóstico v0.1: nenhum QuotaScheduler é criado aqui, então
 * quota.refresh devolve só o que já está no SQLite (vazio na instalação real).
 */
export async function runCoreMain(options: CoreMainOptions = {}): Promise<RpcServerHandle> {
  const writeOut = options.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = options.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const server = await startServer({
    ...options,
    onError(err) {
      writeErr(\`[harness-core] \${err.message}\\n\`);
      options.onError?.(err);
    },
  });
  writeOut(\`\${JSON.stringify({ event: 'ready', pipePath: server.pipePath })}\\n\`);
  return server;
}
`,
  'packages/core/src/telemetry/quota/scheduler.ts': `export class QuotaScheduler {
  constructor(private readonly deps: QuotaSchedulerDeps) {}

  /** Lê as 3 fontes sem turno de modelo e persiste em quota_snapshots. */
  async refresh(provider?: ProviderId): Promise<QuotaWindow[]> {
    const targets = provider ? [provider] : this.deps.providers;
    const results = await Promise.allSettled(targets.map((p) => this.readOne(p)));
    return this.persistAndEmit(results);
  }
}
`,
  'apps/desktop/src/App.tsx': `export function DesktopShell() {
  const activeView = useUiStore((s) => s.activeView);
  // v0.1: uma visão por vez, trocada pelo menu lateral.
  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100">
      <Sidebar />
      <main className="flex-1 overflow-auto">{renderActiveView()}</main>
    </div>
  );
}
`,
  'apps/desktop/src/views/overview/QuotaCard.tsx': `export function QuotaCard({ window }: QuotaCardProps) {
  // Estado "Indisponível" nunca vira 0%: mostra a última leitura válida e o motivo.
  if (window.state === 'unavailable') {
    return <UnavailableQuota lastValid={window.lastValid} reason={window.reason} />;
  }
  return <ObservedQuota remaining={window.remainingFraction} resetsAt={window.resetsAt} />;
}
`,
  'apps/desktop/src-tauri/src/lib.rs': `pub fn run() {
    tauri::Builder::default()
        // v0.1: sem tauri-plugin-dialog e sem tauri-plugin-opener.
        .invoke_handler(tauri::generate_handler![
            commands::core_status,
            commands::core_call,
            fs::fs_list_files,
            fs::fs_search_files,
            fs::fs_read_file,
            fs::fs_watch_project,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Harness Studio");
}
`,
  'packages/protocol/src/routing.default.yaml': `version: 1
allowed_providers: [codex, antigravity, claude]
plans: { codex: "codex:plus", antigravity: "antigravity:pro", claude: "claude:pro" }
preference: [codex, claude, antigravity]
orchestrator: { provider: claude, model: claude-opus-5-5, effort: medium, mode: copilot }
classes:
  N1:  { codex: {model: gpt-6.1-terra, effort: low}, claude: {model: claude-haiku-5-5, effort: medium} }
  N2:  { codex: {model: gpt-6.1-terra, effort: high}, claude: {model: claude-sonnet-5-5, effort: medium} }
  N3:  { codex: {model: gpt-6.2-sol, effort: high}, claude: {model: claude-opus-5-5, effort: medium} }
`,
  'docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md': `# Harness Studio — Relatório Mestre Consolidado (v3)

## 1. Visão do Produto

Harness Studio é um app desktop open source (BYO-CLI) que atua como plano de
controle local para quem opera até três assinaturas: Antigravity, Codex e Claude Code.

- Harnesses nativos preservados.
- Comunicação governada entre assinaturas.
- Observabilidade honesta.
- Zero cobrança extra automática.
`,
  'docs/releases/v0.1.md': `# Harness Studio v0.1.0 — Notas de Release

> Status: candidata ao Gate v0.1 — reprovada na avaliação do Product Owner (2026-12-07).

- cold start mediano: 707,8 ms
- RAM privada da árvore: 234,86 MiB
`,
  'package.json': `{
  "name": "harness-studio",
  "private": true,
  "packageManager": "pnpm@12.26.0",
  "scripts": {
    "test": "vitest run",
    "typecheck": "pnpm -r typecheck"
  }
}
`,
  'README.md': `# Harness Studio

IDE local de agentes para quem usa Codex, Antigravity e Claude Code ao mesmo tempo.
Cada modelo roda dentro do seu CLI oficial, sem modificação.
`,
};

export type ChangeKind = 'M' | 'A' | 'D' | 'U';
export const GIT_CHANGES: {
  path: string;
  kind: ChangeKind;
  add: number;
  del: number;
  agent: ProviderId | 'human';
}[] = [
  { path: 'packages/core/src/main.ts', kind: 'M', add: 18, del: 2, agent: 'codex' },
  { path: 'packages/core/src/telemetry/quota/scheduler.ts', kind: 'M', add: 6, del: 1, agent: 'codex' },
  { path: 'packages/core/test/quota-wiring.test.ts', kind: 'U', add: 74, del: 0, agent: 'claude' },
  { path: 'docs/releases/v0.1.md', kind: 'M', add: 3, del: 1, agent: 'human' },
];

export type QuotaState = 'observed' | 'unavailable' | 'not_applicable';
export interface QuotaWindowView {
  label: string;
  remaining: number | null;
  resetsAt: string | null;
}
export interface QuotaView {
  provider: ProviderId;
  state: QuotaState;
  readAt: string;
  ageLabel: string;
  source: string;
  windows: QuotaWindowView[];
  reason?: string;
  lastValid?: { remaining: number; at: string };
}

export const QUOTAS: QuotaView[] = [
  {
    provider: 'codex',
    state: 'observed',
    readAt: '16:18',
    ageLabel: 'há 2 min',
    source: 'codex app-server · account/rateLimits (sem turno)',
    windows: [
      { label: 'Janela 5 h', remaining: 62, resetsAt: '17:40' },
      { label: 'Semana', remaining: 81, resetsAt: 'seg., 09:00' },
    ],
  },
  {
    provider: 'claude',
    state: 'observed',
    readAt: '16:14',
    ageLabel: 'há 6 min',
    source: 'claude /usage sem turno + statusLine passivo',
    windows: [
      { label: 'Janela 5 h', remaining: 34, resetsAt: '18:10' },
      { label: 'Semana', remaining: 58, resetsAt: 'qui., 14:00' },
    ],
  },
  {
    provider: 'antigravity',
    state: 'unavailable',
    readAt: '16:19',
    ageLabel: 'tentativa há 1 min',
    source: 'agy -p "/usage" (sem turno)',
    windows: [
      { label: 'Janela 5 h', remaining: null, resetsAt: null },
      { label: 'Semana', remaining: null, resetsAt: null },
    ],
    reason: 'agy -p "/usage" excedeu o tempo limite de 20 s. Nenhum valor novo foi gravado.',
    lastValid: { remaining: 41, at: '14:05' },
  },
];

export interface ZeroAnswer {
  id: string;
  question: string;
  title: string;
  rows: { label: string; value: string; tone?: 'ok' | 'warn' | 'danger' }[];
  sources: string[];
  asOf: string;
  note?: string;
}

export const ZERO_ANSWERS: ZeroAnswer[] = [
  {
    id: 'quota',
    question: 'Quanto tenho disponível?',
    title: 'Cotas observadas',
    rows: [
      { label: 'Codex · 5 h', value: '62% · renova 17:40', tone: 'ok' },
      { label: 'Claude Code · 5 h', value: '34% · renova 18:10', tone: 'warn' },
      { label: 'Antigravity', value: 'Indisponível · última válida 41% às 14:05', tone: 'danger' },
    ],
    sources: ['quota_snapshots', 'codex app-server', 'claude /usage'],
    asOf: '16:20',
  },
  {
    id: 'changes',
    question: 'O que mudou?',
    title: '4 arquivos alterados no worktree principal',
    rows: [
      { label: 'packages/core/src/main.ts', value: 'M · +18 −2 · Codex' },
      { label: 'scheduler.ts', value: 'M · +6 −1 · Codex' },
      { label: 'quota-wiring.test.ts', value: 'novo, não rastreado · Claude Code', tone: 'warn' },
      { label: 'docs/releases/v0.1.md', value: 'M · +3 −1 · você' },
    ],
    sources: ['git status', 'git diff --numstat'],
    asOf: '16:20',
  },
  {
    id: 'validated',
    question: 'O que foi validado?',
    title: 'Último verify-bundle',
    rows: [
      { label: 'Vitest', value: '444 / 444 aprovados', tone: 'ok' },
      { label: 'cargo test', value: '35 / 35 aprovados', tone: 'ok' },
      { label: 'Vinculado a', value: '73b5154 · árvore limpa' },
    ],
    sources: ['verification_runs', 'JUnit'],
    asOf: '16:01',
    note: 'O worktree mudou depois desta execução: o resultado está desatualizado para as alterações atuais.',
  },
  {
    id: 'spec',
    question: 'O que falta na Spec?',
    title: '3 pendências registradas',
    rows: [
      { label: 'Radar de cotas com leitura real', value: 'pendente', tone: 'warn' },
      { label: 'Abrir pasta pelo seletor nativo', value: 'pendente', tone: 'warn' },
      { label: 'Tema claro em toda a interface', value: 'marcado sem evidência', tone: 'danger' },
    ],
    sources: ['docs/spec', 'tasks', 'verification_runs'],
    asOf: '16:20',
  },
];

/* ---------------- Sessões e eventos (simulados) ---------------- */

export type SessionRole = 'direto' | 'coordenador' | 'análise' | 'implementação' | 'testes' | 'revisão';
export type SessionState =
  | 'iniciando'
  | 'executando'
  | 'aguardando aprovação'
  | 'bloqueada'
  | 'interrompida'
  | 'concluída'
  | 'falhou';

export type SessionEvent =
  | { t: string; kind: 'status'; text: string }
  | { t: string; kind: 'model'; requested: string; effective: string }
  | { t: string; kind: 'output'; text: string }
  | { t: string; kind: 'tool'; name: string; arg: string; result: string; ok: boolean }
  | { t: string; kind: 'file'; path: string; add: number; del: number; change: 'proposta' | 'aplicada' }
  | { t: string; kind: 'approval'; id: string; text: string; detail: string }
  | { t: string; kind: 'verify'; text: string; ok: boolean }
  | { t: string; kind: 'usage'; input: number; output: number; cached: number }
  | { t: string; kind: 'error'; text: string };

export interface SessionScriptStep {
  delay: number;
  event: SessionEvent;
  state?: SessionState;
}

export function directScript(model: string, effective: string): SessionScriptStep[] {
  return [
    { delay: 300, state: 'iniciando', event: { t: '', kind: 'status', text: 'Sessão criada em modo somente leitura no worktree principal' } },
    { delay: 700, state: 'executando', event: { t: '', kind: 'model', requested: model, effective } },
    { delay: 900, event: { t: '', kind: 'output', text: 'Vou localizar onde o servidor do core é iniciado e quem cria o agendador de cotas.' } },
    { delay: 900, event: { t: '', kind: 'tool', name: 'Read', arg: 'packages/core/src/main.ts', result: '69 linhas lidas', ok: true } },
    { delay: 900, event: { t: '', kind: 'tool', name: 'Grep', arg: '"new QuotaScheduler"', result: '9 ocorrências, todas em scheduler.test.ts', ok: true } },
    { delay: 1000, event: { t: '', kind: 'output', text: 'O QuotaScheduler só é instanciado nos testes. startServer recebe quotaScheduler como opção, mas runCoreMain nunca passa essa opção.' } },
    { delay: 700, event: { t: '', kind: 'usage', input: 18240, output: 1312, cached: 12800 } },
    { delay: 400, state: 'concluída', event: { t: '', kind: 'status', text: 'Turno concluído. Nenhum arquivo foi alterado.' } },
  ];
}

export function workerScript(role: SessionRole): SessionScriptStep[] {
  if (role === 'análise') {
    return [
      { delay: 400, state: 'executando', event: { t: '', kind: 'model', requested: 'gpt-6.1-terra · low', effective: 'gpt-6.1-terra' } },
      { delay: 900, event: { t: '', kind: 'tool', name: 'read_file', arg: 'packages/core/src/rpc/server.ts', result: '542 linhas', ok: true } },
      { delay: 900, event: { t: '', kind: 'tool', name: 'search', arg: 'quotaScheduler', result: '4 ocorrências', ok: true } },
      { delay: 900, event: { t: '', kind: 'output', text: 'Cadeia mapeada: main.ts → startServer → methods(onQuotaRefresh). Falta uma raiz de composição que crie os leitores reais.' } },
      { delay: 500, event: { t: '', kind: 'usage', input: 22110, output: 940, cached: 0 } },
      { delay: 300, state: 'concluída', event: { t: '', kind: 'status', text: 'Análise entregue ao coordenador pela cápsula de handoff (1.980 caracteres).' } },
    ];
  }
  if (role === 'implementação') {
    return [
      { delay: 500, state: 'executando', event: { t: '', kind: 'model', requested: 'gpt-6.1-terra · high', effective: 'gpt-6.1-terra' } },
      { delay: 800, event: { t: '', kind: 'status', text: 'Lock de escritor único obtido em wt/quota-wiring' } },
      { delay: 1000, event: { t: '', kind: 'tool', name: 'read_file', arg: 'packages/core/src/main.ts', result: '69 linhas', ok: true } },
      { delay: 1000, event: { t: '', kind: 'file', path: 'packages/core/src/main.ts', add: 18, del: 2, change: 'proposta' } },
      {
        delay: 600,
        state: 'aguardando aprovação',
        event: {
          t: '',
          kind: 'approval',
          id: 'ap-1',
          text: 'Aplicar patch em packages/core/src/main.ts',
          detail: '+18 −2 · cria createProductionServices() e inicia o QuotaScheduler',
        },
      },
    ];
  }
  if (role === 'testes') {
    return [
      { delay: 400, state: 'bloqueada', event: { t: '', kind: 'status', text: 'Aguardando a etapa "Implementar" liberar o worktree (1 escritor por worktree)' } },
    ];
  }
  return [
    { delay: 400, state: 'iniciando', event: { t: '', kind: 'status', text: 'Fila: depende de "Testes de integração"' } },
  ];
}

export const APPROVAL_FOLLOWUP: SessionScriptStep[] = [
  { delay: 500, state: 'executando', event: { t: '', kind: 'file', path: 'packages/core/src/main.ts', add: 18, del: 2, change: 'aplicada' } },
  { delay: 1100, event: { t: '', kind: 'verify', text: 'verify-bundle escopado: 452 / 452 testes · vinculado a 9c41e07', ok: true } },
  { delay: 500, event: { t: '', kind: 'usage', input: 30422, output: 2210, cached: 18000 } },
  { delay: 300, state: 'concluída', event: { t: '', kind: 'status', text: 'Etapa concluída. Lock do worktree liberado.' } },
];

export type PlanStepState = 'concluída' | 'executando' | 'aguardando aprovação' | 'na fila' | 'bloqueada';
export interface PlanStep {
  id: string;
  title: string;
  role: SessionRole;
  provider: ProviderId;
  model: string;
  effort: Effort;
  deps: string[];
  state: PlanStepState;
  reason: string[];
  sessionKey?: string;
  excluded?: string;
}

export const ORCHESTRATION_PLAN: PlanStep[] = [
  {
    id: 's1',
    title: 'Planejar e dividir',
    role: 'coordenador',
    provider: 'claude',
    model: 'claude-opus-5-5',
    effort: 'medium',
    deps: [],
    state: 'concluída',
    reason: ['Coordenador escolhido por você no compositor'],
  },
  {
    id: 's2',
    title: 'Mapear a cadeia de cotas',
    role: 'análise',
    provider: 'codex',
    model: 'gpt-6.1-terra',
    effort: 'low',
    deps: ['s1'],
    state: 'executando',
    reason: [
      'Pronta: dependência "Planejar" concluída',
      'Permissão: Codex na allowlist do projeto, leitura somente',
      'Cota: Codex 5 h em 62%, acima do piso de 20%',
      'Adequação: análise N1 → preferido gpt-6.1-terra · baixo',
    ],
    excluded: 'Antigravity descartado: cota sem leitura válida há 2 h (política exige cota observada)',
    sessionKey: 'w-analysis',
  },
  {
    id: 's3',
    title: 'Implementar a raiz de composição',
    role: 'implementação',
    provider: 'codex',
    model: 'gpt-6.1-terra',
    effort: 'high',
    deps: ['s2'],
    state: 'aguardando aprovação',
    reason: [
      'Pronta: análise entregue',
      'Permissão: escritor único livre em wt/quota-wiring',
      'Cota: Codex 5 h em 62%',
      'Adequação: implementação N2 → gpt-6.1-terra · alto',
      'Escrita exige aprovação humana (Gate de escrita v0.3)',
    ],
    sessionKey: 'w-impl',
  },
  {
    id: 's4',
    title: 'Testes de integração',
    role: 'testes',
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    deps: ['s3'],
    state: 'bloqueada',
    reason: [
      'Bloqueada: o worktree tem um escritor ativo',
      'Adequação: testes N2 → Sonnet 5.5 · médio',
    ],
    sessionKey: 'w-tests',
  },
  {
    id: 's5',
    title: 'Revisão independente',
    role: 'revisão',
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'high',
    deps: ['s4'],
    state: 'na fila',
    reason: [
      'Regra: revisor em harness diferente do implementador (Codex → Claude Code)',
      'Sempre em sessão nova, mesmo com cache quente',
    ],
  },
];

/* ---------------- Routing Studio (simulado) ---------------- */

export const TASK_ROLES = ['Planejamento', 'Análise', 'Pesquisa', 'Implementação', 'Testes', 'Revisão'] as const;
export type TaskRole = (typeof TASK_ROLES)[number];
export const CLASSES = ['N1', 'N2', 'N3'] as const;
export type TaskClass = (typeof CLASSES)[number];

export interface RouteCell {
  provider: ProviderId;
  model: string;
  effort: Effort;
  alternatives: string[];
}

export const ROUTE_MATRIX: Record<TaskRole, Record<TaskClass, RouteCell>> = {
  Planejamento: {
    N1: { provider: 'claude', model: 'claude-haiku-5-5', effort: 'medium', alternatives: ['gpt-6.1-terra · low'] },
    N2: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', alternatives: ['gpt-6.2-sol · medium'] },
    N3: { provider: 'claude', model: 'claude-opus-5-5', effort: 'medium', alternatives: ['gpt-6.2-sol · high'] },
  },
  Análise: {
    N1: { provider: 'codex', model: 'gpt-6.1-terra', effort: 'low', alternatives: ['gemini-4-hydrogen · low', 'Haiku 5.5 · medium'] },
    N2: { provider: 'codex', model: 'gpt-6.1-terra', effort: 'medium', alternatives: ['Sonnet 5.5 · medium'] },
    N3: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'high', alternatives: ['Opus 5.5 · medium'] },
  },
  Pesquisa: {
    N1: { provider: 'antigravity', model: 'gemini-4-hydrogen', effort: 'low', alternatives: ['Haiku 5.5 · low'] },
    N2: { provider: 'antigravity', model: 'gemini-4-hydrogen', effort: 'medium', alternatives: ['gpt-6.1-terra · medium'] },
    N3: { provider: 'antigravity', model: 'gemini-4-neon', effort: 'medium', alternatives: ['gpt-6.2-sol · medium'] },
  },
  Implementação: {
    N1: { provider: 'codex', model: 'gpt-6.1-terra', effort: 'medium', alternatives: ['Sonnet 5.5 · low'] },
    N2: { provider: 'codex', model: 'gpt-6.1-terra', effort: 'high', alternatives: ['Sonnet 5.5 · medium'] },
    N3: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'high', alternatives: ['Opus 5.5 · medium'] },
  },
  Testes: {
    N1: { provider: 'claude', model: 'claude-haiku-5-5', effort: 'medium', alternatives: ['gpt-6.1-terra · low'] },
    N2: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', alternatives: ['gpt-6.1-terra · medium'] },
    N3: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'high', alternatives: ['gpt-6.2-sol · medium'] },
  },
  Revisão: {
    N1: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'low', alternatives: ['gpt-6.1-terra · medium'] },
    N2: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'high', alternatives: ['gpt-6.2-sol · medium'] },
    N3: { provider: 'claude', model: 'claude-opus-5-5', effort: 'medium', alternatives: ['gpt-6.2-sol · high'] },
  },
};

export const POLICY_HISTORY = [
  { version: 5, at: 'hoje, 15:48', who: 'você', change: 'Revisão independente passa a exigir harness diferente' },
  { version: 4, at: 'hoje, 11:02', who: 'você', change: 'Piso de cota para delegação: 15% → 20%' },
  { version: 3, at: 'ontem, 19:30', who: 'você', change: 'Antigravity liberado só para Pesquisa e Análise' },
  { version: 2, at: '5 dez, 22:10', who: 'você', change: 'Coordenador: Opus 5.5 · médio, modo Copiloto' },
  { version: 1, at: '4 dez, 18:00', who: 'padrão', change: 'Política inicial (spec v3 §3.2)' },
];

export function modelLabel(id: string): string {
  return MODELS.find((m) => m.id === id)?.label ?? id;
}

/* ---------------- Iteração 2: contexto e insights (simulados) ---------------- */

/** Janela de contexto por harness. SIMULADO: no produto vem de `capabilities` (M0). */
export const CONTEXT_WINDOW: Record<ProviderId, number> = {
  codex: 272_000,
  claude: 200_000,
  antigravity: 1_000_000,
};

export type ContextLevel = 'confortável' | 'atenção' | 'próximo do limite' | 'crítico';
export function contextLevel(pct: number): ContextLevel {
  if (pct >= 90) return 'crítico';
  if (pct >= 80) return 'próximo do limite';
  if (pct >= 60) return 'atenção';
  return 'confortável';
}
export function contextColor(level: ContextLevel): string {
  switch (level) {
    case 'confortável':
      return 'var(--ok)';
    case 'atenção':
      return 'var(--warn)';
    case 'próximo do limite':
      return 'color-mix(in srgb, var(--warn) 40%, var(--danger))';
    case 'crítico':
      return 'var(--danger)';
  }
}
export function quotaTone(remaining: number | null): string {
  if (remaining === null) return 'var(--subtle)';
  if (remaining < 20) return 'var(--danger)';
  if (remaining < 40) return 'var(--warn)';
  return 'var(--ok)';
}
export const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace('.', ',')} mil` : `${n}`);
export const fmtUsd = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;

/** Projeção simples de esgotamento da janela de 5 h (consumo médio da última hora). SIMULADO. */
export const QUOTA_PACE: Record<ProviderId, { perHour: number | null; exhaustAt: string | null }> = {
  codex: { perHour: 14, exhaustAt: null },
  claude: { perHour: 21, exhaustAt: '17:52' },
  antigravity: { perHour: null, exhaustAt: null },
};

export type Period = 'hoje' | '7d' | '30d';

export const INSIGHTS: Record<
  Period,
  {
    spend: number;
    spendDelta: number;
    savings: number;
    savingsPct: number;
    zeroAnswers: number;
    zeroTokensAvoided: number;
    verifiedRate: number;
    verifiedDelta: number;
    spark: { spend: number[]; savings: number[]; zero: number[]; verified: number[] };
  }
> = {
  hoje: {
    spend: 6.84, spendDelta: -12, savings: 4.11, savingsPct: 38, zeroAnswers: 23, zeroTokensAvoided: 186_000, verifiedRate: 86, verifiedDelta: 4,
    spark: { spend: [0.4, 0.9, 1.3, 0.6, 1.8, 1.1, 0.7], savings: [0.2, 0.5, 0.9, 0.4, 1.0, 0.7, 0.4], zero: [2, 4, 3, 5, 3, 4, 2], verified: [80, 82, 81, 85, 84, 86, 86] },
  },
  '7d': {
    spend: 41.2, spendDelta: -18, savings: 27.9, savingsPct: 40, zeroAnswers: 148, zeroTokensAvoided: 1_210_000, verifiedRate: 83, verifiedDelta: 6,
    spark: { spend: [7.1, 5.4, 6.9, 4.2, 6.8, 3.9, 6.9], savings: [3.2, 3.9, 4.4, 3.1, 5.0, 3.6, 4.7], zero: [18, 22, 25, 16, 27, 19, 21], verified: [74, 77, 79, 80, 81, 83, 83] },
  },
  '30d': {
    spend: 162.5, spendDelta: -9, savings: 98.3, savingsPct: 38, zeroAnswers: 591, zeroTokensAvoided: 4_870_000, verifiedRate: 79, verifiedDelta: 11,
    spark: { spend: [38, 44, 41, 39.5], savings: [19, 24, 27, 28.3], zero: [120, 141, 162, 168], verified: [68, 72, 77, 79] },
  },
};

/** Custo equivalente de API por dia e harness (US$, últimos 7 dias). SIMULADO. */
export const DAILY_SPEND: { day: string; codex: number; claude: number; antigravity: number }[] = [
  { day: 'qua', codex: 2.9, claude: 3.4, antigravity: 0.8 },
  { day: 'qui', codex: 2.1, claude: 2.6, antigravity: 0.7 },
  { day: 'sex', codex: 3.0, claude: 3.1, antigravity: 0.8 },
  { day: 'sáb', codex: 1.4, claude: 2.2, antigravity: 0.6 },
  { day: 'dom', codex: 2.8, claude: 3.2, antigravity: 0.8 },
  { day: 'seg', codex: 1.5, claude: 1.9, antigravity: 0.5 },
  { day: 'ter', codex: 2.6, claude: 3.6, antigravity: 0.7 },
];

export const LAST_TASK = {
  title: 'Ligar o QuotaScheduler na raiz de composição',
  finishedAt: '16:07',
  duration: '38 min',
  routedCost: 1.92,
  manualCost: 3.71,
  steps: [
    { label: 'Planejamento', provider: 'claude' as ProviderId, model: 'claude-opus-5-5', tokens: 38_400, cost: 0.62 },
    { label: 'Análise', provider: 'codex' as ProviderId, model: 'gpt-6.1-terra', tokens: 61_200, cost: 0.31 },
    { label: 'Implementação', provider: 'codex' as ProviderId, model: 'gpt-6.2-sol', tokens: 88_900, cost: 0.58 },
    { label: 'Testes', provider: 'claude' as ProviderId, model: 'claude-haiku-5-5', tokens: 41_000, cost: 0.12 },
    { label: 'Revisão', provider: 'claude' as ProviderId, model: 'claude-sonnet-5-5', tokens: 29_800, cost: 0.29 },
  ],
};

/** Mesma classe de tarefa (N2, 12 amostras): roteada pela política × enviada manualmente ao modelo preferido. SIMULADO. */
export const ROUTED_VS_MANUAL: { metric: string; routed: number; manual: number; unit: string; better: 'lower' | 'higher' }[] = [
  { metric: 'Custo equivalente', routed: 1.84, manual: 3.52, unit: 'US$', better: 'lower' },
  { metric: 'Tokens por tarefa', routed: 252, manual: 471, unit: 'mil', better: 'lower' },
  { metric: 'Tempo até verificado', routed: 36, manual: 49, unit: 'min', better: 'lower' },
  { metric: 'Reaberturas', routed: 0.2, manual: 0.6, unit: 'por tarefa', better: 'lower' },
];

export const SAVINGS_SOURCES: { label: string; value: number; detail: string }[] = [
  { label: 'Roteamento por classe', value: 17.4, detail: 'modelo adequado em vez do mais caro' },
  { label: 'Scripts N0 (sem LLM)', value: 5.2, detail: '64 execuções de verify, lint e testes' },
  { label: 'Respostas Zero-Cota', value: 3.6, detail: '148 perguntas respondidas localmente' },
  { label: 'Cache de sessão', value: 1.7, detail: 'reaproveitamento de sessões quentes' },
];

export const MODEL_USAGE: { model: string; provider: ProviderId; share: number; turns: number }[] = [
  { model: 'claude-sonnet-5-5', provider: 'claude', share: 31, turns: 212 },
  { model: 'gpt-6.1-terra', provider: 'codex', share: 26, turns: 178 },
  { model: 'claude-opus-5-5', provider: 'claude', share: 14, turns: 96 },
  { model: 'gpt-6.2-sol', provider: 'codex', share: 12, turns: 81 },
  { model: 'claude-haiku-5-5', provider: 'claude', share: 9, turns: 63 },
  { model: 'gemini-4-hydrogen', provider: 'antigravity', share: 8, turns: 55 },
];

export const TASK_FLOW = { verified: 18, unverified: 3, running: 4, blocked: 2 };

export const APP_HEALTH: { label: string; value: string; target: string; ok: boolean; hint: string }[] = [
  { label: 'Primeiro dado útil', value: '0,94 s', target: 'meta a definir', ok: true, hint: 'medido após a 1ª cota observada (correção D-05)' },
  { label: 'RAM privada (sem sessões)', value: '241 MiB', target: '≤ 270 MiB', ok: true, hint: 'árvore completa: UI + core' },
  { label: 'dispatch.preview p95', value: '38 ms', target: '< 100 ms', ok: true, hint: 'prévia local, 0 tokens' },
  { label: 'Leituras de cota ok', value: '46 de 48', target: '≥ 95%', ok: true, hint: '2 falhas: agy /usage tempo limite' },
  { label: 'Eventos de sessão/s (pico)', value: '120', target: 'lista virtualizada', ok: true, hint: '< 200 nós no DOM' },
  { label: 'Verificação desatualizada', value: '1 tarefa', target: '0', ok: false, hint: 'worktree mudou após o verify' },
];

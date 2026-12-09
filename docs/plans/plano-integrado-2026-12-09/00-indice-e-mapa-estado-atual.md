# Harness Studio — Plano Integrado de Continuidade, Inteligência, Armazenamento e Experiência (2026-12-09)

- **Status:** Proposta de planejamento para revisão independente e aprovação do PO (**sem implementação de runtime**, **sem limpeza de dados do usuário**, **Gate v0.1-R permanece aberto**).
- **Base verificada no repositório:** branch `v0.1-r/stabilize`, commit `89e46c3aef01708150c56722621a855198d90551` (979 testes JS + 75 testes Rust registrados no handoff; Gate v0.1-R ainda pendente de revisão visual + E2E no app empacotado + assinatura do PO).
- **Branch de planejamento:** `plan/neon-integrated-continuity-2026-12-09` (worktree isolada).
- **Escopo coberto:** Decisões de produto **DP-C01 a DP-C09**, incluindo [Decisões de Produto](../../plans/Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md), [Brief de Continuidade por Cota](../../plans/Continuidade-por-Cota-brief-2026-12-09.md) e [Política de Armazenamento, Memória e Retenção](../../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md).

---

## 1. Índice do Pacote de Planejamento

### ADRs Complementares Propostas (`docs/adr/`)
| ADR | Título | Complementa / Reconcilia |
|---|---|---|
| [ADR-0025](../../adr/0025-registro-operacional-projecoes-e-retencao.md) | Registro Operacional Unificado, Projeções de Contexto e Retenção Baseada em Evidência | ADR-0009, ADR-0010, ADR-0018, ADR-0023 |
| [ADR-0026](../../adr/0026-continuidade-entre-harnesses-e-fila-de-cota.md) | Continuidade por Cota, Fila Persistente e Transferência Entre Harnesses | ADR-0019, ADR-0021, ADR-0024 |
| [ADR-0027](../../adr/0027-inteligencia-de-modelos-custos-e-catalogo-atualizavel.md) | Inteligência de Modelos, Semântica Financeira e Catálogo Atualizável Imutável | ADR-0006, ADR-0008, ADR-0023 |
| [ADR-0028](../../adr/0028-onboarding-guiado-e-extensibilidade-de-provedores.md) | Onboarding Guiado de Assinaturas e Extensibilidade de Provedores | ADR-0001, ADR-0005, ADR-0011, ADR-0024 |

### Documentos de Especificação e Execução (`docs/plans/plano-integrado-2026-12-09/`)
| Documento | Entregáveis Cobertos | Conteúdo Principal |
|---|---|---|
| `00-indice-e-mapa-estado-atual.md` *(este arquivo)* | #1 (Mapa do Estado Atual), Auditoria de Skills, Caminho Crítico | Estado real no `89e46c3`, parecer sobre as skills originais, recomendação arquitetural e rastreabilidade das 20 perguntas |
| [01-arquitetura-estados-e-adaptadores.md](./01-arquitetura-estados-e-adaptadores.md) | #3 (Modelo de Estados e Eventos) + #4 (Matriz de Adaptadores) | Máquinas de estado, fencing/single-writer, cenários de corrida, matriz real Codex/Antigravity/Claude (docs vs. M0) |
| [02-contratos-e-migracoes.md](./02-contratos-e-migracoes.md) | #5 (Contratos e Migrações `004`–`007`) | Schemas `@hs/protocol`, SQLite `004`–`007`, reconciliação `TaskCheckpoint` × `HandoffCapsule v2`, 4 walkthroughs concretos |
| [03-recomendacao-custos-e-catalogo.md](./03-recomendacao-custos-e-catalogo.md) | #9 (Recomendação, Custos e Catálogo) | Perfis versionados, elegibilidade × adequação × recomendação, semântica financeira, snapshots imutáveis, atualizador seguro |
| [04-armazenamento-memoria-e-retencao.md](./04-armazenamento-memoria-e-retencao.md) | #10 (Recursos e Retenção — DP-C09) | 4 dimensões separadas, fórmula de atribuição sem dupla contagem, grafo de proteção, defaults propostos, arquivamento com journal, SQLite/WAL, pressão de disco, 14 testes |
| [05-fluxos-ux-e-acessibilidade.md](./05-fluxos-ux-e-acessibilidade.md) | #6 (Fluxos de UX e Acessibilidade) | Onboarding guiado, Zero-Cota/Tasks, pausa/espera/transferência, Routing Studio Simples/Detalhado, Configurações → Armazenamento, 4+ provedores, pt-BR/en/es, a11y |
| [06-plano-executavel-sol.md](./06-plano-executavel-sol.md) | #7 (Plano Incremental Executável pelo Sol) | Tarefas TDD pequenas nos módulos A–F, caminho crítico, corte v0.2 leitura × v0.3 escrita, rollback, matriz de aceite e estimativas pós-decomposição |
| [07-pacote-revisao-independente.md](./07-pacote-revisao-independente.md) | #8 (Revisao independente) | Checklist tecnico para revisao de identidade, concorrencia, recuperacao, armazenamento e custos; decisoes de produto vigentes no registro 08. |

---

## 2. Recomendação Arquitetural Executiva e Caminho Crítico

A arquitetura proposta organiza **DP-C01 a DP-C09** sobre uma **única espinha dorsal de verdade operacional no `harness-core`** — evitando sistemas paralelos de plano, memória, continuidade ou retenção:

1. **Unidade central:** `Task` → `PlanVersion` → `PlanStep` → `TaskAttempt` (vinculado a `runs` + `sessions`) → `TaskCheckpoint` (estado durável completo) + `ArtifactRef` (artefatos físicos rastreados no catálogo de armazenamento).
2. **Três projeções determinísticas do mesmo registro** (DP-C03 / ADR-0025):
   - **Projeção Usuário (Zero-Cota / Tasks):** status da fase, etapa atual, pendências com evidência, tentativas, último checkpoint e consumo de armazenamento — **sempre determinística**, com `asOf` e fonte, **zero LLM oculto**.
   - **Projeção Agente Sucessor (`HandoffCapsule v2` + recuperação sob demanda):** pacote compacto de entrada dentro do orçamento de contexto (≤ 2.500 chars padrão / configurável por perfil), com ponteiros verificados por `sha256` para recuperação progressiva via `harness-bridge` (`hs_artifact_fetch` escopado à tarefa/checkpoint).
   - **Projeção Auditoria/Relatório (`report.build` / `verify.bundle`):** evidência íntegra ligada a `(projectId, baseSha, headSha, treeStateHash)` e referências de prova imutáveis.
3. **Continuidade e fila acopladas ao `ProviderContext` e ao `decideRoute`** (DP-C01, DP-C02, DP-C04 / ADR-0026):
   - Toda decisão de roteamento e continuidade passa por um único pipeline: **elegibilidade operacional (`ProviderContext` + cobertura + `allow_additional_billing=false` + cotas) → adequação de modelo (perfil curado + evidência observada) → afinidade de continuidade/Warm Chat (desempate #5)**.
   - Quando a cota esgota no Antigravity (ou qualquer harness), o core **interrompe/encerra com prova de parada**, gera `TaskCheckpoint`, e decide conforme política do projeto/usuário: **transferir com consentimento explícito** para Codex/Claude (com prévia de destino, acesso e checkpoint) **ou** **enfileirar em `waiting_quota_reset`** (revalidando após `resetsAt`, nunca disparando turno automaticamente só porque o relógio passou).
4. **Retenção baseada em referência e evidência, não em idade cega** (DP-C09 / ADR-0025):
   - O mesmo catálogo de artefatos (`storage_artifacts` + `artifact_references`) calcula o inventário reconciliado sem dupla contagem, protege tudo que ancora tarefa ativa, handoff pendente, decisão arquitetural, revisão/relatório recente ou item fixado, e executa **arquivamento reversível com journal transacional** antes de qualquer expiração definitiva.

### Caminho Crítico e Separação de Fases

```mermaid
flowchart LR
  GateR["Gate v0.1-R<br/>(estabilização atual)"] --> ModA["Módulo A (v0.2)<br/>Registro + Projeções +<br/>Inventário/Retenção (004, 007)"]
  ModA --> ModD["Módulo D (v0.2)<br/>Snapshots Imutáveis +<br/>Custos + Catálogo (006)"]
  ModA --> ModE["Módulo E (v0.2)<br/>ProviderContext live +<br/>Onboarding Guiado"]
  ModE --> ModB1["Módulo B1 (v0.2)<br/>Sessões Leitura + Fila +<br/>Transferência Leitura (005)"]
  ModD --> ModC["Módulo C (v0.2)<br/>Perfis de Modelo +<br/>Recomendação + Studio Simples"]
  ModB1 --> GateV02["Gate v0.2<br/>(Leitura multi-harness +<br/>Zero-Cota + Retenção)"]
  GateV02 --> ModB2["Módulo B2 (v0.3)<br/>Worktree Single-Writer +<br/>Fencing + Reconciliação Escrita"]
  ModC --> ModF["Módulo F (v0.2/v0.3)<br/>Registro Extensível de Provedores"]
```

- **Primeiro corte seguro (v0.2 — somente leitura para agentes):** fecha **DP-C03** (registro operacional + projeções determinísticas), **DP-C09** (inventário de armazenamento sem dupla contagem, alertas, limpeza de rebuildáveis e arquivamento reversível com restauração testada), **DP-C06** (snapshots imutáveis de preço/catálogo + atualizador seguro + semântica financeira no Insights), **DP-C07** (onboarding guiado sem custódia de credenciais + descoberta real de `ProviderContext`), **DP-C05** (perfis curados + recomendação explicável + Routing Studio Simples/Detalhado), **DP-C01/C02/C04 em escopo read-only** (pausa por cota, fila persistente com revalidação pós-reset e transferência Antigravity → Codex/Claude para tarefas de leitura/revisão/planejamento).
- **Corte com escrita protegida (v0.3 — pós-Gate v0.2):** libera transferência e retomada com `workspace-write` atrás de worktree isolada, lock single-writer com fencing token, reconciliação de efeito de ferramenta desconhecido pós-crash, bateria `5× kill+resume` nos 3 CLIs e aprovações interativas.

---

## 3. Auditoria das Skills e Ferramentas Originalmente Planejadas

> **Pergunta direta do PO:** confirmar se a recuperação feita em [Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md §2](../../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) está coerente com o que foi acordado originalmente para o Harness Studio (Relatório Mestre v3 §6–§7, Planos v2/v3 e ADR-0010), e ajustar o que fizer mais sentido para executar as novas decisões com eficiência.

### Veredito Geral
**Sim — a auditoria da seção 2 da política de armazenamento está fiel e correta.** Ela recuperou com precisão as aprovações, restrições e descartes que definimos originalmente e separou corretamente **skills de desenvolvimento instaladas no ambiente do autor** (como `frontend-design`, `ui-ux-pro-max`, `impeccable`, `archify`, Superpowers) das **capacidades de runtime do produto**.

Abaixo está a consolidação definitiva de cada ferramenta/skill planejada e **como ela entra na arquitetura integrada de DP-C01..DP-C09 sem criar sistemas paralelos**:

| Skill / Ferramenta Original | Decisão Original (Mestre v3 / Plano v2–v3) | Parecer em 2026-12-09 (alinhado à DP-C09) | Papel na Arquitetura Integrada |
|---|---|---|---|
| **Script Registry + camada N0** (`ADR-0010`) | **Aprovada — Faixa 1** (core do produto) | **Confirmada e expandida com disciplina de escopo** | Hoje há 5 scripts N0 (`verify.bundle`, `report.build`, `routing.apply`, `git.diff-summary`, `spec.status`). Adicionamos **scripts N0 determinísticos para projeção operacional e gestão de recursos** (`storage.audit`, `storage.prune-rebuildable`, `storage.archive-execute`, `storage.restore`, `handoff.build`). Scripts que arquivam/apagam são marcados `mutatesLocalState: true`, exigem confirmação explícita da UI e **nunca** entram no `hs_run_script` somente-leitura exposto a agentes. |
| **Preflight curto (≤ 4.800 chars), Precision Mode (≤ 320 chars só no turno 1) e filtro de saída estilo RTK** | **Aprovada — Faixa 1 (`T2.7`)** | **Confirmada — implementação interna em TypeScript, sem binário RTK externo** | Alimenta diretamente a economia de contexto (dimensão 3 da DP-C09) e protege o prompt cache (sem variar prompt a cada turno). O filtro de saída preserva erro bruto + ponteiro para o log íntegro (`ArtifactRef`), respeitando o princípio de que resumo não substitui prova original. |
| **Caveman (proxy / modo auto)** | **Descartada** (risco de ToS + invalidação de prompt cache) | **Mantida como descartada** | Zero proxy de terceiros. Apenas o princípio de concisão foi absorvido no Precision Mode (turno 1) e no filtro de borda. |
| **`HandoffCapsule` + `harness-bridge` MCP** | **Aprovada — Faixa 1 (`T2.10`)** | **Confirmada e reconciliada com DP-C01/C03/C09** | **Ajuste arquitetural importante:** na v1 o limite rígido de 2.500 chars servia para cápsula simples; com transferência real no meio de uma tarefa (DP-C01) e memória estruturada (DP-C03), separamos **`TaskCheckpoint` durável completo** (no SQLite/artefatos) da **`HandoffCapsule v2` compacta** (≤ 2.500 chars por padrão), com recuperação progressiva de artefatos sob demanda via `harness-bridge` (`hs_artifact_fetch` escopado por `taskId` + `checkpointId` + `sha256`). |
| **AI Memory (`ai-memory`)** | **Aprovada com escopo restrito — Backlog pós-v0.3** (apenas handoffs/ADRs ancorados em `projeto, branch, SHA`) | **Confirmada — nunca autoridade nem dependência obrigatória** | O núcleo de DP-C03 e DP-C09 funciona 100% sobre SQLite + artefatos locais do Harness Studio. Uma integração futura com `ai-memory` funcionará apenas como **espelho/índice auxiliar opcional** de decisões arquiteturais e handoffs, nunca fonte de autoridade de status, cota, custo ou retenção. |
| **CodeGraph + AST/LSP Slicer** | **Faixa 2 — somente após baseline e experimento pareado** (sem corte arbitrário de 30 arquivos; evitar inflar schema MCP) | **Confirmada — permanece fora do caminho crítico de v0.2/v0.3** | Só entra após medição real em tarefas de v0.2/v0.3 mostrando alto custo de exploração de código. Se adotado no futuro, seus índices entram na classe **`rebuildable_index`** do catálogo de armazenamento (DP-C09), descartável e reconstruível com segurança. |
| **Self Learning** | **Aprovada somente em modo de propostas — Backlog pós-v0.3** | **Confirmada — zero escrita autônoma em regras/memória** | Propostas futuras viram PR/diff ou sugestão explícita para scripts N0, regras com escopo de caminho ou skills sob demanda, sujeitas à aprovação humana. |
| **Context Auditor, Repo Map, MCP Mux, Boundary Compact** | **Faixa 2 — experimentos pareados pós-baseline** | **Confirmada — observabilidade primeiro, automação depois** | O inventário de contexto por sessão (dimensão 3 da DP-C09) e o `ContextRing` já nascem na v0.2 como telemetria honesta. Compactação/multiplexação só entram como automação após medição de ganho real sem regressão de qualidade ou cache. |
| **Skills de desenvolvimento do autor** (`frontend-design`, `ui-ux-pro-max`, `impeccable`, `archify`, Superpowers) | Uso no processo de engenharia do repositório (`AGENTS.md`), **não** dependências de runtime do produto | **Confirmada** | Seguem obrigatórias durante design/implementação pelo time/agentes no repo (ex.: `ui-ux-pro-max` + `impeccable` na construção das novas telas de Onboarding, Routing Studio e Armazenamento), sem jamais virar dependência instalada na máquina do usuário final. |

### Conclusão Prática sobre Skills para Eficiência
A combinação mais eficiente para entregar **DP-C01..DP-C09** sem inchar contexto nem quebrar o escopo é:
1. **Maximizar a camada N0 determinística (`@hs/scripts` + `chat-l0`)** — resolve consultas de andamento, próximos passos, bloqueios, armazenamento e relatórios a **0 tokens**.
2. **Entregar `T2.7` (Preflight + Precision Mode + Output Filter) e `T2.10` (`HandoffCapsule v2` + `harness-bridge` com recuperação progressiva)** no escopo já previsto de v0.2 — isso ataca simultaneamente **economia de contexto**, **continuidade entre harnesses** e **preservação de prova original**.
3. **Manter Faixa 2 (CodeGraph, MCP Mux, Repo Map, Context Auditor avançado) e Backlog (`ai-memory`, Self Learning) rigorosamente atrás de métricas reais**, evitando acoplamento prematuro ou "inflação de ferramentas" no prompt dos agentes.

---

## 4. Mapa do Estado Atual no Repositório (`v0.1-r/stabilize` @ `89e46c3`)

### 4.1 Inventário Geral por Camada

| Área | Implementado e Testado (`89e46c3`) | Contrato / Stub / Fixture | Ausente (a planejar e construir) | Evidência Real no Código |
|---|---|---|---|---|
| **Persistência SQLite** | Migrações `001_init.sql`, `002_projects_recent.sql`, `003_provider_contexts.sql`; WAL, `foreign_keys = ON`, `busy_timeout = 5000`; repos `settings`, `projects`, `tasks`, `runs`, `token_ledger`, `quota`, `verification`, `handoffs`, `events`, `capabilities`, `pricing`, `scripts`, `routing_policies`, `provider_contexts` | `runs`, `token_ledger`, `handoffs`, `worktree_locks` criados em `001_init.sql`, ainda sem runtime de sessões ativo | Migrações **`004`–`007`** (planos/etapas versionados, sessões, fila de continuidade, checkpoints duráveis, snapshots imutáveis de catálogo/preço, catálogo físico de armazenamento e retenção); `auto_vacuum = INCREMENTAL`, `wal_autocheckpoint` e `journal_size_limit`; `account_ref`/`generation` em `quota_snapshots` | `packages/core/src/db/sqlite.ts`, `packages/core/src/db/migrations/001_init.sql`, `003_provider_contexts.sql` |
| **Identidade e Contexto de Provedor (`ADR-0024`)** | `ProviderContextsRepo` com HMAC-SHA256 para `accountRef`/`workspaceRef`, `generation`, TTL 5 min, deadline 30 s, revogação de atestações; `authorizeReadOnlyTarget` completo e fail-closed | RPCs e `decideRoute` consomem `ProviderContext`, mas ainda não há adaptadores vivos populando descoberta real | Runners reais de descoberta (`codex`, `antigravity`, `claude`), tratamento explícito de conta pessoal sem `workspaceId`, onboarding guiado (fluxos OAuth/device code/terminal preparado), estado `connected ≠ ready` na UI | `packages/core/src/billing/provider-context.ts`, `packages/core/src/db/repos/provider-contexts.ts` |
| **Telemetria de Cota** | `CodexQuotaReader` (`app-server`), `AntigravityQuotaReader` (`agy /usage` + TTL 5m), `ClaudeQuotaReader` (`/usage`, `rate_limit_event`, `statusLine`), `QuotaScheduler` (polling 60 s + push Codex/Claude), 3 estados (`observed`, `unavailable`, `not_applicable`) + `lastValid` | `QuotaWindowSchema` com `bucket`/`window`/`resetsAt` | Disparo orientado por `resetsAt` com revalidação pós-reset, detecção de sleep/salto de relógio, associação da leitura a `accountRef`/`generation`, leitura estruturada de bucket `3p` no `decideRoute` (bug atual: `routing/decision.ts:172` fixa `gemini` para Antigravity!) | `packages/core/src/telemetry/quota/{scheduler,codex,antigravity,claude}.ts`, `packages/core/src/routing/decision.ts:172` |
| **Roteamento e Dispatcher** | `RoutingService`, `RoutingPolicyV2Schema` (`policyVersion: 2`), `decideRoute`, `listDispatchOptions`, `routing.studio.{get,apply}`, `routing.simulate`, `routing.history`, `dispatch.{options,preview}`; bloqueio de escrita (`write_requires_isolation`) | `DispatcherHost` na UI; modos `guided`/`manual`/`orchestrated` tipados no protocolo | Perfis curados de adequação de modelo, sinal de continuidade/fila no `decideRoute`, fallback de transferência com consentimento, visão Simples × Detalhada no Routing Studio, execução real de turnos read-only (v0.2) e write-protected (v0.3) | `packages/core/src/routing/decision.ts`, `packages/protocol/src/routing-v2.ts`, `packages/core/src/rpc/methods.ts:1040-1156` |
| **Sessões e Agent Dock (`ADR-0018`, `ADR-0021`)** | Contratos `SessionSchema`, `WarmthStateSchema`, `ContextUsageSchema`, UI `AgentDock`, `ContextRing`, `QuotaOrbs` | `sessions.list` e `sessions.resumeCandidates` retornam `[]` honestamente; `003` ocupado por `provider_contexts` | Tabela `sessions` (agora na migração **`004`**), `SessionManager`, adaptadores de sessão (`CodexAppServerAdapter`, `AgyAcpAdapter`/`AgyHeadlessAdapter`, `ClaudeStreamJsonAdapter`), cancelamento/prova de parada, continuidade entre harnesses | `packages/protocol/src/sessions.ts`, `packages/core/src/rpc/methods.ts:554-561`, `apps/desktop/src/workspace/agent-dock/` |
| **Chat Zero-Cota (`chat-l0`) e Relatórios** | `answerChatLayer0` determinístico com 6 intenções (`last_task`, `current_phase`, `pending_tasks`, `last_error`, `quota_status`, `open_report`), `verify.run`, `report.build`, `spec.status`, `tasks.{create,list}` | Sem contagem persistida de respostas Zero-Cota (`insights.operations.zeroCotaAnswers` = `unavailable`, fase `0.2`) | Projeção de planos/etapas/tentativas/checkpoints reais, consultas operacionais ricas ("por que pausou?", "o que mudou desde o último checkpoint?", "o que está ocupando espaço?"), histórico consultável sem LLM oculto | `packages/core/src/chat-l0/answer.ts`, `packages/core/src/insights/metrics.ts:114-123` |
| **Preços, Custos e Insights (`ADR-0023`)** | Seed `PRICE_TABLE_2026_12_01`, `PricingRepo`, `insights.summary` (cota real) + `insights.operations` (`script_runs`) + `perf.snapshot` | `spend`, `savings`, `cacheHitRatio`, `spendByDay`, `lastTask`, `routingComparison`, `cache`, `models` retornam `unavailable('sessions_not_available', '0.2')` | **Lacuna crítica confirmada:** `PricingRepo.upsertRates` (`pricing.ts:118-137`) sobrescreve `price`/`price_table_version`/`source_url` no conflito! Precisa migrar para `catalog_snapshots` imutáveis + vínculo por `snapshot_id`, semântica financeira explícita e atualizador seguro | `packages/core/src/db/repos/pricing.ts:118-137`, `packages/core/src/pricing/seed-2026-12-01.ts`, `packages/core/src/insights/metrics.ts` |
| **Armazenamento, NDJSON e Retenção** | `NdjsonRecorder` com `redact()`, `EventsRepo` append-only, `perf.ndjson`, pastas locais do core | Nenhum contrato de retenção/arquivamento | Índice físico `storage_artifacts`, tabela `artifact_references`, atribuição sem dupla contagem, backpressure/limite em `NdjsonRecorder`, arquivamento reversível com journal, política de retenção configurável, tela Configurações → Armazenamento e memória | `packages/core/src/raw/ndjson-recorder.ts`, `packages/core/src/db/repos/events.ts` |
| **Extensibilidade de Provedores** | 3 provedores oficiais (`codex`, `antigravity`, `claude`), 72 linhas de `CAPABILITY_SEED` (4 runtimes × 18 chaves), 3 círculos de cota no topo | `PROVIDER_IDS = ['codex','antigravity','claude'] as const` fixo em `ids.ts`, `insights.ts`, `methods.ts`, `scheduler.ts` | Registro dinâmico de `ProviderAdapterManifest` com slug validado (`builtin` + futuros), evolução de `InsightsSummary.quota` de objeto fixo de 3 chaves para lista/mapa indexado, comportamento de overflow para 4+ conexões preservando 3 círculos principais | `packages/protocol/src/ids.ts`, `packages/protocol/src/insights.ts`, `packages/core/src/capabilities/seed.ts` |

### 4.2 Mapeamento Direto DP-C01 a DP-C09 → Estado Atual e Documentos-Alvo

| Decisão | Tema | Estado em `89e46c3` | ADRs / Docs que Especificam a Solução |
|---|---|---|---|
| **DP-C01** | Continuidade entre harnesses (Antigravity → Codex/Claude) | **Ausente** (apenas tabelas base `tasks`/`handoffs` em `001` e guarda de `ProviderContext`) | ADR-0026, `01-arquitetura`, `02-contratos`, `05-fluxos-ux`, `06-plano-sol` (Módulo B) |
| **DP-C02** | Fila persistente de espera por reset de cota | **Ausente** (`QuotaScheduler` só faz polling de 60 s, sem fila nem revalidação pós-reset) | ADR-0026, `01-arquitetura`, `02-contratos`, `05-fluxos-ux`, `06-plano-sol` (Módulo B) |
| **DP-C03** | Registro operacional central, 3 projeções e consultas sem LLM | **Parcial** (`tasks`, `verification_runs`, `chat-l0` com 6 intenções simples; faltam planos/etapas/tentativas/checkpoints e projeções) | ADR-0025, `02-contratos`, `05-fluxos-ux`, `06-plano-sol` (Módulo A) |
| **DP-C04** | Modos de continuidade no roteamento + política por projeto/tarefa | **Parcial** (`RoutingPolicyV2Schema` e `decideRoute` existem, mas sem política de continuidade nem pool `3p`) | ADR-0026, `01-arquitetura`, `02-contratos`, `06-plano-sol` (Módulos B e C) |
| **DP-C05** | Recomendação inteligente de modelo + Routing Studio Simples/Detalhado | **Parcial** (`decideRoute` escolhe primeiro candidato disponível por ordem estática; UI de Routing Studio existente sem camada de perfil/adequação nem visão Simples) | ADR-0027, `03-recomendacao-custos`, `05-fluxos-ux`, `06-plano-sol` (Módulo C) |
| **DP-C06** | Atualização segura de catálogo/preços + semântica financeira honesta | **Parcial com bug de mutabilidade** (seed `2026-12-01` existe, mas `upsertRates` sobrescreve histórico; métricas financeiras ainda em stub `0.2`) | ADR-0027, `02-contratos`, `03-recomendacao-custos`, `06-plano-sol` (Módulo D) |
| **DP-C07** | Onboarding guiado de assinaturas sem custódia de credenciais | **Ausente** (bindings gerados `LoginAccount*` no Codex 0.173.0 existem no disco, mas não há serviço de onboarding nem UI guiada) | ADR-0028, `01-arquitetura`, `05-fluxos-ux`, `06-plano-sol` (Módulo E) |
| **DP-C08** | Extensibilidade futura de provedores (Openbot, Grok, Cursor como pesquisa) | **Ausente** (`PROVIDER_IDS` fixo em 3 provedores em protocolo, core e UI) | ADR-0028, `02-contratos`, `05-fluxos-ux`, `06-plano-sol` (Módulo F) |
| **DP-C09** | Visibilidade de recursos (disco/RAM/contexto/cache), retenção por evidência e arquivamento reversível | **Ausente** (`perf.snapshot` expõe só RSS do core; `NdjsonRecorder` grava sem índice/limite; sem política nem UI de armazenamento) | ADR-0025, `02-contratos`, `04-armazenamento-retencao`, `05-fluxos-ux`, `06-plano-sol` (Módulo A) |

---

## 5. Rastreabilidade das 20 Perguntas Obrigatórias do Brief de Planejamento

| # | Pergunta-Chave (`neon-continuity-planning-2026-12-09.md`) | Onde Está Respondida |
|---|---|---|
| 1 | Unidade de trabalho persistente e retomável (`Task` × `PlanVersion` × `PlanStep` × `TaskAttempt` × `TaskCheckpoint`) | ADR-0025 §Decisão, `01-arquitetura` §1, `02-contratos` §1–§2 |
| 2 | Detecção confiável de parada por cota vs. erro transitório/cancelamento/falha de ferramenta | ADR-0026 §Classificação, `01-arquitetura` §2 e §5 |
| 3 | O que entra no checkpoint para retomada fiel e reconciliação com `HandoffCapsule v1` (2.500 chars) | ADR-0025 §Checkpoint × Cápsula, `02-contratos` §3 e §5 |
| 4 | Garantia de ausência de dupla escrita e tratamento de efeito desconhecido de ferramenta | ADR-0026 §Single-Writer e Reconciliação, `01-arquitetura` §3–§4, `02-contratos` §5.1 |
| 5 | Separação de cota/identidade por conta/assinatura, troca de conta e invalidation | ADR-0026 §Identidade, ADR-0028 §Descoberta, `01-arquitetura` §4–§5 |
| 6 | Regra de espera por reset (`5h` + semanal) sobrevivendo a restart/sleep sem prometer execução com HS fechado | ADR-0026 §Fila Persistente, `01-arquitetura` §2.2 e §4 |
| 7 | Integração com `decideRoute`, `ProviderContext`, Warm Chat e modo orquestrado sem substituição silenciosa | ADR-0026 §Roteamento, `03-recomendacao-custos` §1–§2 |
| 8 | Tratamento de espera nativa do harness sem corrida contra fila do HS | ADR-0026 §Anti-Corrida Nativa, `01-arquitetura` §4.3 e §5 |
| 9 | Escopo v0.2 somente-leitura vs. v0.3 escrita protegida | Este doc §2, `06-plano-sol` §1–§2 |
| 10 | Contabilização de tokens, custo equivalente e evidências em tarefas com múltiplas tentativas/harnesses | `03-recomendacao-custos` §3, `02-contratos` §2 (migração `005`–`006`) |
| 11 | Recomendação de modelo: perfis versionados, critérios, confiança e evolução com dados reais | ADR-0027 §Perfis, `03-recomendacao-custos` §1–§2 |
| 12 | Métricas financeiras honestas (tokens, API eq., créditos, cobrança real, rateio opcional) | ADR-0027 §Semântica Financeira, `03-recomendacao-custos` §3 |
| 13 | Atualização segura de catálogo/preços (fontes, periodicidade, validação, snapshots imutáveis, offline) | ADR-0027 §Catálogo, `03-recomendacao-custos` §4, `02-contratos` §2 (`006`) |
| 14 | Onboarding guiado de assinaturas sem custódia de credenciais e reconciliação com ADR-0005 | ADR-0028 §Onboarding, `01-arquitetura` §5, `05-fluxos-ux` §1 |
| 15 | Registro operacional respondendo usuário (Zero-Cota), sucessor e auditoria sem LLM oculto | ADR-0025 §Projeções, `02-contratos` §3, `05-fluxos-ux` §2 |
| 16 | Contratos de adaptador/UI/banco suportando novos provedores sem reescrever o núcleo | ADR-0028 §Extensibilidade, `02-contratos` §1–§2, `05-fluxos-ux` §6 |
| 17 | Atribuição de bytes por projeto/sessão/categoria reconciliada com o total físico sem dupla contagem | ADR-0025 §Inventário, `04-armazenamento-retencao` §2 |
| 18 | Referências de proteção (ativa, handoff, decisão, revisão/relatório, fixado) e reabertura/fixação concorrente | ADR-0025 §Grafo de Proteção, `04-armazenamento-retencao` §4 e §6 |
| 19 | Arquivamento/expiração/restauração atômicos, crash-safe e seguros contra disco cheio/WAL/VACUUM | ADR-0025 §Ciclo de Retenção, `04-armazenamento-retencao` §6–§7 |
| 20 | Separação disco × RAM × contexto × cache na arquitetura e UI, com limites e defaults justificáveis | ADR-0025 §4 Dimensões, `04-armazenamento-retencao` §1 e §5, `05-fluxos-ux` §5 |

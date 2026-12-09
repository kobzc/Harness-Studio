# 01 — Arquitetura de Estados, Eventos, Fencing e Matriz de Adaptadores

- **Escopo:** Entregáveis #3 (Modelo de estados e eventos) e #4 (Matriz de adaptadores/fontes) do planejamento integrado (`DP-C01`..`DP-C09`).
- **ADRs vinculadas:** [ADR-0025](../../adr/0025-registro-operacional-projecoes-e-retencao.md), [ADR-0026](../../adr/0026-continuidade-entre-harnesses-e-fila-de-cota.md), [ADR-0028](../../adr/0028-onboarding-guiado-e-extensibilidade-de-provedores.md).

---

## 1. Modelo de Entidades Operacionais e Fronteiras de Autoridade

```mermaid
erDiagram
  PROJECT ||--o{ TASK : owns
  TASK ||--o{ PLAN_VERSION : has
  PLAN_VERSION ||--o{ PLAN_STEP : contains
  TASK ||--o{ TASK_ATTEMPT : executes
  SESSION ||--o{ TASK_ATTEMPT : hosts
  TASK_ATTEMPT ||--o| TASK_CHECKPOINT : emits
  TASK_CHECKPOINT ||--o{ CONTINUITY_QUEUE : schedules
  TASK_CHECKPOINT ||--o{ TRANSFER_RECORD : grounds
  STORAGE_ARTIFACT ||--o{ ARTIFACT_REFERENCE : protected_by
  TASK_CHECKPOINT ||--o{ ARTIFACT_REFERENCE : references
```

### Convenção de Identificadores e Invariantes de Propriedade
- **IDs imutáveis:** ULID em todas as entidades novas (`plan_ver_`, `step_`, `att_`, `chk_`, `queue_`, `xfer_`, `art_`, `retop_`, `cat_`) para ordenação cronológica sem depender de relógio distribuído.
- **Unidade de autoridade:** o `harness-core` é o **único** gravador do SQLite e do grafo de artefatos. Nenhum agente, MCP externo ou UI altera status de etapa, cobertura ou retenção diretamente.
- **Fronteira de identidade (`ADR-0024` + `ADR-0028`):** toda tentativa (`TaskAttempt`), entrada de fila (`ContinuityQueue`) e transferência (`TransferRecord`) carrega `(providerId, accountRef, workspaceRef, providerGeneration)`. Se `ProviderContextsRepo.current(provider)` trocar de `generation` ou expirar, qualquer lançamento automático é bloqueado imediatamente (`blocked_account_changed` ou `coverage_unverified`).

---

## 2. Máquinas de Estado

### 2.1 Ciclo de Vida da Tarefa (`tasks.status`) com Continuidade e Reconciliação

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> ready : "plano validado"
  ready --> running : "attempt iniciado (fencing_token++)"

  running --> completed_verified : "evidencia valida + verificacao OK"
  running --> stopping_predecessor : "cota esgotada / erro / cancelamento"

  stopping_predecessor --> reconciliation_required : "tool_call aberta OU tree_state_hash divergiu"
  stopping_predecessor --> paused_quota : "stop_proof confirmado + causa=quota"
  stopping_predecessor --> paused_error : "stop_proof confirmado + erro nao-cota"
  stopping_predecessor --> paused_user : "stop_proof confirmado + cancelamento usuario"

  reconciliation_required --> paused_user : "usuario aceita/reverte worktree + checkpoint gerado"
  reconciliation_required --> cancelled : "usuario descarta tarefa"

  paused_quota --> waiting_quota_reset : "politica wait_for_reset / escolha usuario"
  paused_quota --> transfer_proposed : "politica propose_transfer / decideRoute encontra alvo"
  paused_quota --> transferring : "allow_preauthorized_read_transfer (v0.2 read-only)"
  paused_quota --> cancelled : "usuario cancela"

  waiting_quota_reset --> revalidating_quota : "resetsAt+jitter OU wake_detected OU refresh manual"
  waiting_quota_reset --> transfer_proposed : "usuario decide transferir durante espera"
  waiting_quota_reset --> blocked_account_changed : "provider_context generation mudou"
  waiting_quota_reset --> cancelled : "usuario cancela"

  revalidating_quota --> waiting_quota_reset : "janela 5h ou 7d ainda abaixo do piso"
  revalidating_quota --> ready_to_resume : "cota OK + politica notify_and_confirm"
  revalidating_quota --> running : "cota OK + auto_resume_read_only + mesma geracao"
  revalidating_quota --> blocked_account_changed : "conta/plano mudou na revalidacao"

  ready_to_resume --> running : "usuario confirma retomada"
  ready_to_resume --> cancelled : "usuario cancela"

  transfer_proposed --> transferring : "usuario aprova previa de transferencia"
  transfer_proposed --> waiting_quota_reset : "usuario prefere aguardar reset"
  transfer_proposed --> cancelled : "usuario cancela"

  transferring --> running : "revalidacao em tempo de lancamento OK + HandoffCapsule v2 entregue"
  transferring --> paused_quota : "alvo perdeu cota/elegibilidade no lancamento"
  transferring --> blocked_account_changed : "conta destino mudou"

  paused_error --> ready : "usuario ajusta/reenta"
  paused_user --> running : "usuario retoma"
  blocked_account_changed --> paused_user : "usuario confirma nova conta ou cancela"
```

### 2.2 Ciclo de Vida da Fila de Continuidade (`continuity_queue.status`)

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> revalidating : "timer resetsAt+jitter / wake / manual"
  waiting --> cancelled : "usuario cancela OU tarefa transferida"
  waiting --> expired_needs_review : "now > expires_at (apos restart longo)"

  revalidating --> waiting : "ainda bloqueado por 5h ou 7d (atualiza next_revalidate_at)"
  revalidating --> ready_to_confirm : "cota suficiente + notify_and_confirm"
  revalidating --> dispatched : "cota suficiente + auto_resume_read_only + mesma geracao"
  revalidating --> blocked_account_changed : "accountRef/generation divergiu"
  revalidating --> blocked_policy : "cobertura/billing/projeto revogado"

  ready_to_confirm --> dispatched : "usuario confirma retomada"
  ready_to_confirm --> waiting : "cota caiu novamente antes da confirmacao"
  ready_to_confirm --> cancelled : "usuario descarta"

  blocked_account_changed --> cancelled : "usuario descarta"
  blocked_account_changed --> ready_to_confirm : "usuario reautoriza explicitamente na nova conta"
```

### 2.3 Ciclo de Vida de Artefatos e Retenção (`storage_artifacts.storage_state`)

```mermaid
stateDiagram-v2
  [*] --> active
  active --> archiving : "revalidacao de protecao OK + journal iniciado"
  archiving --> archived : "pacote comprimido + sha256 verificado + original removido"
  archiving --> active : "falha/crash antes do commit (rollback seguro)"

  archived --> restoring : "usuario solicita restauracao"
  restoring --> active : "descompressao + sha256 verificado"
  restoring --> archived : "falha de disco/checksum (arquivo intacto)"

  active --> expiring : "politica explicita de expiracao OU acao confirmada"
  archived --> expiring : "politica explicita de expiracao OU acao confirmada"
  expiring --> expired_pointer : "corpo removido; ponteiro+sha256+motivo preservados no SQLite"

  active --> deleted : "exclusivo para rebuildable_cache / rebuildable_index"
```

---

## 3. Taxonomia de Eventos Operacionais (`events.type`)

Todos os eventos seguem o envelope já existente em `events` (`event_id`, `ts`, `project_id`, `task_id`, `run_id`, `turn_id`, `provider`, `origin`, `type`, `causation_id`, `depth`, `payload_json`, `raw_ref`) e são gravados em transação com as tabelas de estado:

| Domínio | Eventos | Origem (`origin`) | Efeito Operacional |
|---|---|---|---|
| **Plano & Etapas** | `plan.version.created`, `plan.step.started`, `plan.step.verified_done`, `plan.step.claimed_done_unverified`, `plan.step.blocked` | `core` / `user` | Atualiza projeção de status sem LLM |
| **Tentativa & Parada** | `attempt.started`, `attempt.stop_requested`, `attempt.stop_proven`, `attempt.late_event_ignored`, `attempt.finished` | `core` / `adapter` | Garante ordem causal e fencing monotônico |
| **Checkpoint & Reconciliação** | `checkpoint.created`, `reconciliation.required`, `reconciliation.resolved` | `core` / `user` | Bloqueia/libera retomada quando efeito é desconhecido |
| **Continuidade & Fila** | `continuity.quota_exhausted`, `continuity.queue.enqueued`, `continuity.queue.revalidating`, `continuity.queue.ready`, `continuity.queue.blocked`, `continuity.transfer.proposed`, `continuity.transfer.approved`, `continuity.transfer.launched`, `continuity.transfer.aborted` | `core` / `user` | Governa espera por reset e handoff entre harnesses |
| **Onboarding & Identidade** | `provider.onboarding.started`, `provider.onboarding.cancelled`, `provider.onboarding.completed`, `provider.context.generation_changed` | `core` / `adapter` | Invalida fila/atestações quando conta ou plano muda |
| **Catálogo & Custos** | `catalog.sync.started`, `catalog.sync.succeeded`, `catalog.sync.failed`, `catalog.snapshot.activated`, `catalog.snapshot.rolled_back`, `billing.overage_anomaly_detected` | `core` / `user` | Auditoria de tarifas imutáveis e anomalias de cobrança |
| **Armazenamento & Retenção** | `storage.audit.completed`, `storage.budget.threshold_crossed`, `storage.archive.started`, `storage.archive.completed`, `storage.archive.rolled_back`, `storage.restore.completed`, `storage.expire.completed`, `storage.disk_pressure.enospc` | `core` / `user` | Rastreabilidade completa de cada byte movido/expirado |

---

## 4. Ownership, Fencing e Matriz de Cenários de Corrida

### 4.1 Mecanismo de Fencing e Single-Writer
- Cada `task` mantém `current_fencing_token INTEGER NOT NULL DEFAULT 0`.
- Ao iniciar uma `TaskAttempt`, o core executa `BEGIN IMMEDIATE`, incrementa `current_fencing_token` para `F`, grava `task_attempts.fencing_token = F` e — se `permission_profile = 'workspace-write'` (v0.3) — adquire/atualiza `worktree_locks(worktree_path, task_id, writer_run_id, fencing_token = F, pid, heartbeat_at, ttl_s)`.
- **Regra de descarte seguro:** qualquer atualização tardia vinda de um adaptador cujo `fencing_token < task.current_fencing_token` **não** pode mutar `plan_steps`, `task_checkpoints` ou `tasks.status`; é gravada apenas como `attempt.late_event_ignored`.
- **Leitores vs. Escritores:**
  - `read-only` (v0.2): múltiplos leitores simultâneos permitidos no mesmo repositório, mas apenas **uma** tentativa ativa por `task_id` por vez (uma tarefa não roda em paralelo consigo mesma).
  - `workspace-write` (v0.3): estritamente **um** escritor por `worktree_path`, isolado do checkout principal do usuário.

### 4.2 Cenários de Corrida e Recuperação

| # | Cenário de Corrida / Falha | Comportamento Exigido do `harness-core` | Invariante Preservada |
|---|---|---|---|
| **R1** | **Cancelamento pelo usuário concorrente com disparo de timer de `resetsAt`** | Transação `BEGIN IMMEDIATE` verifica `continuity_queue.status = 'waiting'`. Quem vence a transação vence o estado: se `cancelled` foi gravado 1 ms antes, o timer aborta sem chamar o adaptador; se `revalidating` já iniciou, `cancel` marca `cancel_requested = 1` e o pós-revalidação descarta o despacho. | Zero execução fantasma após cancelamento |
| **R2** | **Predecessor escreve ou emite evento após timeout de interrupção** | Enquanto não há `predecessor_stop_proof` (confirmação RPC + término do processo/job Windows), o core não libera o lock nem inicia sucessor. Se o processo for encerrado forçadamente (`taskkill /T /F`), o core compara `tree_state_hash_after` com o último hash seguro: qualquer mudança força `reconciliation_required`. | Zero dupla escrita |
| **R3** | **Espera/retry nativo do CLI competindo com fila do HS** | Assim que o stream ou erro confirmar exaustão de janela (`rate_limit_event` com `utilization >= 1` / `overageStatus: 'rejected'`, erro de cota Codex/Antigravity), o adaptador envia sinal de interrupção imediato (`turn/interrupt`, `session/cancel`, `control_request` interrupt) em vez de deixar o CLI dormindo em retry silencioso. | Autoridade única da fila no HS |
| **R4** | **Crash do HS ou do CLI no meio de `tool_call` com efeito desconhecido** | No restart do core, um *recovery sweep* localiza `task_attempts` ainda em `running` ou `stopping_predecessor`, verifica se o PID ainda existe (encerra se órfão gerenciado pelo HS), detecta `tool_call` sem `tool_result` ou divergência de `tree_state_hash`, e move a tarefa para `reconciliation_required` (nunca retoma automaticamente). | Nunca mascarar efeito colateral incerto |
| **R5** | **Hibernação / sleep do Windows durante `waiting_quota_reset`** | Um heartbeat leve detecta salto de relógio monotônico vs. relógio de parede (`|deltaWall - deltaMono| > 30s`). Ao acordar (ou ao reabrir o app), o `ContinuityScheduler` **não** dispara turno imediatamente: entra em `revalidating_quota`, relê `ProviderContext` + cota real (`5h` e `7d`) e só avança se a leitura fresca confirmar elegibilidade. | `resetsAt` nunca substitui leitura real |
| **R6** | **Troca de conta no CLI externo durante espera na fila** | Revalidação executa descoberta de `ProviderContext` antes de lançar. Se `accountRef` ou `generation` diferir de `continuity_queue.expected_account_ref`, o item vai para `blocked_account_changed` e a tarefa pausa aguardando confirmação do usuário. | Zero mistura de cota/dados entre contas |
| **R7** | **Usuário reabre ou fixa tarefa entre dry-run e execução de retenção** | A prévia de retenção gera um plano com `candidate_artifact_ids`, mas `retention.execute` reavalia `artifact_references` dentro de `BEGIN IMMEDIATE` antes de mover cada arquivo para `archiving`. Itens que ganharam proteção no intervalo são marcados `skipped_now_protected` e preservados intactos. | Zero perda de artefato recém-protegido |
| **R8** | **Crash do HS no meio do arquivamento de um arquivo NDJSON** | Cada operação escreve em `retention_operations` + `retention_operation_items`: (1) gera `.gz.tmp`, (2) calcula `sha256` e `fsync`, (3) renomeia atomicamente para `.gz`, (4) atualiza SQLite para `archived`, (5) só então remove o original. Se o crash ocorrer antes do passo 4, no restart o recovery apaga o `.gz.tmp` e mantém o original `active`; se ocorrer entre 4 e 5, o recovery valida o `.gz` e completa a remoção do original. | Arquivamento crash-safe e reversível |

---

## 5. Matriz de Adaptadores e Fontes (Verificado em M0 vs. Docs/Bindings vs. Lacunas)

> **Regra de honestidade técnica:** cada capacidade abaixo separa explicitamente o que já foi **provado empiricamente em M0 (2026-12-04)** do que existe apenas em **documentação oficial ou bindings gerados** e exige validação controlada em v0.2/v0.3.

### 5.1 Matriz Comparativa dos Três Provedores Oficiais

| Dimensão | OpenAI Codex (`codex-appserver 0.173.0`) | Google Antigravity (`agy-headless 1.5.23` / `agy-acp 1.5.24`) | Anthropic Claude Code (`claude-streamjson 2.1.334`) |
|---|---|---|---|
| **Canal de runtime** | **M0:** JSONL stdio (`codex app-server`), `omitJsonrpc: true`. | **M0:** `agy acp --stdio --sandbox` (preferencial para sessões/MCP/approvals) e `agy -p ... --output-format stream-json\|json` (headless / `/usage` / `/credits`). | **M0:** `claude -p --output-format stream-json --input-format stream-json`. |
| **Onboarding guiado (sem custódia)** | **Binding gerado `0.173.0` (não testado ao vivo em M0):** `account/login/start` (`{ type: "chatgpt" }` → `authUrl` para navegador externo; `{ type: "chatgptDeviceCode" }` → `verificationUrl` + `userCode`), `account/login/cancel`, `AccountLoginCompletedNotification`. **Fallback imediato:** terminal preparado com `codex login`. **Proibido:** `apiKey` e `chatgptAuthTokens`. | **Docs / CLI:** terminal externo preparado (`agy login` / fluxo OAuth oficial do CLI no navegador padrão). Sem RPC de login no ACP `1.5.24`. | **Docs / CLI:** terminal externo preparado (`claude` / `/login` ou `claude auth login` conforme versão instalada). Sem custódia de `.credentials.json`. |
| **Identidade (`ProviderContext`)** | **M0 + bindings:** `account/rateLimits/read` já retorna `planType` (`"team"`, `"plus"`, `"pro"`); bindings `0.173.0` incluem leitura de conta (`account/read`) — **precisa validação ao vivo em v0.2** para confirmar `nativeAccountId` + `nativeWorkspaceId` exatos. | **Lacuna explícita para v0.2:** M0 provou `/usage` e `/credits`, mas ainda **não** capturou comando/campo oficial de `nativeAccountId` e `plan` estruturado no `agy 1.5.23`. Enquanto não houver identificação estável da conta pelo CLI, `ProviderContext` permanece *fail-closed* (requer probe dedicado na tarefa E1). | **Lacuna explícita para v0.2:** M0 provou `system/init`, `rate_limit_event` e `/usage`, mas `ClaudeQuotaReader` ainda usa `plan: 'unknown'` e não extrai `nativeAccountId`/escopo de conta em descoberta dedicada. Exige probe dedicado em E1 (sem jamais ler `.credentials.json` diretamente). |
| **Leitura e push de cota + pools** | **M0:** `account/rateLimits/read` (pull) + `account/rateLimits/updated` (push). Janelas: `primary` (`300m` → `5h`) e `secondary` (`10080m` → `7d`). **Docs:** planos Pro podem não ter `5h` (`not_applicable`). Expõe `credits: { hasCredits, unlimited, balance }` e `ordinaryUsageAllowed`. | **M0:** `agy -p "/usage" --output-format json` (`num_turns: 0`, 3/3 estável, TTL mínimo 5 min) retorna buckets `gemini:5h`, `gemini:7d`, `3p:5h`, `3p:7d` (`remaining_fraction`, `reset_time`; epoch `1970-01-01` → `null`). `agy -p "/credits" --output-format json` retorna `remaining_credits`. Sem push de cota no ACP. | **M0:** 3 fontes reais: (1) `claude -p "/usage" --output-format json` (`num_turns: 0`, texto estruturado parseado para `5h` e `7d`), (2) push passivo `rate_limit_event` (`unifiedWindows.{five_hour, seven_day}`, `overageStatus`, `isUsingOverage`), (3) `statusLine` inbox. Sem saldo numérico de créditos (exige atestação `Usage Credits Off`). |
| **Confinamento Read-Only (v0.2)** | **M0:** `thread/start { sandbox: "read-only" }` + `approvalPolicy`. Verificado limpo em P3. | **M0 (alerta crítico N3):** Headless exige **`--mode plan --sandbox`** juntos (omitir `--mode plan` permite `write_file` mesmo com `--sandbox`). ACP usa `mode: "plan"` + negação em `session/request_permission` (P5/P6). | **M0:** `--restricted --permission-mode plan --tools "Read,Grep,Glob" --strict-mcp-config` verificado limpo em C-P1. **Ressalva M0:** em `--permission-mode plan`, `--model haiku` foi roteado internamente para `claude-sonnet-5-5` (registrar `effectiveModel` real!). |
| **Escrita isolada e aprovações (v0.3)** | **M0:** `sandbox: "workspace-write"`, aprovações interativas `item/commandExecution/requestApproval` e `item/fileChange/requestApproval` (P5), `turn/diff/updated` 1:1 com `git diff` (P4). | **M0:** ACP `session/request_permission` com diffs estruturados `content[{ type: "diff" }]` (P6) e `mcpServers` no `session/new` (P12). Headless **não** tem aprovação interativa nem `--settings mcpServers`. | **M0:** `--permission-prompt-tool mcp__hs__permission_prompt` interceptou `Edit` via MCP e honrou `deny` (C-P8). Sem flag `--sandbox` no Windows (`sandbox_enabled: false`) — isolamento de escrita em v0.3 depende estritamente de worktree dedicada + `--permission-prompt-tool` + guardas de caminho. |
| **Aritmética de tokens e cache** | **M0:** `thread/tokenUsage/updated` traz `total` (acumulado) e `last`; delta do turno `t` = `lastEvent(t).total - lastEvent(t-1).total`; `input` **exclui** `cachedInputTokens`. | **M0:** Headless `result.usage` é **acumulado** na conversa (delta = `result[t] - result[t-1]`); `step_update.usage` é incremental; `input_tokens` exclui `cache_read_tokens`; `output_tokens` inclui `thinking_tokens`. ACP emite `promptResult.usage` por turno + `usage_update { used, size }`. | **M0:** `result.usage` é delta por turno; `result.modelUsage` é acumulado na sessão; `result.model_usage_since_last_result` dá delta por modelo no turno. **Statusline (docs):** expõe sinais de cache quente (`warm`, `expires_at`, `hit_ratio` acumulado). |
| **Resume, Cancelamento e Prova de Parada** | **M0:** `thread/resume` **5/5 limpo** (`ephemeral: false`, P7); `turn/interrupt` → `turnStatus: "interrupted"` em **107 ms** (P6). | **M0:** ACP `session/cancel` → `stopReason: "cancelled"` em **28 ms** (P7); Headless `SIGINT` em **25 ms** (N4). ACP anuncia `loadSession`/`resume`/`fork` e Headless `--conversation`, mas **falta bateria 5/5 de resume em leitura (T2.5) e 5× kill+resume em escrita (T3.2)** — Ressalva #1 do Gate M0. | **M0:** `control_request` interrupt em **933 ms** sem kill (C-P4); `--resume <session_id>` preservou sessão em C-P3, mas **falta bateria 5/5 de resume em leitura (T2.6) e 5× kill+resume em escrita (T3.2)** — Ressalva #1 do Gate M0. |
| **Detecção de exaustão de cota vs. espera nativa** | **M0 + docs:** `ordinaryUsageAllowed: false`, `usedPercent >= 100` em `primary` ou `secondary`, erro RPC de rate-limit. Em caso de backoff interno do app-server, HS envia `turn/interrupt` e assume a fila. | **M0 + docs:** `remaining_fraction == 0` em `/usage` (no bucket do modelo: `gemini` ou `3p`) ou erro de quota/RESOURCE_EXHAUSTED no stream. HS envia `session/cancel` (ACP) ou `SIGINT` (headless) e assume a fila. | **M0 + docs:** `rate_limit_event` com `overageStatus: "rejected"` / `utilization >= 1` ou erro explícito de limite no stream. HS envia `control_request` interrupt (não espera retry interno do CLI) e assume a fila. |
| **Fontes oficiais de catálogo e preço** | `https://learn.chatgpt.com/docs/pricing` e `https://developers.openai.com/api/docs/models/gpt-6.2-astra` (+ `model/list` local para descoberta de slugs da conta). | `https://antigravity.google/docs/models` (+ `agy models` / ACP `availableModels` local). | `https://platform.claude.com/docs/en/about-claude/pricing` (+ `system/init` local). |
| **Limitação de chat web compartilhado** | **Docs (12/2026):** ChatGPT web compartilha cota com Codex → `observed_account_quota_delta` marcado `weak` quando há uso paralelo. | **Fórum (não contratual):** relatos indicam pool separado para `gemini.google.com`, sem garantia formal (`officialChatSharesQuota: 'unknown'`). | **Docs:** Claude web/Desktop compartilha cota com Claude Code → `observed_account_quota_delta` marcado `weak`. |

### 5.2 Candidatos Futuros de Pesquisa (`DP-C08` — Fora do Escopo de Implementação v0.2/v0.3)

| Candidato | Classificação Atual | Pré-requisitos Obrigatórios Antes de Qualquer Suporte |
|---|---|---|
| **Openbot** | `research_candidate` | Auditoria de ToS/assinatura, identificação de CLI/protocolo oficial sem custódia de credenciais, mini-gate M0 (aritmética de tokens, cota, cancelamento, read-only). |
| **Grok** | `research_candidate` | Verificação de existência de CLI oficial coberto por assinatura (evitar fallback silencioso para API paga), auditoria de ToS e mini-gate M0 completo. |
| **Cursor** | `research_candidate` | Auditoria explícita de ToS para orquestração via CLI oficial (ex.: Cursor Agent CLI se/quando homologado sob assinatura), prova de cota/créditos sem cobrança surpresa e mini-gate M0. |

> **Regra de produto:** nenhum candidato de pesquisa aparece como opção executável no Dispatcher, no Routing Studio ou no Onboarding antes de cumprir seu mini-gate M0 e aprovação explícita do PO.

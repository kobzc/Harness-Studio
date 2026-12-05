# Relatório de Capacidades M0, Descobertas Empíricas e Gate M0 (`2026-12-04`)

- **Status do Gate M0:** **APROVADO COM RESSALVAS (2026-12-04)**
- **Data de referência:** `2026-12-04` (`probedAt: 2026-12-04T22:00:00Z`)
- **Fonte programática:** [`packages/core/src/capabilities/seed.ts`](../../packages/core/src/capabilities/seed.ts) (`CAPABILITY_SEED`, 72 entradas = 4 runtimes × 18 `CapabilityKey`s)
- **Relatórios de origem:**
  - Codex (`codex-cli 0.173.0`): [`docs/m0/codex-results.md`](./codex-results.md) (16/16 cenários `P1`–`P12`, `N1`–`N4`)
  - Antigravity (`agy 1.5.23` / servidor ACP `1.5.24`): [`docs/m0/antigravity-results.md`](./antigravity-results.md) (`P1`–`P13`, `N1`–`N4`; contingência registrada em `P12` headless MCP)
  - Claude Code (`2.1.334 (Claude Code)`): [`docs/m0/claude-results.md`](./claude-results.md) (11/11 cenários `C-P0`–`C-P8`, `C-N1`–`C-N2`)
- **Atestados de cobrança e ambiente:** `C:\hs-poc\evidence\2026-12-03\E0.md` e `C:\hs-poc\evidence\2026-12-04\E0.md`

---

## 1. Matriz Comparativa (Provedor × Modalidade × `CapabilityKey`)

Legenda de `state`: `supported` · `unsupported` · `unknown` · `temporarily_unavailable`.  
Legenda de `source`: `probe` (medição/help/schema real do binário na M0) · `docs` (documentação primária verificada) · `manual` (avaliação/relato sem garantia contratual).

| `CapabilityKey` | `codex` · `codex-appserver` (`0.173.0`) | `antigravity` · `agy-headless` (`1.5.23`) | `antigravity` · `agy-acp` (`1.5.23` / srv `1.5.24`) | `claude` · `claude-streamjson` (`2.1.334`) |
|---|---|---|---|---|
| `sessionResume` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `modelSelection` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `reasoningEffort` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `interactiveApprovals` | `supported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `nativeHooks` | `supported` (`probe`) | `unknown` (`manual`) | `unknown` (`manual`) | `supported` (`probe`) |
| `diffEvents` | `supported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) | `unsupported` (`probe`) |
| `turnTokenUsage` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `quotaRead` | `supported` (`probe`) | `supported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) |
| `quotaPush` | `supported` (`probe`) | `unsupported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) |
| `creditBalanceRead` | `supported` (`probe`) | `supported` (`probe`) | `unsupported` (`probe`) | `unsupported` (`probe`) |
| `interrupt` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `structuredOutput` | `supported` (`probe`) | `supported` (`probe`) | `unknown` (`probe`) | `supported` (`probe`) |
| `thirdPartyModels` | `unsupported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `unsupported` (`probe`) |
| `sandbox` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `unsupported` (`probe`) |
| `readOnlyMode` | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `restrictedFlag` | `unsupported` (`probe`) | `unsupported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) |
| `mcpAttach` | `supported` (`probe`) | `unsupported` (`probe`) | `supported` (`probe`) | `supported` (`probe`) |
| `officialChatSharesQuota` | `supported` (`docs`) | `unknown` (`manual`) | `unknown` (`manual`) | `supported` (`docs`) |

---

## 2. Matriz Detalhada com Evidências e Notas Empíricas (72 Entradas)

### 2.1 `codex` · `codex-appserver` (`cliVersion: 0.173.0`)

| `CapabilityKey` | `state` | `source` | `evidenceRef` | Nota empírica |
|---|---|---|---|---|
| `sessionResume` | `supported` | `probe` | `docs/m0/codex-results.md#P7` | `thread/resume` reidrata thread e turnos interrompidos sem escrita dupla (5/5 em `P7`); exige `ephemeral: false`. |
| `modelSelection` | `supported` | `probe` | `docs/m0/codex-results.md#P2` | `model/list` retorna 8 modelos visíveis; `thread/start` e `turn/start` selecionam modelo; inexistente retorna `modelNotFound` (`N1`). |
| `reasoningEffort` | `supported` | `probe` | `docs/m0/codex-results.md#P12` | `supportedReasoningEfforts` (`low`..`max`/`ultra`) por modelo; esforço inválido falha com HTTP 400 `invalid_request_error` (`N2`). |
| `interactiveApprovals` | `supported` | `probe` | `docs/m0/codex-results.md#P5` | Server requests `item/commandExecution/requestApproval` e `item/fileChange/requestApproval`; `decline` manteve sandbox limpo em `P5`. |
| `nativeHooks` | `supported` | `probe` | `docs/m0/codex-results.md#P9` | Executa `~/.codex/hooks.json` e emite `hook/started`/`hook/completed` (3+3 em `P9`); expõe `hooks/list`. |
| `diffEvents` | `supported` | `probe` | `docs/m0/codex-results.md#P4` | Emite `turn/diff/updated` e `item/completed(fileChange)` idênticos ao `git diff` 1:1 em `P4`. |
| `turnTokenUsage` | `supported` | `probe` | `docs/m0/codex-results.md#P3` | `thread/tokenUsage/updated` com `turnId`, `total` e `last`; `delta = lastEventOfTurn(t).total - lastEventOfTurn(t-1).total`; `input` exclui cache (`P3`, `P10`). |
| `quotaRead` | `supported` | `probe` | `docs/m0/codex-results.md#P8` | `account/rateLimits/read` retorna janelas `primary` (300m) e `secondary` (10080m), `resetsAt`, `ordinaryUsageAllowed` e `planType: "team"`. |
| `quotaPush` | `supported` | `probe` | `docs/m0/codex-results.md#P8` | Notificação `account/rateLimits/updated` recebida durante turnos (`P8`, `P9`). |
| `creditBalanceRead` | `supported` | `probe` | `docs/m0/codex-results.md#P8` | `account/rateLimits/read` retorna `credits: { hasCredits, unlimited, balance }` (`{ hasCredits: false, balance: "0" }` em `P8`). |
| `interrupt` | `supported` | `probe` | `docs/m0/codex-results.md#P6` | `turn/interrupt` concluiu com `turnStatus: "interrupted"` em **107 ms** (< 5.000 ms) em `P6`. |
| `structuredOutput` | `supported` | `probe` | `packages/core/src/adapters/codex/generated/0.173.0/v2/TurnStartParams.ts` | `TurnStartParams` expõe `outputSchema?: JsonValue \| null` nos bindings gerados de `0.173.0` (não exercitado em turno na M0.3). |
| `thirdPartyModels` | `unsupported` | `probe` | `docs/m0/codex-results.md#P2` | `model/list` retornou apenas 8 modelos OpenAI first-party na assinatura ChatGPT Team (`P2`, `P12`). |
| `sandbox` | `supported` | `probe` | `docs/m0/codex-results.md#P3` | `thread/start` aceita `sandbox: "read-only" \| "workspace-write" \| "danger-full-access"` (`P3`, `P4`). |
| `readOnlyMode` | `supported` | `probe` | `docs/m0/codex-results.md#P3` | `thread/start` com `sandbox: "read-only"` executou turno somente leitura sem alterações em `P3`. |
| `restrictedFlag` | `unsupported` | `probe` | `docs/m0/codex-results.md#P3` | Sem flag `--restricted`; confinamento é feito via `sandbox: "read-only"` e `approvalPolicy` no JSON-RPC. |
| `mcpAttach` | `supported` | `probe` | `docs/m0/codex-results.md#P9` | Observou `mcpServer/startupStatus/updated` (16 eventos em `P9`); bindings `0.173.0` expõem overrides `ThreadStartParams.config` e `mcpServerStatus/list`. |
| `officialChatSharesQuota` | `supported` | `docs` | `docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md#0` | ChatGPT web compartilha cota com Codex desde 12/2026; `observed_account_quota_delta` entra como `weak` quando houver suspeita de uso concorrente. |

### 2.2 `antigravity` · `agy-headless` (`cliVersion: 1.5.23`)

| `CapabilityKey` | `state` | `source` | `evidenceRef` | Nota empírica |
|---|---|---|---|---|
| `sessionResume` | `supported` | `probe` | `docs/m0/antigravity-results.md#P4` | `--conversation <id>` (`-r`/`--resume`) preserva contexto e `conversation_id` (`P4`, `P10`); `result.usage` permanece acumulado. |
| `modelSelection` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `agy models` lista 20 slugs; `--model` seleciona modelo; inexistente sai com `exitCode: 1` sem fallback (`N1`). |
| `reasoningEffort` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `--effort <low\|medium\|high\|xhigh\|max>` suportado; `/effort` confirma `adjustable: true` (`low`/`medium`/`high`/`xhigh`). |
| `interactiveApprovals` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#N3` | Sem canal interativo de aprovação no headless; ferramentas negadas falham via soft-deny (`exit 0`, `denied_actions` / `TOOL_ERROR`, `N3`). |
| `nativeHooks` | `unknown` | `manual` | `docs/m0/antigravity-results.md` | Não sondado na M0.4; ADR-007 restringe hooks apenas à observação fail-open. |
| `diffEvents` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P2` | `stream-json` headless emite `step_update` e `result` sem eventos estruturados de diff; diff pós-execução vem do Git. |
| `turnTokenUsage` | `supported` | `probe` | `docs/m0/antigravity-results.md#P3` | `result.usage` acumulado por conversa (`delta = result[t] - result[t-1]`) e `step_update.usage` ao vivo; `input_tokens` exclui `cache_read_tokens` e `output_tokens` inclui `thinking_tokens` (`P2`–`P4`, `P9`). |
| `quotaRead` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `agy -p "/usage" --output-format json` rodou com `num_turns: 0`, `zeroNewConversations: true` e schema idêntico em 3/3 amostras (`P1`, `P13`). |
| `quotaPush` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P2` | Sem notificações push de cota em `stream-json` headless; exige processo separado `agy -p "/usage"` sob TTL. |
| `creditBalanceRead` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `agy -p "/credits" --output-format json` retorna `command.data.remaining_credits` (`0` em `P1`) com `num_turns: 0`. |
| `interrupt` | `supported` | `probe` | `docs/m0/antigravity-results.md#N4` | `SIGINT` encerrou processo ativo em **25 ms** (< 5.000 ms) em `N4`. |
| `structuredOutput` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `--output-format json\|stream-json` verificado em `P1`–`P13`; `agy --help` `1.5.23` expõe `--json-schema`. |
| `thirdPartyModels` | `supported` | `probe` | `docs/m0/antigravity-results.md#P1` | `agy models` lista slugs `claude-opus-5-5` e `claude-sonnet-5-5` e `/usage` expõe buckets `3p-weekly`/`3p-5h` (não invocados na M0.4). |
| `sandbox` | `supported` | `probe` | `docs/m0/antigravity-results.md#P2` | `--sandbox` ativa restrições de terminal (`P2`–`P4`, `N3`); não impede `write_file` no workspace sem `--mode plan` (`N3`). |
| `readOnlyMode` | `supported` | `probe` | `docs/m0/antigravity-results.md#N3` | Exige `--mode plan --sandbox` (`P2`, `N3`). **Alerta `N3`:** omitir `--mode plan` permitiu `write_file` no workspace mesmo com `--sandbox`. |
| `restrictedFlag` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#N3` | Sem flag `--restricted` em `agy 1.5.23`; modo somente leitura exige `--mode plan --sandbox`. |
| `mcpAttach` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P12` | `--settings '{"mcpServers":...}'` falhou em `P12` com `unknown setting "mcpServers"`; headless exige pré-registro (`agy mcp add`) ou uso via ACP. |
| `officialChatSharesQuota` | `unknown` | `manual` | `docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md#A1` | Fórum oficial indica pool separado para `gemini.google.com`, sem garantia contratual formal. |

### 2.3 `antigravity` · `agy-acp` (`cliVersion: 1.5.23`, servidor `Antigravity ACP Server 1.5.24`)

| `CapabilityKey` | `state` | `source` | `evidenceRef` | Nota empírica |
|---|---|---|---|---|
| `sessionResume` | `supported` | `probe` | `docs/m0/antigravity-results.md#P5` | `initialize` anuncia `loadSession: true` e `sessionCapabilities.{load,resume,list,close,fork}` (`1.5.24`). |
| `modelSelection` | `supported` | `probe` | `docs/m0/antigravity-results.md#P5` | `session/new` retorna `models.availableModels` (20 slugs) e `configOptions[id=model]` (8 opções) (`1.5.24`). |
| `reasoningEffort` | `supported` | `probe` | `docs/m0/antigravity-results.md#P5` | `session/new` expõe `configOptions[id=thought_level]` (`low`, `medium`, `high`, `xhigh`) e slugs com sufixo (`1.5.24`). |
| `interactiveApprovals` | `supported` | `probe` | `docs/m0/antigravity-results.md#P6` | Server request `session/request_permission` suportou `deny` (sandbox limpo) e `allow` (diff aplicado) em `P6`. |
| `nativeHooks` | `unknown` | `manual` | `docs/m0/antigravity-results.md#P5` | Não sondado na M0.4 e não anunciado em `agentCapabilities`; ADR-007 restringe hooks à observação fail-open. |
| `diffEvents` | `supported` | `probe` | `docs/m0/antigravity-results.md#P6` | `session/request_permission` e `tool_call_update` emitem `content[{ type: "diff", path, oldText, newText }]` em edições (`P6`). |
| `turnTokenUsage` | `supported` | `probe` | `docs/m0/antigravity-results.md#P8` | Emite `session/update(usage_update { used, size })` e `promptResult.usage { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens, thoughtTokens, totalTokens }` (`P8`). |
| `quotaRead` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P1` | Servidor ACP `1.5.24` não expõe RPC de cota da conta; leitura usa `agy -p "/usage" --output-format json` (`P1`, `P13`). |
| `quotaPush` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P8` | ACP emite `usage_update` de contexto (`used`/`size`), não push de cota da assinatura (`1.5.24`). |
| `creditBalanceRead` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P1` | Servidor ACP `1.5.24` não expõe RPC de saldo de créditos; consulta usa `agy -p "/credits" --output-format json`. |
| `interrupt` | `supported` | `probe` | `docs/m0/antigravity-results.md#P7` | `session/cancel` retornou `stopReason: "cancelled"` em **28 ms** (< 5.000 ms) em `P7`. |
| `structuredOutput` | `unknown` | `probe` | `docs/m0/antigravity-results.md#P5` | `session/prompt` faz streaming de `agent_message_chunk`; schema JSON estrito não é anunciado em `agentCapabilities`. |
| `thirdPartyModels` | `supported` | `probe` | `docs/m0/antigravity-results.md#P11` | `session/new` listou `claude-opus-5-5` e `claude-sonnet-5-5` (8/20 entradas) para cliente próprio em `g1-pro-tier` (`P11`; não invocados na M0.4). |
| `sandbox` | `supported` | `probe` | `docs/m0/antigravity-results.md#P5` | `agy acp --stdio --sandbox` validado em `P5`–`P8`, `P11`–`P12`. |
| `readOnlyMode` | `supported` | `probe` | `docs/m0/antigravity-results.md#P5` | `session/new` expõe `mode: "plan"` em `modes`/`configOptions` e negação em `session/request_permission` manteve sandbox limpo em `P6`. |
| `restrictedFlag` | `unsupported` | `probe` | `docs/m0/antigravity-results.md#P5` | Sem flag `--restricted` no `agy acp`; usa `mode: "plan"` e `session/request_permission`. |
| `mcpAttach` | `supported` | `probe` | `docs/m0/antigravity-results.md#P12` | `session/new { mcpServers }` anexou servidor MCP stdio, executou `tools/list` e invocou `tools/call` (`"M0_MCP_PING_OK"`) em `P12`. |
| `officialChatSharesQuota` | `unknown` | `manual` | `docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md#A1` | Fórum oficial indica pool separado para `gemini.google.com`, sem garantia contratual formal. |

### 2.4 `claude` · `claude-streamjson` (`cliVersion: 2.1.334`)

| `CapabilityKey` | `state` | `source` | `evidenceRef` | Nota empírica |
|---|---|---|---|---|
| `sessionResume` | `supported` | `probe` | `docs/m0/claude-results.md#C-P3` | `--resume <session_id>` preserva a sessão entre invocações (`C-P3`); `result.modelUsage` permanece acumulado. |
| `modelSelection` | `supported` | `probe` | `docs/m0/claude-results.md#C-P0` | `--model` aceita aliases/nomes; inexistente retorna `404 not_found_error` sem fallback (`C-N2`). Obs.: `--permission-mode plan` roteou `haiku` → `claude-sonnet-5-5` (`C-P1`–`C-P3`). |
| `reasoningEffort` | `supported` | `probe` | `docs/m0/claude-results.md#C-P0` | `--effort <low\|medium\|high\|xhigh\|max>` confirmado em `claude --help` (`C-P0`). |
| `interactiveApprovals` | `supported` | `probe` | `docs/m0/claude-results.md#C-P8` | `--permission-prompt-tool mcp__hs__permission_prompt` interceptou `Edit` via `tools/call` e obedeceu `{ behavior: "deny" }` (`sandboxClean: true` em `C-P8`). |
| `nativeHooks` | `supported` | `probe` | `docs/m0/claude-results.md#C-P0` | `--include-hook-events` confirmado em `--help` (`C-P0`) e coletor `statusLine` em `.claude/settings.json` validado em `C-P7` (`--restricted` ignora settings locais/usuário). |
| `diffEvents` | `unsupported` | `probe` | `docs/m0/claude-results.md#C-P8` | `stream-json` emite `tool_use`/`tool_result` e `permission_denials`, sem stream dedicado de diff; diff pós-run vem do Git. |
| `turnTokenUsage` | `supported` | `probe` | `docs/m0/claude-results.md#C-P2` | `result.usage` é delta do turno, `result.modelUsage` é acumulado na sessão/retomada e `result.model_usage_since_last_result` traz delta por turno e por modelo (`C-P2`, `C-P3`). |
| `quotaRead` | `supported` | `probe` | `docs/m0/claude-results.md#C-P6` | Leitura ativa sem turno via `claude -p "/usage" --output-format json` (`num_turns: 0`, `local_command: "usage"`) + `rate_limit_event` (`C-P5`) + `statusLine` (`C-P7`). |
| `quotaPush` | `supported` | `probe` | `docs/m0/claude-results.md#C-P5` | Emite `rate_limit_event` (`unifiedWindows.five_hour`/`seven_day`, `overageStatus`) passivamente em turnos (`C-P5`), além do `statusLine` opt-in (`C-P7`). |
| `creditBalanceRead` | `unsupported` | `probe` | `docs/m0/claude-results.md#C-P5` | `rate_limit_event` informa `overageStatus: "rejected"` e `isUsingOverage: false`, sem endpoint de saldo numérico; depende de atestado manual. |
| `interrupt` | `supported` | `probe` | `docs/m0/claude-results.md#C-P4` | `control_request` de interrupção no `stream-json` abortou o turno em **933 ms** (< 5.000 ms) sem fallback de kill (`C-P4`). |
| `structuredOutput` | `supported` | `probe` | `docs/m0/claude-results.md#C-P0` | `--json-schema <schema>` confirmado em `claude --help` (`C-P0`) para `--print` com `--output-format json\|stream-json`. |
| `thirdPartyModels` | `unsupported` | `probe` | `docs/m0/claude-results.md#C-P0` | Assinatura nativa expõe apenas modelos `firstParty` Anthropic (`buildChildEnv` remove variáveis Bedrock/Vertex). |
| `sandbox` | `unsupported` | `probe` | `docs/m0/claude-results.md#C-P1` | Sem flag `--sandbox` no CLI Windows `2.1.334` (`system/init` reporta `sandbox_enabled: false`); confinamento usa `--restricted --permission-mode plan --tools`. |
| `readOnlyMode` | `supported` | `probe` | `docs/m0/claude-results.md#C-P1` | `--restricted --permission-mode plan --tools "Read,Grep,Glob"` (+ `--strict-mcp-config`) manteve `sandboxClean: true` em `C-P1`. |
| `restrictedFlag` | `supported` | `probe` | `docs/m0/claude-results.md#C-P0` | `--restricted` confirmado em `claude --help` (`C-P0`) e validado em `C-P1`; fallback documentado para versões anteriores. |
| `mcpAttach` | `supported` | `probe` | `docs/m0/claude-results.md#C-P8` | `--mcp-config <file\|json>` + `--strict-mcp-config` anexou servidor MCP `hs` dinamicamente (`status: "connected"`, `source: "dynamic"` em `C-P8`). |
| `officialChatSharesQuota` | `supported` | `docs` | `docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md#4.5` | Claude web/Desktop compartilha a mesma franquia do Claude Code. |

---

## 3. Principais Surpresas e Descobertas Empíricas (Impacto em v0.1–v0.3)

1. **Codex `planType: "team"`, `defaultServiceTier: "priority"` e `ephemeral: true`:**
   - `account/read` e `account/rateLimits/read` retornaram `planType: "team"` (não previsto na enumeração inicial D.1 `codex:plus` / `codex:pro`) — incluir `codex:team` na tabela de planos da **T1.3** e nas leituras da **T1.5**.
   - `model/list` (`P2`/`P12`) revelou que `gpt-6.1-terra` e `gpt-6.2-astra` trazem `defaultServiceTier: "priority"` e `additionalSpeedTiers: ["fast"]`. O adaptador Codex (**T2.4**) deve forçar tier padrão quando `allow_additional_billing=false` e exigir confirmação explícita para `Fast`/`Ultrafast`.
   - `thread/start` sem `ephemeral: true` persiste threads no histórico "Recentes" do Codex Desktop — sondagens descartáveis devem usar `ephemeral: true`, reservando `ephemeral: false` para runs retomáveis com `thread/resume`.
2. **Antigravity ACP (`1.5.24`) supera expectativas iniciais e substitui limitações do headless:**
   - O servidor ACP `1.5.24` suporta **`turnTokenUsage` (`P8`: `usage_update` + `promptResult.usage` estruturado por turno)**, **`mcpServers` por sessão (`P12`)**, **`session/request_permission` com diffs (`P6`)**, **`session/cancel` em 28 ms (`P7`)** e **listou modelos 3P (`claude-opus-5-5`, `claude-sonnet-5-5`) em `session/new` (`P11`, 8 de 20 slugs em `g1-pro-tier`)**.
   - Em contrapartida, no `agy` headless (`1.5.23`), omitir `--mode plan` mesmo com `--sandbox` permitiu `write_file` no workspace (`N3`), e `--settings '{"mcpServers":...}'` falhou (`P12`). Conclusão para **T2.6 / v0.2–v0.3**: `agy acp` assume tanto runs interativas/escrita com aprovação quanto runs medidas com `harness-bridge`, enquanto `agy -p` headless fica para medições/leitura (sempre com `--mode plan` em `read-only`) e leitura de cota `/usage` (`P1`/`P13`).
3. **Claude Code `2.1.334`: `--restricted`, `model_usage_since_last_result`, `/usage` sem turno e roteamento em `plan`:**
   - `--restricted` (`C-P0`, `C-P1`), `--strict-mcp-config` (para suprimir também MCPs cloud como `claude.ai Claude Docs` em `C-P1`) e `--permission-prompt-tool` (`C-P8`) estão todos disponíveis e validados.
   - **`result.modelUsage` é acumulado na sessão (inclusive após `--resume`)**, enquanto `result.usage` é delta do turno e **`result.model_usage_since_last_result`** fornece o delta exato do turno por modelo (`C-P2`, `C-P3`) — já codificado e travado em `ClaudeTokenNormalizer` + fixtures `M0.7`.
   - **`C-P1`–`C-P3` em `--permission-mode plan`:** mesmo passando `--model haiku` (`system/init` reportou `claude-haiku-5-5`), os turnos faturaram em `claude-sonnet-5-5` com `subagent_stats.spawned: 0`, enquanto `C-P8` (sem `plan`) executou `claude-haiku-5-5`. O normalizador já marca `model !== init.model`, e o **Prompt Lab / T2.5** deve considerar esse roteamento ao estimar consumo/preço equivalente.
   - **Cota do Claude sem turno + passiva:** `claude -p "/usage" --output-format json` responde com **`num_turns: 0`**, `duration_api_ms: 0` e `local_command: "usage"` (`C-P6`), complementando `rate_limit_event.unifiedWindows` (`C-P5`) e o coletor `statusLine` (`C-P7`, 3 entradas no inbox sem tocar em `~/.claude/settings.json`).
4. **Aritmética de tokens heterogênea travada por dados (`ARITHMETIC_RULES`):**
   - Codex `0.173.0`: `inputTokens` **inclui** `cachedInputTokens`; delta por turno via diferença de `total` entre turnos consecutivos.
   - Antigravity `1.5.23` headless: `result.usage` **acumulado** na conversa; `input_tokens` **exclui** `cache_read_tokens` e `output_tokens` **inclui** `thinking_tokens`.
   - Antigravity ACP `1.5.24`: `promptResult.usage` **por turno**; `inputTokens` **exclui** `cachedReadTokens` e `outputTokens` **inclui** `thoughtTokens`.
   - Claude `2.1.334`: `model_usage_since_last_result` (ou delta de `modelUsage` por sessão); `inputTokens` **exclui** cache read/write.

---

## 4. Checklist do Gate M0 — **APROVADO COM RESSALVAS (2026-12-04)**

> [!IMPORTANT]
> **Gate M0 — APROVADO COM RESSALVAS (2026-12-04):** o usuário aprovou o encerramento do Gate M0 e a abertura da fase **v0.1** em `2026-12-04`, sujeito às **3 ressalvas formais** registradas na Seção 5 abaixo (cujos critérios são obrigatórios na v0.1, v0.2 e v0.3). As ADRs `0001`–`0013` foram aprovadas nesta data (com ressalvas explícitas nas ADRs `0003`, `0004`, `0006` e `0012`).

| Critério | Limiar | Resultado Medido na M0 | Evidência Principal | Status |
|---|---|---|---|---|
| **Replay offline das fixtures** | 100% dos totais idênticos | **15/15 fixtures** (5 Codex + 5 Antigravity + 5 Claude) com `Σ deltas == expected.totals` exato e `rule.verified === true`; 45 arquivos limpos em `fixtures-hygiene`. | [`packages/core/test/contract/replay.test.ts`](../../packages/core/test/contract/replay.test.ts) · [`fixtures-hygiene.test.ts`](../../packages/core/test/fixtures-hygiene.test.ts) | ✅ PASS |
| **Codex `tokenUsage` com `turnId`** | ≥ 95% dos turnos | **100% (5/5 turnos completos)** com emissão de tokens (`P3`, `P8`, `P9`, `P10`) correlacionados por `turnId` idêntico; turnos interrompidos antes da chamada LLM (`P6`, `P7`) encerram como `interrupted`. | [`docs/m0/codex-results.md`](./codex-results.md) (`P3`, `P8`, `P9`, `P10`) · `fixtures/codex/0.173.0/` | ✅ PASS |
| **Leituras de cota (Codex `resetsAt`; agy `/usage` sem criar conversa)** | 100% / 3 de 3, schema estável | **Codex:** `account/rateLimits/read` + push (`P8`) 100% em saturação (`usedPercent: 100`, `resetsAt: 1796350394`) e pós-reset (`usedPercent: 0`, `resetsAt: 1796437304`). **Agy:** `/usage` **3/3 amostras** com schema JSON idêntico (`diffs: []`), `num_turns: 0`, `zeroNewConversations: true` (`beforeCount: 3`, `afterCount: 3`). **Claude:** `C-P6` `/usage` (`num_turns: 0`) + `C-P5` `rate_limit_event` + `C-P7` `statusLine` (3/3 no inbox). | [`docs/m0/codex-results.md`](./codex-results.md) (`P8`) · [`docs/m0/antigravity-results.md`](./antigravity-results.md) (`P1`, `P13`) · [`docs/m0/claude-results.md`](./claude-results.md) (`C-P5`–`C-P7`) | ✅ PASS |
| **Claude: read-only (`--restricted` + `plan` + `--tools`, ou fallback) e multi-turno** | funcionam, ou contingência registrada | **14/14 flags** confirmadas em `C-P0` com **`--restricted` suportado**; `C-P1` (`--restricted --permission-mode plan --tools "Read,Grep,Glob"`) teve `exitCode: 0`, `sandboxClean: true` (usar `--strict-mcp-config` para isolar MCP cloud); multi-turno (`C-P2`) e `--resume` (`C-P3`) aprovados com `sandboxClean: true`. | [`docs/m0/claude-results.md`](./claude-results.md) (`C-P0`–`C-P3`) · `fixtures/claude/2.1.334/{single-turn,multi-turn,resume}/` | ✅ PASS |
| **Interrupção < 5 s e retomada sem escrita dupla** | 5 de 5 por caminho usado | **Codex (`codex-appserver`):** `P6` `turn/interrupt` em **107 ms**; `P7` kill mid-turn + `thread/resume` **5/5 repetições ok** (`duplicateWrite: false`, `markerOccurrences: 0`). **Agy (`agy-acp`/`agy-headless`):** `P7` `session/cancel` em **28 ms**, `N4` `SIGINT` em **25 ms**, `P4`/`P10` `--conversation` **1/1 em leitura**. **Claude (`claude-streamjson`):** `C-P4` `control_request` em **933 ms**, `C-P3` `--resume` **1/1 em leitura**. **Ressalva #1:** o resultado `1/1` em leitura para Antigravity e Claude **não** representa cumprimento integral do critério `5/5`; exige bateria `5/5` em leitura antes da ativação do despacho na v0.2 (`T2.5`, `T2.6`) e `5× kill+resume` em escrita antes de habilitar escrita na v0.3 (`T3.2`). | [`docs/m0/codex-results.md`](./codex-results.md) (`P6`, `P7`) · [`docs/m0/antigravity-results.md`](./antigravity-results.md) (`P4`, `P7`, `P10`, `N4`) · [`docs/m0/claude-results.md`](./claude-results.md) (`C-P3`, `C-P4`) | ⚠️ **Aprovado com exceção temporária** |
| **Testes negativos (`N*`, `C-N*`, guard de métodos, env sem chaves)** | 100% | **100% aprovados:** Codex `N1`–`N4` (4/4), Antigravity `N1`–`N4` (4/4, com alerta `--mode plan` documentado em `N3`), Claude `C-N1`–`C-N2` (2/2), `guardedPeer` (`bytesWritten: 0` em `forbidden.test.ts`), `buildChildEnv` sem chaves de API (`env.test.ts`), guards de Fable/atestados (`claude-probe.test.ts`, `agy-probe.test.ts`, `codex-probe.test.ts`). | [`packages/core/src/billing/forbidden.test.ts`](../../packages/core/src/billing/forbidden.test.ts) · [`packages/core/src/proc/env.test.ts`](../../packages/core/src/proc/env.test.ts) · relatórios M0.3–M0.5 | ✅ PASS |
| **Atestados (`Overages=Never`, `usage credits off`)** | registrados com data | **Registrados com data** em `E0.md` (`2026-12-03` e `2026-12-04`): Codex ChatGPT Team (cota incluída; `hasCredits: false`, `balance: "0"`); Antigravity Google AI Pro (`AI Credit Overages = Never`, `remaining_credits: 0`); Claude Code (`Extra Usage / usage credits` desativado, confirmado em `rate_limit_event.overageStatus: "rejected"`). | `C:\hs-poc\evidence\2026-12-03\E0.md` · `C:\hs-poc\evidence\2026-12-04\E0.md` | ✅ PASS |
| **ADRs `0001`–`0013`** | aprovadas pelo usuário | **13 ADRs aprovadas em `2026-12-04`:** `0001`, `0002`, `0005`, `0007`–`0011`, `0013` aprovadas integralmente; `0003`, `0004`, `0006` e `0012` aprovadas com ressalvas explícitas do Gate M0. | [`docs/adr/0001-processos.md`](../adr/0001-processos.md) .. [`docs/adr/0013-ui.md`](../adr/0013-ui.md) | ✅ **Aprovadas com ressalvas (2026-12-04)** |

### Contingências Registradas na M0

- **Antigravity headless MCP (`P12`):** `--settings '{"mcpServers":...}'` não é aceito pelo `agy 1.5.23` (`unknown setting "mcpServers"`). **Mitigação:** usar **`agy acp`** (`session/new { mcpServers }`, validado com sucesso em `P12`) para qualquer sessão que anexe o servidor `harness-bridge` MCP, ou pré-registrar apenas se explicitamente configurado via `agy mcp add`.
- **Antigravity headless read-only (`N3`):** `agy -p --sandbox` sem `--mode plan` permite `write_file` no workspace. **Mitigação:** exigir `--mode plan --sandbox` no perfil `read-only` headless (ou usar `agy acp` com negação em `session/request_permission`).
- **Claude read-only isolamento completo (`C-P1`):** `--restricted` remove shell/WebFetch e ignora settings locais/usuário, mas manteve o conector cloud `claude.ai Claude Docs`. **Mitigação:** sempre acrescentar `--strict-mcp-config` no adaptador T2.5; manter fallback sem `--restricted` (`--permission-mode plan --tools "Read,Grep,Glob"` ou `--disallowedTools`) apenas para binários Claude `< v2.1.248`.
- **Claude cota sem turno (`C-P6`) + fallback passivo:** `claude -p "/usage" --output-format json` funciona com `num_turns: 0` (texto estruturado em `result`, sem objeto `usage_report`); caso a Anthropic altere ou limite o texto de `/usage`, manter fonte passiva `rate_limit_event` (`C-P5`) + coletor `statusLine` opt-in (`C-P7`) e estado `unavailable` com `lastValid` até nova leitura válida.
- **Claude `plan` roteando `haiku` → `sonnet-5-5` (`C-P1`–`C-P3`):** registrar no adaptador/normalizador para não inferir subagente apenas por `model !== init.model` sem checar contexto de modo `plan`, e refletir `claude-sonnet-5-5` no cálculo de equivalente de API.

---

## 5. Ressalvas Formais do Gate M0 (Critérios Obrigatórios das Próximas Fases)

A aprovação do Gate M0 em `2026-12-04` vincula obrigatoriamente as fases **v0.1**, **v0.2** e **v0.3** às três ressalvas abaixo:

| # | Ressalva | Diagnóstico M0 | Obrigação em v0.1 | Obrigação em v0.2 | Obrigação em v0.3 | ADRs vinculadas |
|---|---|---|---|---|---|---|
| **1** | **Cobertura 5/5 de interrupção e retomada (`Agy` e `Claude`)** | Codex `P7` atingiu `5/5` com escrita limpa (`duplicateWrite: false`), mas Antigravity (`P4`/`P10`) e Claude (`C-P3`) foram testados apenas `1/1` em modo somente leitura. Aceito como exceção temporária no Gate M0; **não** satisfaz `5/5`. | — | **`T2.5`, `T2.6`:** executar e aprovar bateria **5/5 de retomada em modo somente leitura** antes da ativação do despacho para Claude Code e Antigravity. | **`T3.2`:** executar e aprovar bateria **5× `kill mid-turn + resume` em modo escrita sem escrita duplicada** antes de habilitar execução com escrita nesses provedores. | [`ADR-0003`](../adr/0003-antigravity.md), [`ADR-0004`](../adr/0004-claude-code.md) |
| **2** | **Modelo efetivo, `serviceTier` e bloqueio de cobertura indeterminada** | Em `C-P1`–`C-P3` (`--permission-mode plan`), Claude solicitou `haiku` e executou/faturou `claude-sonnet-5-5`. Em `P2`/`P12`, Codex expôs `defaultServiceTier: "priority"` para `gpt-6.1-terra` e `gpt-6.2-astra`. | **`T1.3`:** o guard central de cobrança (`checkCoverage` / `checkDispatch`) deve avaliar modelo efetivo e `serviceTier`, proibir fallback silencioso e bloquear qualquer despacho com cobertura indeterminada sob `allow_additional_billing=false`. | **`T2.4`, `T2.5`, `T2.6`:** cada adaptador deve inspecionar modelo efetivo e `serviceTier`, forçar tier padrão salvo confirmação explícita (`Fast`/`Ultrafast`), rejeitar fallbacks silenciosos e propagar divergências ao guard/normalizador. | Aplicação contínua na abertura de escrita (`T3.2`) e orquestrador (`T3.4`). | [`ADR-0004`](../adr/0004-claude-code.md), [`ADR-0006`](../adr/0006-cobranca.md) |
| **3** | **Ausência de garantia contratual / SLA no Gemini Dock** | `officialChatSharesQuota: unknown` no Antigravity: a separação entre `gemini.google.com` e Antigravity vem de relatos no fórum oficial, sem SLA ou garantia contratual. | — | **`T2.1`:** UI (`DockBar`, `GeminiDockPanel`) e documentação **NUNCA** podem apresentar o Gemini Dock como caminho garantido de consumo zero; exibir sempre aviso de separação observada sem garantia contratual. | Manter aviso e transparência em atualizações de UI e docs (`T3.8`). | [`ADR-0012`](../adr/0012-gemini-dock.md) |

---

## 6. Reestimativa de Esforço Pós-Gate M0 (Plano v2 regra 7)

Conforme a Regra 7 do [Plano de Implementação v2](../plans/Harness-Studio-Plano-de-Implementacao-v2.md) (*tamanhos exploratórios a refazer após o Gate M0*), as estimativas originais (`P ≤ 3 h`, `M 3–8 h`, `G 8–16 h`) foram recalibradas com base na velocidade real observada durante a Fase 0 + M0.

### Dados Reais Observados na Fase 0 + M0 (`Task 0.1` + `M0.1`–`M0.8`)

- **Tempo ativo de execução (parede):** **~4,5 h** no total (`2026-12-03` + `2026-12-04`) operando com fluxo SDD (subagentes implementadores + TDD estrito + rodadas de revisão técnica).
- **Volume entregue e qualidade verificada:**
  - **13 commits** até o Gate M0 (12 de código/probes/fixtures + 1 de relatório/ADRs);
  - **158 testes passando em 30 arquivos** (`pnpm test`), incluindo replay exato de **15/15 fixtures** reais anonimizadas;
  - **4 rodadas de correção pós-revisão** (`41ed1a8`, `c0e1c0b`, `aa04986`, `de6b0e2`) que interceptaram bugs reais cedo (quoting no `cmd.file`, truncamento UTF-8, teardown de `JsonlPeer`, paridade `git diff` em `P4`, formato `stream-json` de `N2`, isolamento de estado por sessão no normalizador e monotonicidade do Codex).

### Estimativas Recalibradas por Fase (Execução SDD Ativa)

| Fase | Escopo (Tarefas) | Estimativa Exploratória Original (soma manual) | Estimativa Recalibrada Pós-M0 (SDD ativa) | Concentração de Complexidade e Pontos de Atenção |
|---|---|---|---|---|
| **v0.1** | **17 tarefas** (`T1.1`–`T1.17`) | ~70–130 h | **~12–18 h** | **`T1.6`** (shell Tauri v2 + supervisor do daemon + navegação/configs), **`T1.10`** (Explorador Agent-Aware + CodeMirror 6 + `@codemirror/merge`), **`T1.14`** (`report.build` + visão "Tarefas & Relatórios"), além do endurecimento de **`T1.3`** pela Ressalva #2. |
| **v0.2** | **11 tarefas** (`T2.1`–`T2.11`) | ~60–115 h | **~14–22 h** | **`T2.1`** (Gemini Dock Win32/DWM + detecção de HWND + Docked Compact Mode + aviso da Ressalva #3), **`T2.4`–`T2.6`** (3 adaptadores ao vivo + baterias **5/5 leitura** da Ressalva #1 + guards da Ressalva #2) e **`T2.10`** (`harness-bridge` MCP + Handoff Capsule + revisão cruzada). |
| **v0.3** | **8 tarefas** (`T3.1`–`T3.8`) | ~45–85 h | **~12–18 h** | **`T3.1`–`T3.2`** (worktrees `single-writer` + cartões de aprovação unificados nos 3 provedores + baterias **5× kill+resume escrita** da Ressalva #1), **`T3.4`** (Orquestrador configurável), **`T3.6`** (radar de cache + experimento pareado ≥ 10 pares) e **`T3.7`** (Cockpit PTY). |
| **Total v0.1–v0.3** | **36 tarefas** | ~175–330 h | **~38–58 h** | Execução sequencial por gates (`Gate v0.1` → `Gate v0.2` → `Gate v0.3`), reservando margem para verificação ao vivo com os 3 CLIs e QA manual no Windows 11. |

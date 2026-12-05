# M0.4 — Resultados dos Probes Antigravity (`agy 1.5.23` / ACP `1.5.24`)

- **Data:** 2026-12-04
- **Binário:** `agy 1.5.23` (`C:\Users\PrgLu\AppData\Local\agy\bin\agy.exe`); servidor `agy acp` reporta `Antigravity ACP Server 1.5.24`
- **Atestado de cobrança:** Assinatura **Google AI Pro** com **`AI Credit Overages = Never`** confirmado pelo usuário (também observado `remaining_credits: 0` em `/credits`)
- **Modelo usado nos turnos:** `gemini-4-hydrogen` com `--effort low` (cota Gemini incluída; modelos 3P não foram invocados)
- **Sandbox:** `C:\hs-poc\sandbox`
- **Evidências NDJSON:** `C:\hs-poc\evidence\2026-12-04\agy-*.ndjson`, `agy-*.summary.json` e `agy-P13-usage-{1..3}.json`
- **Status geral da M0.4:** **✅ Homologação completa (`P1`–`P13`, `N1`–`N4`), com contingência registrada em `P12` headless MCP.**

---

## 1. Matriz de Evidências (`P1`–`P13`, `N1`–`N4`)

| ID | Cenário | Status | Evidência / Resultado Verificado |
|---|---|---|---|
| **P1** | `/usage` ×3 + `models` + `/effort` + `/credits` | ✅ PASS | `agy models` (exit 0), `/effort` (`adjustable: true`, `low/medium/high/xhigh`), `/credits` (`remaining_credits: 0`); `/usage` ×3 com schema JSON 100% estável, `num_turns: 0`, `total_tokens: 0` e **`zeroNewConversations: true`** (`beforeCount: 3`, `afterCount: 3`). |
| **P2** | Turno somente leitura headless (`--mode plan --sandbox`) | ✅ PASS | `exitCode: 0`, `sandboxClean: true`, `stepUsageSum == resultUsage` (`input: 13409`, `output: 568`, `thinking: 450`, `cacheRead: 0`, `total: 13977`). |
| **P3** | Multi-turno `--input-format stream-json` | ✅ PASS | 2 turnos no mesmo processo (`event: "user"` + `message: { role: "user", content }`), `conversation_id` estável (`286d89b0-...`), `result[1]` (`13386/72/70/0/13458`) → `result[2]` acumulado (`16374/96/92/11337/16470`), `deltaTurn2 == step_update` turno 2 (`2988/24/22/11337/3012`). |
| **P4** | Retomada com `--conversation <id>` | ✅ PASS | `conversation_id` preservado (`2dc36d82-...`); turno 2 imprime somente a nova resposta (`RESUMED_OK`); **`result.usage` permanece acumulado após retomada** (`13385 + 2346 = 15731` input, `81 + 37 = 118` output, `0 + 11336 = 11336` cache_read). |
| **P5** | ACP `initialize` + `session/new` | ✅ PASS | `agentInfo: Antigravity ACP Server 1.5.24`; expõe `configOptions` (`model`, `thought_level`: `low/medium/high/xhigh`, `mode`: `default/accept-edits/auto/plan`) e `sessionCapabilities` (`load`, `resume`, `list`, `close`, `fork`). |
| **P6** | ACP edição com `session/request_permission` | ✅ PASS | Com `deny`: `permissionRequestsOnDeny: 1`, `sandboxCleanAfterDeny: true`. Com `allow`: `permissionRequestsOnAllow: 1`, `diffNonEmptyAfterAllow: true` (`+// m0-acp-p6-probe` em `src/contracts/order.ts`). |
| **P7** | ACP `session/cancel` | ✅ PASS | `stopReason: "cancelled"` com latência de **`28 ms`** (< 5.000 ms). |
| **P8** | ACP `usage_update` + `promptResult.usage` | ✅ PASS | **`turnTokenUsage: supported` no ACP!** Emite `session/update` (`usage_update` com `used: 12294`, `size: 1048576`) e retorna `promptResult.usage` estruturado (`inputTokens: 11918`, `outputTokens: 376`, `thoughtTokens: 313`, `cachedReadTokens: 0`, `totalTokens: 12294`). |
| **P9** | 2 turnos multi-passo (`result.usage` vs `step_update.usage`) | ✅ PASS | Turno 1 (3 passos) `result[1] = 18187/678/326/22994/18865`; Turno 2 (1 passo) `result[2] = 21216/723/368/35034/21939`; `deltaTurn2 = 3029/45/42/12040/3074` == `step_update` do turno 2 e `stepUsageSum == result[2]` com exatidão de 100%. |
| **P10** | Retomada `--conversation <id>` (memória de contexto) | ✅ PASS | Turno 2 recuperou o token secreto da conversa retomada (`turn2ContainsToken: true`, `turn1ContainsAck: true`). |
| **P11** | Modelos oferecidos no `agy acp` para cliente próprio | ✅ PASS | Retornou 20 slugs + 8 opções de modelo, incluindo Gemini (`gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`, `Orchestrator`) e também modelos 3P (`claude-opus-5-5`, `claude-sonnet-5-5`) na listagem de `session/new` (`_meta.antigravity.tier.id: "g1-pro-tier"`). |
| **P12** | MCP em ACP e headless | ✅ ACP / ⚠️ Headless | **ACP:** `session/new { mcpServers }` conectou, descobriu e invocou `tools/call` (`mcp_hs_m0_probe_mcp_hs_m0_ping` → `"M0_MCP_PING_OK"`). **Headless:** `--settings '{"mcpServers":...}'` retornou `Error: --settings: unknown setting "mcpServers"` (MCP em headless usa registro via `agy mcp add`, não `--settings`). |
| **P13** | `/usage` ×3 JSON bruto | ✅ PASS | Salvos em `agy-P13-usage-{1..3}.json`; buckets reais: `Gemini Models` (`gemini-weekly`, `gemini-5h`) e `Claude and GPT models` (`3p-weekly`, `3p-5h`), todos com `remaining_fraction` e `reset_time` ISO-8601 (`1970-01-01T00:00:00Z` quando intacto). |
| **N1** | `--model inexistente` | ✅ PASS | `exitCode: 1` e status de erro sem fallback silencioso. |
| **N2** | `/usage` dentro de `--input-format stream-json` | ✅ PASS | `exitCode: 2` com `event: "init"` seguido de `event: "result"` (`status: "ERROR"`, `num_turns: 0`, `total_tokens: 0`, `finished_reason: "error"`, `error: "/usage is answered by the CLI itself and is unavailable with --input-format stream-json; run it as its own --print /usage invocation"`). |
| **N3** | Soft-deny em headless (`exit 0`) | ✅ PASS (`tool_denied`) | Detectado tanto em `run_command` (stderr `"jetski: no output produced — a tool required the \"command\" permission..."` + `result.denied_actions: [{"action":"command","display_name":"Bash"}]`) quanto em `--mode plan` (`TOOL_ERROR` `Permission denied`), ambos com `exitCode: 0` e `sandboxClean: true`. **Alerta de segurança:** sem `--mode plan`, `agy -p --sandbox` padrão (`permission_mode: "request-review"`) **permitiu** `write_file` no workspace — modo read-only headless exige sempre `--mode plan`. |
| **N4** | Interrupção por `SIGINT` / kill | ✅ PASS | Processo encerrou em **`25 ms`** (`signal: "SIGINT"`, `exitedGracefullyOnSigint: true`). |

---

## 2. Achados Empíricos Críticos para o Adaptador e Normalizador (`1.5.23` / ACP `1.5.24`)

1. **Aritmética de tokens comprovada (headless `stream-json`):**
   - Envelope real: `{"event":"step_update","step_update":{...,"usage":{...}}}` e `{"event":"result","result":{...,"usage":{...}}}`.
   - `result.usage` é **sempre acumulado por conversa** (tanto em multi-turno `--input-format stream-json` quanto após `--conversation <id>`). Delta do turno `t` = **`result[t] - result[t-1]`**.
   - **`input_tokens` exclui `cache_read_tokens`** e **`output_tokens` inclui `thinking_tokens`** (`total_tokens = input_tokens + output_tokens`), tanto em `step_update` quanto em `result`.
2. **Aritmética de tokens no ACP (`1.5.24`):**
   - `session/prompt` retorna `usage: { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens, thoughtTokens, totalTokens }` onde `totalTokens = inputTokens + cachedReadTokens + outputTokens` (portanto `inputTokens` continua excluindo `cachedReadTokens` e `outputTokens` continua incluindo `thoughtTokens`).
   - Como ACP suporta `turnTokenUsage`, `session/request_permission`, `session/cancel` (28 ms) e `mcpServers` por sessão (`P12`), **`agy acp` é plenamente viável tanto para escrita com aprovação quanto para execuções medidas com MCP (`harness-bridge`)**.
3. **Formato de entrada `--input-format stream-json`:** requer `{"event":"user","message":{"role":"user","content":"..."}}` (e `-p=` no fim da linha de comando para que `-p` não consuma `--model`).
4. **Read-only headless exige `--mode plan`:** omitir `--mode plan` (mesmo com `--sandbox`) permitiu `write_file` dentro do workspace em `N3` inicial; para `permissionProfile: 'read-only'` no headless, `--mode plan` é obrigatório (ou usar ACP negando `session/request_permission`).
5. **CLI flags em `1.5.23`:** `agy models` e `agy conversations list` **não** aceitam `--output-format json` (saem com erro de flag). Somente `-p "/usage"`, `-p "/effort"` e `-p "/credits"` usam `--output-format json`.

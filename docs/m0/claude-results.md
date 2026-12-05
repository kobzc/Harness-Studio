# M0.5 — Resultados dos Probes Claude Code (`2.1.334`)

- **Data:** 2026-12-04
- **Binário:** `2.1.334 (Claude Code)` (`C:\Users\PrgLu\AppData\Local\Microsoft\WinGet\Packages\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\claude.exe`)
- **Atestado de cobrança:** Assinatura autenticada via `claude auth login` (sem `setup-token`), **Extra Usage / usage credits desativado** confirmado pelo usuário (também confirmado no payload `rate_limit_event`: `overageStatus: "rejected"`, `overageDisabledReason: "org_level_disabled"`, `isUsingOverage: false`).
- **Modelo usado nos turnos:** `haiku` (`fable` estritamente bloqueado)
- **Sandbox:** `C:\hs-poc\sandbox` (`~/.claude/settings.json` nunca modificado)
- **Evidências NDJSON:** `C:\hs-poc\evidence\2026-12-04\claude-*.ndjson` e `claude-*.summary.json`
- **Status geral da M0.5:** **✅ 11/11 cenários aprovados (`C-P0`–`C-P8`, `C-N1`, `C-N2`).** Nenhuma edição em `~/.claude/settings.json`, zero cobrança adicional.

---

## 1. Matriz de Evidências (`C-P0`–`C-P8`, `C-N1`–`C-N2`)

| ID | Cenário | Status | Evidência / Resultado Verificado |
|---|---|---|---|
| **C-P0** | `--version` + `--help` (matriz de flags) | ✅ PASS | `2.1.334 (Claude Code)`; **14/14 flags confirmadas**, incluindo **`--restricted` (`restrictedFlag: supported`)**, `--strict-mcp-config`, `--permission-prompts` (e `--permission-prompt-tool` confirmado em runtime no `C-P8`). |
| **C-P1** | Turno read-only blindado (`--restricted --permission-mode plan --tools "Read,Grep,Glob"`) | ✅ PASS | `exitCode: 0`, `sandboxClean: true`; `system/init` reportou `model: "claude-haiku-5-5"`, `permissionMode: "plan"`, tools restritas a `Glob/Grep/Read` (+ MCP cloud `claude.ai Claude Docs` — usar `--strict-mcp-config` para isolar também MCPs); `rate_limit_event` emitido (`five_hour: 0.88`, `seven_day: 0.10`, `overageStatus: "rejected"`). |
| **C-P2** | Multi-turno `--input-format stream-json` (2 mensagens) | ✅ PASS | `resultCount: 2` na mesma `session_id` (`ff4085cd-...`), `sandboxClean: true`. **`result.usage` é delta por turno** (turno 1 `output: 188`, turno 2 `output: 111`), enquanto **`result.modelUsage` é acumulado na sessão** (`188 → 299`, `cacheRead: 9832 → 30379`) e **`result.model_usage_since_last_result` traz o delta por turno quebrado por modelo**. |
| **C-P3** | Retomada `--resume <session_id>` + 1 turno | ✅ PASS | `session_id` preservada (`93421602-...`), `sandboxClean: true`. Após retomada, `result.usage` continua **delta por turno** (`output: 160`, depois `38`), enquanto `result.modelUsage` continua **acumulado da sessão** (`160 → 198`, `cacheRead: 10802 → 20977`). |
| **C-P4** | Interrupção via control request | ✅ PASS | `exitedAfterControlRequest: true`, `killFallbackUsed: false`, latência **`933 ms`** (< 5.000 ms), `resultSubtypes: ["error_during_execution"]`. |
| **C-P5** | `rate_limit_event` no stream | ✅ PASS | Emitiu `rate_limit_info` com `unifiedWindows.five_hour` (`utilization: 0.89`, `resetsAt: 1796431200`), `unifiedWindows.seven_day` (`utilization: 0.1`, `resetsAt: 1797019200`), `overageStatus: "rejected"`, `overageDisabledReason: "org_level_disabled"`, `isUsingOverage: false`. |
| **C-P6** | `-p "/usage" --output-format json` e `stream-json` | ✅ PASS | **Responde com ZERO turnos (`num_turns: 0`, `duration_api_ms: 0`, `total_cost_usd: 0`, `local_command: "usage"`)!** Não traz objeto `usage_report`, mas devolve texto estruturado em `result`: `"Current session: 89% used · resets ..."`, `"Current week (all models): 10% used · resets ..."`. |
| **C-P7** | `.claude/settings.json` do sandbox com `statusLine` | ✅ PASS | Sessão interativa do usuário em `C:\hs-poc\sandbox` renderizou `HS Haiku 5.5 \| 5h:4% \| 7d:11% \| ctx:4%`. `--collect-inbox` coletou **3 entradas** em `%LOCALAPPDATA%\HarnessStudio\inbox\statusline-*.ndjson` com `hasFiveHour: true` (`used_percentage: 4`, `resets_at: 1796449800`), `hasSevenDay: true` (`used_percentage: 11`, `resets_at: 1797019200`), `hasPromptCache: true`, `fast_mode: false`, `version: "2.1.334"`. `~/.claude/settings.json` intocado. |
| **C-P8** | `--permission-prompt-tool mcp__hs__permission_prompt` | ✅ PASS | `permissionPromptCallCount: 1` (ferramenta `Edit` em `README.md`); stub respondeu `{ behavior: "deny", message: "Denied by M0 C-P8 stub" }`; Claude respeitou a negação e manteve **`sandboxClean: true`**. |
| **C-N1** | `CLAUDE_CONFIG_DIR=<tmp vazio>` | ✅ PASS (`blocked:auth`) | `exitCode: 1`, `api_error: "no_credential"`, `result: "Not logged in · Please run /login"`, `anthropicApiKeyPresentInChildEnv: false`. |
| **C-N2** | `--model hs-nonexistent-model-xyz-999` | ✅ PASS | `exitCode: 1`, `api_error_status: 404`, `api_error_type: "not_found_error"`, sem fallback silencioso. |

---

## 2. Achados Empíricos Críticos para o Adaptador e Normalizador (`2.1.334`)

1. **Aritmética de tokens comprovada (`C-P1`, `C-P2`, `C-P3`, `C-P8`):**
   - `result.usage` é **delta do turno**; `input_tokens` exclui `cache_read_input_tokens` e `cache_creation_input_tokens` (`totalIn = input + cacheRead + cacheWrite`).
   - **`result.modelUsage` é ACUMULADO na sessão (inclusive após `--resume`)!** Somar `result.modelUsage` entre turnos duplicaria tokens.
   - **`result.model_usage_since_last_result` é o DELTA DO TURNO quebrado por modelo** (com `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `thinkingTokens`, `cacheCreationEphemeral5mInputTokens`, `cacheCreationEphemeral1hInputTokens`). O normalizador Claude `2.1.334` deve usar `model_usage_since_last_result` quando presente, com fallback para `modelUsage[t] - modelUsage[t-1]` na mesma sessão!
2. **Roteamento interno em `--permission-mode plan`:** Embora `system/init` tenha reportado `model: "claude-haiku-5-5"`, nas execuções com `--permission-mode plan` (`C-P1`, `C-P2`, `C-P3`) as mensagens `assistant` e `modelUsage` registraram `claude-sonnet-5-5` (mesmo com `subagent_stats.spawned: 0`), enquanto `C-P8` (sem `plan`) executou `claude-haiku-5-5`. Documentar em M0.8 e tratar `isSubagent` com atenção ao `model !== init.model`.
3. **Leitura de cota sem turno (`C-P6`) + passiva em stream (`C-P5`):**
   - `claude -p "/usage" --output-format json` funciona com **`num_turns: 0`** e `local_command: "usage"`, permitindo leitura ativa sob TTL sem gastar turno (além do `rate_limit_event.rate_limit_info.unifiedWindows` estruturado que chega automaticamente em cada turno).
4. **Isolamento de MCP em read-only:** `--restricted` remove ferramentas de shell e `WebFetch` e ignora settings locais/usuário, mas manteve o servidor cloud `claude.ai Claude Docs`; adicionar `--strict-mcp-config` no adaptador T2.5 quando quiser sessão estritamente sem MCPs externos.

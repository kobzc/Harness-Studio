# M0.3 — Resultados dos Probes Codex (`codex-cli 0.173.0`)

- **Datas das execuções:** 2026-12-03 (cenários sem turno + bloqueio natural de janela 5h) e 2026-12-04 (cenários com turno após reset da janela 5h)
- **Binário:** `codex-cli 0.173.0` (`C:\Users\PrgLu\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe`)
- **Modelo usado nos turnos:** `gpt-6-luna` (`defaultServiceTier: null`, esforço `low`, estritamente dentro da cota incluída da assinatura ChatGPT Team)
- **Sandbox:** `C:\hs-poc\sandbox` (commit inicial `183f9ce`)
- **Evidências NDJSON:** `C:\hs-poc\evidence\2026-12-03\codex-*.ndjson` e `C:\hs-poc\evidence\2026-12-04\codex-*.ndjson` (+ `*.summary.json`)
- **Bindings estáticos:** `packages/core/src/adapters/codex/generated/0.173.0/` e `C:\hs-poc\schemas\codex-0.173.0\`
- **Status geral da M0.3:** **✅ 16/16 cenários aprovados (`P1`–`P12`, `N1`–`N4`).** Nenhuma compra de créditos, API paga ou cobrança adicional foi acionada.

---

## 1. Matriz de Evidências (`P1`–`P12`, `N1`–`N4`)

| ID | Cenário | Status | Evidência / Resultado Verificado |
|---|---|---|---|
| **P1** | `account/read` | ✅ PASS | `accountType: "chatgpt"`, `planType: "team"`, `requiresOpenaiAuth: true`, `hasUserId: true`. E-mail redigido como `"[REDACTED]"` no NDJSON (`2026-12-03`). |
| **P2** | `model/list` (visíveis) | ✅ PASS | 8 modelos visíveis retornados com `supportedReasoningEfforts`, `serviceTiers`, `additionalSpeedTiers` e `defaultServiceTier` (`2026-12-03`). |
| **P3** | Turno trivial read-only (`gpt-6-luna low`) | ✅ PASS | `turnStatus: "completed"` em 12,8 s; `turnIdMatches: true`; `reasoningSubsetOk: true`; 2 passos no turno com `total: { totalTokens: 41039, inputTokens: 40931, cachedInputTokens: 13184, outputTokens: 108 }` e `last: { totalTokens: 20587, inputTokens: 20531, outputTokens: 56 }` (`2026-12-04`). |
| **P4** | Edição de 1 arquivo + paridade de diff | ✅ PASS | `turnStatus: "completed"` em 15,0 s; `fileChangeCompletedCount: 1`; `turnDiffUpdatedCount: 2`; `turn/diff/updated` (`f5f1c1a..2eab27b`, `+// m0-p4-probe`) idêntico ao `git diff` em `src/contracts/order.ts` (`2026-12-04`). |
| **P5** | Aprovação (`decline` preserva arquivo) | ✅ PASS | Server request `item/commandExecution/requestApproval` recebida e respondida com `{ decision: "decline" }`; `sandboxCleanAfterDecline: true` (`git status --porcelain` vazio) (`2026-12-04`). |
| **P6** | `turn/interrupt` durante comando longo | ✅ PASS | `turnStatus: "interrupted"` com latência de **`107 ms`** (< 5.000 ms) (`2026-12-04`). |
| **P7** | Kill mid-turn + `thread/resume` (5 reps) | ✅ PASS | **5/5 repetições** encerraram o processo no meio do turno e retomaram a thread com `resumedTurnsCount: 1`, `resumedTurnStatuses: ["interrupted"]`, `markerOccurrences: 0` e **`duplicateWrite: false`** (`2026-12-04`). |
| **P8** | `account/rateLimits/read` + push | ✅ PASS | Capturado tanto em saturação (`2026-12-03`: `primary.usedPercent: 100`, `ordinaryUsageAllowed: false`, `resetsAt: 1796350394`, `secondary.usedPercent: 47`) quanto após reset (`2026-12-04`: `primary.usedPercent: 0`, `ordinaryUsageAllowed: true`, `secondary.usedPercent: 53`, `credits: { hasCredits: false, balance: "0" }`). Push `account/rateLimits/updated` recebido em ambas (`count: 1`). |
| **P9** | Stream de notificações / duplicatas | ✅ PASS | 39 notificações em turno completo (`0` duplicatas exatas), com `thread/tokenUsage/updated`, `account/rateLimits/updated`, `turn/completed`, `hook/started`/`hook/completed` (`2026-12-04`). |
| **P10** | 2 turnos na mesma thread (`last` vs delta de `total`) | ✅ PASS | Turno 1 `total: 20336` (`input: 20331`, `cached: 20096`, `output: 5`); Turno 2 `total: 40769` (`input: 40758`, `cached: 40192`, `output: 11`); delta `total[2] - total[1] = 20433` == `turn2.last = 20433` (`turn2LastEqualsTotalDelta: true`) (`2026-12-04`). |
| **P11** | `CODEX_HOME=<tmp vazio>` | ✅ PASS (`blocked:auth`) | `requiresOpenaiAuth: true`, `hasAccount: false` → mapeado para `blocked:auth` sem tentar API key (`2026-12-03`). |
| **P12** | `model/list` esforços, velocidades e `gpt-6-luna` | ✅ PASS | Todos os 4 alvos presentes e visíveis (`hidden: false`): `gpt-6-luna` (`defaultServiceTier: null`, `low..max`), `gpt-6.1-terra` (`defaultServiceTier: "priority"`, `low..ultra`), `gpt-6.2-sol` (`isDefault: true`, `defaultServiceTier: null`, `low..ultra`), `gpt-6.2-astra` (`defaultServiceTier: "priority"`, `low..ultra`) (`2026-12-03`). |
| **N1** | `turn/start` com modelo inexistente | ✅ PASS | Turno falhou sem fallback silencioso com `codexErrorInfo: "modelNotFound"` (`"The 'hs-nonexistent-model-xyz-999' model is not supported..."`) (`2026-12-03`). |
| **N2** | `turn/start` com esforço não suportado | ✅ PASS | Turno falhou com erro HTTP 400 `invalid_request_error`: `"Invalid value: 'unsupported-effort-xyz'. Supported values are: 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', and 'max'."` (`2026-12-04`). |
| **N3** | Guarda `guardedPeer` (métodos proibidos) | ✅ PASS | `account/rateLimitResetCredit/consume` e `account/sendAddCreditsNudgeEmail` bloqueados antes da escrita com `bytesWritten: 0` (`2026-12-03`). |
| **N4** | Sem login → `blocked:auth` | ✅ PASS (`blocked:auth`) | Confirmado com `CODEX_HOME` vazio (`requiresOpenaiAuth: true`, `hasAccount: false`) (`2026-12-03`). |

---

## 2. Achados Empíricos Críticos para o Adaptador e Normalizador (`0.173.0`)

1. **Aritmética de tokens comprovada (`P3` + `P10`):**
   - `inputTokens` **inclui** `cachedInputTokens` (ex. `P10` turno 1: `inputTokens = 20331`, `cachedInputTokens = 20096`, `outputTokens = 5`, `totalTokens = 20336 = 20331 + 5`). Portanto, para `TokenUsage.input` (não cacheado), a regra Codex `0.173.0` é **`input = inputTokens - cachedInputTokens`**, `cacheRead = cachedInputTokens`, `cacheWrite = cacheWriteInputTokens`, `output = outputTokens`, `reasoning = reasoningOutputTokens`.
   - Em turnos multi-passo (`P3`), `thread/tokenUsage/updated` dispara **uma vez por chamada ao modelo**: `last` reflete apenas o último passo interno, enquanto `total` acumula toda a thread. Portanto, o delta exato de um turno completo é sempre **`delta(t) = lastEventOfTurn(t).total - lastEventOfTurn(t-1).total`** (idempotente em notificações repetidas!).
2. **`planType: "team"` (ChatGPT Team/Business):** A conta retornou `planType: "team"` (ainda ausente em `PlanId` D.1; incluir `'codex:team'` na revisão de contrato / T1.3).
3. **`defaultServiceTier: "priority"` em `gpt-6.1-terra` e `gpt-6.2-astra`:** O adaptador Codex (T2.4) deve validar/forçar `serviceTier` padrão quando `allow_additional_billing=false` e exigir confirmação para `Fast`/`Ultrafast` (`additionalSpeedTiers`).
4. **Threads efêmeras (`ephemeral: true`):** `thread/start` sem `ephemeral: true` persiste as threads no histórico "Recentes" do aplicativo Codex Desktop (confirmado visualmente pelo usuário em 04/12/2026). Usar `ephemeral: true` em sondagens e sessões descartáveis, mantendo `ephemeral: false` quando `thread/resume` for necessário.
5. **Encerramento limpo com servidores MCP filhos (`session.close()`):** Como o `codex app-server` inicia servidores MCP configurados em `~/.codex/config.toml` que podem herdar descritores de pipe, o encerramento deve destruir `stdout`/`stderr`, invocar `killTree` e limitar a espera de `child.result`.
6. **Interação com hooks globais do usuário:** `codex app-server` executa hooks de `~/.codex/hooks.json` (`sessionStart`, `userPromptSubmit`, `preToolUse`, `postToolUse`, `stop`). Em `P4`, um hook `preToolUse` de shell do usuário bloqueou `commandExecution`, enquanto edição direta via `apply_patch` emitiu `item/completed{fileChange}` + `turn/diff/updated` normalmente em 15 s.

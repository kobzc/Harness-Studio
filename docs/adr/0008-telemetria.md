# ADR-0008 — Telemetria de Tokens, Cotas em 3 Estados e Preços Versionados

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

Cada provedor reporta tokens e limites de assinatura com semântica incompatível:
- No **Codex `0.173.0`**, `inputTokens` inclui `cachedInputTokens` e `thread/tokenUsage/updated` emite múltiplos passos por turno (`total` acumulado na thread e `last` apenas do último passo).
- No **Antigravity `1.5.23` headless**, `result.usage` é sempre acumulado por conversa (inclusive após `--conversation <id>`), `input_tokens` exclui `cache_read_tokens` e `output_tokens` inclui `thinking_tokens`; já no **ACP `1.5.24`**, `promptResult.usage` é por turno e `usage_update` é métrica de janela de contexto.
- No **Claude `2.1.334`**, `result.usage` é delta do turno, `result.modelUsage` é acumulado por sessão (inclusive após `--resume`) e `result.model_usage_since_last_result` traz o delta por turno por modelo — com o detalhe adicional de que `--permission-mode plan` roteou `haiku` → `claude-sonnet-5-5`.

Além disso, planos diferentes têm janelas distintas (alguns não possuem janela de 5h) e falhas de coleta nunca podem parecer `0%` livre ou usado.

## Decisão

1. **Ledger registra somente o delta por turno:** `TokenUsage` (`input`, `cacheRead`, `cacheWrite`, `output`, `reasoning`) representa sempre o consumo incremental de um turno, onde `input` é **não cacheado** e `reasoning` é informativo (`reasoning <= output`, nunca somado ao total). `dedup_key` único no SQLite e upsert idempotente por `(threadId, turnId)` impedem duplicação em notificações repetidas ou reinícios.
2. **Regras aritméticas como dados versionados (`ARITHMETIC_RULES`):** toda normalização resolve `(provider, cliVersion, eventType)` contra tabela declarativa travada pelas **15 fixtures da M0** (`codex-0.173.0:total-delta`, `agy-1.5.23:cumulative-result`, `agy-acp-1.5.24:per-turn`, `claude-2.1.334:model-usage-delta`). Tuplas desconhecidas retornam `arithmetic: 'unverified'` (`verified: false`) sem assumir fórmula às cegas.
3. **Cotas em 3 estados explícitos (`QuotaWindowSchema`):**
   - `observed`: leitura válida com número e `resetsAt`;
   - `unavailable`: erro, schema alterado (`schema drift`), ausência de login ou campo ausente (`field_missing`) → `usedPct` e `remainingFraction` são obrigatoriamente `null`, com `reason` não vazio e preservação de `lastValid`; **ausência de dado nunca vira `0%`**;
   - `not_applicable`: derivado exclusivamente da tabela de planos documentada (ex.: janela `5h` em `codex:pro`, `antigravity:free|plus`, `claude:ultra`).
4. **Grandezas estritamente separadas:** `task_tokens`, `observed_account_quota_delta`, `api_equivalent_usd` e `credit_equivalent` nunca são somados nem convertidos entre si. Como ChatGPT e Claude web compartilham franquia (`officialChatSharesQuota: supported`), o delta de cota observado é tratado com sinalização de concorrência (`weak`).
5. **Preços versionados:** tabela `price_tables` com chave `(provider, native_model_id, effective_from, effective_to, context_tier, op_type)` e seed inicial `price_table_version: "2026-12-01"` para reprodutibilidade histórica.

## Consequências

- **Positivas:**
  - Replay determinístico das 15 fixtures reais M0 garante 100% de igualdade contra o oráculo do próprio provedor antes de qualquer mudança nos normalizadores.
  - Mudanças futuras de CLI ficam isoladas em novas regras versionadas sem quebrar históricos antigos.
- **Negativas / Trade-offs:**
  - Toda nova versão de CLI com alteração no formato de tokens exige capturar fixture e registrar nova regra em `ARITHMETIC_RULES` antes de receber `verified: true`.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Fórmula única genérica de tokens para todos os provedores** | Causaria dupla contagem no `result.usage` do Antigravity e no `modelUsage` do Claude, além de contar cache duas vezes no Codex. |
| **Exibir `0%` quando `/usage` ou `rateLimits/read` falha** | Induz o usuário e o orquestrador a achar que a cota está 100% livre quando a coleta está quebrada. |
| **Misturar preço de API com gasto real da assinatura** | Distorce a economia real das assinaturas mensais e cria falsos comparativos. |

## Evidências M0

- Regras e normalizadores: [`packages/core/src/telemetry/arithmetic-rules.ts`](../../packages/core/src/telemetry/arithmetic-rules.ts), [`codex.ts`](../../packages/core/src/telemetry/normalize/codex.ts), [`antigravity.ts`](../../packages/core/src/telemetry/normalize/antigravity.ts), [`claude.ts`](../../packages/core/src/telemetry/normalize/claude.ts).
- **15/15 fixtures** com replay 100% idêntico ao oráculo em [`packages/core/test/contract/replay.test.ts`](../../packages/core/test/contract/replay.test.ts).
- Contratos de cota em 3 estados e `TokenUsage`: [`packages/protocol/src/quota.ts`](../../packages/protocol/src/quota.ts) e [`packages/protocol/src/usage.ts`](../../packages/protocol/src/usage.ts).

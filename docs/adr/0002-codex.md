# ADR-0002 — Adaptador OpenAI Codex (`codex app-server`)

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

O Harness Studio precisa integrar a assinatura ChatGPT/Codex do usuário preservando o harness oficial, leitura precisa de cotas, aprovação interativa de comandos/edições, eventos de diff, interrupção rápida e contabilização exata de tokens. Também precisa respeitar os limites contratuais da OpenAI para apps open-source locais (`app-server` vs. `Sign in with ChatGPT` / SIWC).

Durante a M0.3, a homologação contra `codex-cli 0.173.0` trouxe descobertas empíricas concretas sobre `planType`, `serviceTier`, histórico persistente do Codex Desktop e aritmética de tokens multi-passo.

## Decisão

1. **Modalidade oficial:** acionar `codex app-server --stdio` como processo filho gerenciado por `JsonlPeer` com `omitJsonrpc: true` (formato JSONL real do `app-server`).
2. **Bindings tipados versionados por CLI:** gerar e versionar no repositório os bindings TypeScript oficiais via `codex app-server generate-ts --out packages/core/src/adapters/codex/generated/<versão>` (atualmente `0.173.0`).
3. **Separação protocolar de SIWC:** manter **Sign in with ChatGPT (SIWC)** fora do fluxo principal até eventual adição de chat direto via *Responses API*; o adaptador Codex opera exclusivamente via BYO-CLI `codex app-server` autenticado pelo usuário (`codex login`), nunca via `chatgptAuthTokens`.
4. **Higiene de histórico e encerramento:** usar `ephemeral: true` em `thread/start` para sondagens e sessões descartáveis (evitando poluir "Recentes" do Codex Desktop), reservando `ephemeral: false` para sessões que exijam `thread/resume`. No `session.close()`, destruir `stdout`/`stderr` e invocar `killTree` devido a servidores MCP filhos herdados de `~/.codex/config.toml`.
5. **Guarda de cobrança e modelo:** bloquear no peer (`guardedPeer`) os métodos `account/rateLimitResetCredit/consume` e `account/sendAddCreditsNudgeEmail`, incluir `codex:team` além de `plus`/`pro`, e validar `serviceTier` padrão (já que `gpt-6.1-terra` e `gpt-6.2-astra` reportaram `defaultServiceTier: "priority"` em `0.173.0`).

## Consequências

- **Positivas:**
  - Suporte nativo e 100% verificado a `turn/diff/updated` (paridade 1:1 com `git diff`), `item/*/requestApproval`, `turn/interrupt` (`107 ms`), `thread/resume` (5/5 sem escrita dupla), `account/rateLimits/read` e push `account/rateLimits/updated`.
  - Contrato fortemente tipado contra a versão exata do CLI via `generate-ts`.
- **Negativas / Trade-offs:**
  - Mudanças de protocolo entre versões do `codex-cli` exigem regenerar os bindings para a nova versão.
  - ChatGPT Web compartilha cota com o Codex desde 12/2026 (`officialChatSharesQuota: supported`), tornando o delta de cota da conta sujeito à marcação `weak` quando houver uso concorrente.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **`codex exec` sem `app-server`** | Perde aprovações interativas por server request, `turn/interrupt` controlado, `thread/resume` estruturado e leitura/push nativo de `rateLimits`. |
| **Usar SIWC + *Responses API* no lugar do Codex CLI** | Substituiria o harness oficial do Codex e suas ferramentas/sandbox nativos; reservado apenas se no futuro houver chat direto fora do CLI. |
| **`chatgptAuthTokens` / injeção de OAuth** | Proibido pelas diretrizes de conformidade e pelo ADR-005. |

## Evidências M0

- Relatório completo M0.3 (16/16 aprovados): [`docs/m0/codex-results.md`](../m0/codex-results.md).
- Bindings gerados `0.173.0`: [`packages/core/src/adapters/codex/generated/0.173.0/`](../../packages/core/src/adapters/codex/generated/0.173.0/).
- Guard de métodos proibidos: [`packages/core/src/billing/forbidden.ts`](../../packages/core/src/billing/forbidden.ts) (`N3`, `bytesWritten: 0`).
- 5 fixtures promovidas (`single-turn`, `multi-turn`, `resume`, `interrupt`, `quota-read`): `fixtures/codex/0.173.0/`.

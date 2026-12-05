# ADR-0006 — Guard Central de Cobrança (`allow_additional_billing=false`)

- **Status:** Aprovada com ressalvas (Gate M0 — 2026-12-04)
- **Data:** 2026-12-04

## Contexto

O risco financeiro mais severo ao automatizar CLIs de IA com assinaturas mensais é provocar cobrança silenciosa fora da franquia incluída: variáveis de API (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) herdadas do shell do desenvolvedor, escolha de modelos fora do plano (`fable` no Claude Pro), ativação implícita de modos acelerados (`priority`/`Fast`/`Ultrafast` no Codex), overages ativados na conta Google AI Pro ou chamadas RPC que consumam créditos extras.

A M0.3 confirmou ainda que `gpt-6.1-terra` e `gpt-6.2-astra` retornam `defaultServiceTier: "priority"` em `model/list`, reforçando a necessidade de validação ativa antes do despacho.

## Decisão

Adotar defesa em profundidade com `allow_additional_billing=false` como padrão inviolável:

1. **Sanitização estrita de ambiente (`buildChildEnv`):** todo processo filho nasce a partir de uma allowlist explícita de variáveis de sistema e passa por uma denylist aplicada **tanto sobre `process.env` quanto sobre `extra`**, bloqueando sempre `*_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `GOOGLE_APPLICATION_CREDENTIALS` e `GOOGLE_GENAI_USE_VERTEXAI`.
2. **Guard de métodos RPC proibidos (`guardedPeer`):** `FORBIDDEN_CODEX_METHODS` (`account/rateLimitResetCredit/consume`, `account/sendAddCreditsNudgeEmail`) lança `ForbiddenMethodError` antes de qualquer escrita no stream (`bytesWritten: 0`).
3. **Guard central de cobertura e despacho (`checkCoverage` / `checkDispatch`):**
   - bloquear `fable` / `claude-fable-*` no plano `claude:pro`, inclusive em subagentes (`.claude/agents/*.md`) e modelos alternativos (`fallback`);
   - bloquear despacho automático sempre que a cobertura do modelo/plano for desconhecida ou indeterminada;
   - exigir confirmação humana explícita para velocidades `Fast` / `Ultrafast` no Codex (`additionalSpeedTiers`) e forçar `serviceTier` padrão quando `allow_additional_billing=false` (tratando `defaultServiceTier: "priority"` em `gpt-6.1-terra` e `gpt-6.2-astra`);
   - exigir atestados manuais registrados com data (renovação periódica de 30 dias no app): `AI Credit Overages = Never` para Antigravity e `Extra Usage / usage credits off` para Claude Code.
4. **Falha explícita em modelos/esforços inválidos:** nenhum adaptador faz fallback silencioso para outro modelo (confirmado em `N1`, `N2` e `C-N2`).

## Consequências

- **Positivas:**
  - Elimina risco de cobrança acidental via chave de API do shell, chamada RPC de consumo de crédito ou seleção inadvertida de `fable` no Pro.
  - Política de cobrança permanece auditável e testável unitariamente em `packages/core/src/billing/` e `packages/core/src/proc/env.ts`.
- **Negativas / Trade-offs:**
  - Exige que o usuário registre atestados explícitos na UI (`AttestationCard`) para liberar execução do Antigravity e Claude Code.
  - Caso o usuário realmente deseje rodar `Fast`/`Ultrafast` ou `fable` em conta Max/Ultra, precisa configurar o plano correspondente ou confirmar explicitamente por despacho.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Confiar apenas em prompts ou instruções de sistema para não usar `fable` / `Fast`** | Instruções de prompt não impedem seleção via CLI/subagentes nem protegem contra variáveis `*_API_KEY` herdadas no processo filho. |
| **Passar `process.env` completo para os CLIs filhos** | Qualquer `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` ou `GEMINI_API_KEY` configurada no sistema faria o CLI faturar na API paga sem aviso prévio. |
| **Permitir despacho quando cobertura for `unknown`** | Viola o princípio `allow_additional_billing=false` e expõe a conta a *usage credits* inesperados. |

## Ressalva do Gate M0 (Condição Obrigatória)

- **Ressalva #2 — Avaliação obrigatória de modelo efetivo e `serviceTier`:** o guard central de cobrança (`T1.3`) e os adaptadores (`T2.4`–`T2.6`) **DEVEM** avaliar o **modelo efetivo** e o **`serviceTier`** (cobrindo tanto a divergência empírica do Claude em `--permission-mode plan`, onde `--model haiku` executou como `claude-sonnet-5-5` em `C-P1`–`C-P3`, quanto `defaultServiceTier: "priority"` em `gpt-6.1-terra` e `gpt-6.2-astra` do Codex em `P2`/`P12`), **proibir fallbacks silenciosos** e **bloquear qualquer despacho cuja cobertura na assinatura não possa ser determinada com segurança** sob `allow_additional_billing=false`.

## Evidências M0

- `buildChildEnv` testado em [`packages/core/src/proc/env.test.ts`](../../packages/core/src/proc/env.test.ts).
- `guardedPeer` testado em [`packages/core/src/billing/forbidden.test.ts`](../../packages/core/src/billing/forbidden.test.ts) e validado em `codex-N3` (`bytesWritten: 0`).
- Descoberta `defaultServiceTier: "priority"` em `codex-P2.summary.json`; atestados datados em `C:\hs-poc\evidence\2026-12-04\E0.md`; guarda `fable` validado em `tools/m0/src/claude-probe.test.ts`.

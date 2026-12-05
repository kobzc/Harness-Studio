# ADR-0007 — Papel dos Hooks Nativos (Apenas Observação Fail-Open; Gates no Core)

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

CLIs modernos oferecem hooks nativos e extensões de ciclo de vida (por exemplo `~/.codex/hooks.json` com `hook/started` e `hook/completed` observado em `P9`, ou hooks e `statusLine` em `.claude/settings.json` observados em `C-P0` e `C-P7`). Surge a tentação de colocar bloqueios de escrita, validação de roteamento ou regras de cobrança dentro desses scripts de hook.

Contudo, os testes da M0 mostraram fragilidades claras de depender de hooks para segurança: `--restricted` do Claude Code ignora intencionalmente arquivos `.claude/settings.json` de usuário/projeto/local (`C-P0`), hooks externos no ambiente do usuário podem interferir de forma opaca em execuções (`P4`, onde um hook global `preToolUse` de shell do usuário bloqueou `commandExecution`), e hooks síncronos lentos travam ou atrasam o agente.

## Decisão

1. **Hooks servem exclusivamente para observação (*fail-open*):** coletores baseados em hook ou `statusLine` apenas escrevem eventos estruturados (JSON `{t, payload}`) em arquivos de inbox NDJSON por processo (`%LOCALAPPDATA%\HarnessStudio\inbox\*.ndjson`), completam em `< 300 ms` e sempre saem com código `0` em caso de JSON malformado ou diretório indisponível.
2. **Todos os gates e bloqueios ficam no `harness-core`:** decisões de autorização, locks `single-writer` de worktree, bloqueios de cobrança (`allow_additional_billing=false`), allowlist de provedores por projeto, aprovações interativas (`requestApproval` / `session/request_permission` / `--permission-prompt-tool`) e verificação de entrega (`verify-bundle`) são impostos exclusivamente no `harness-core`, nunca em scripts de hook.
3. **Opt-in sem poluição global:** na M0, nenhum arquivo global (`~/.claude/settings.json` ou `~/.codex/hooks.json`) é alterado; no produto (v0.1+), a instalação de coletor `statusLine` é opt-in explícito, mantendo backup e encadeamento da `statusLine` pré-existente do usuário.

## Consequências

- **Positivas:**
  - Falha ou remoção de um hook nunca quebra execuções do usuário nem compromete a segurança de escrita ou cobrança.
  - Coletores leves (`statusline-collector.mjs`) já validados mantêm latência mínima e zero impacto sobre `~/.claude/settings.json`.
- **Negativas / Trade-offs:**
  - A telemetria proveniente de hooks (`origin: 'hook'`) é oportunista e complementar (ex.: leitura passiva de `rate_limits` via `statusLine`), exigindo fontes primárias independentes no `harness-core`.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Implementar gates de escrita e bloqueio de modelo via hooks de CLI** | `--restricted` ignora settings locais/usuário no Claude Code, Antigravity headless/ACP não oferece contrato uniforme de gate por hook, e hooks são fáceis de contornar ou dessincronizar fora do core. |
| **Gravar coletores automaticamente em `~/.claude/settings.json`** | Viola a regra de consentimento explícito e pode sobrescrever personalizações existentes do usuário. |

## Evidências M0

- `statusline-collector.mjs` testado (fail-open em JSON inválido, stdin aberto e diretório não gravável) em [`tools/m0/src/claude-assets.test.ts`](../../tools/m0/src/claude-assets.test.ts) e validado em sessão real em `C-P7` (`3/3` entradas no inbox, `~/.claude/settings.json` intocado).
- Comportamento de hooks globais observado em `codex-P9` (`3+3` eventos `hook/started`/`hook/completed`) e `codex-P4`: [`docs/m0/codex-results.md`](../m0/codex-results.md).

# ADR-0019 — Modos do Dispatcher, Orquestrador Governado e Política de Roteamento v2

- **Status:** Proposta
- **Data:** 2026-12-07
- **Preserva:** spec v3 §3.2 (ordem de decisão), guard de cobrança (ADR-0006), invariantes de escrita (1 escritor por worktree, aprovação humana)

## Contexto

O Dispatcher da v0.1 é só o Chat Camada 0. O PO quer três modos explícitos (Direto, Orquestrador e Zero-Cota), com escolha de harness, modelo e esforço na caixa de mensagem, sem troca silenciosa e com o Orquestrador obedecendo ao Routing Studio. O `routing.yaml` v1 organiza preferências só por classe (N1–EXC) × provedor, sem papel (implementação, revisão…), orçamento ou alternativas.

## Decisão

### 1. Modos

| Modo | Envio | Fase |
|---|---|---|
| Zero-Cota | `chat.ask` (Camada 0); nunca abre turno | v0.1-R |
| Direto | `dispatch.send` com alvo escolhido pelo usuário | UI + `dispatch.options`/`preview` na v0.1-R; envio na v0.2 |
| Orquestrador | Objetivo enviado a um coordenador que propõe um plano | Copiloto somente leitura na v0.2; escrita e semi-autônomo na v0.3 |

Trocar de modo ou de alvo é estado local da UI. Só o botão de envio dispara RPC.

### 2. Opções vindas do core

`dispatch.options` monta a lista de alvos a partir de `capabilities` (modelos e esforços reais da M0) ∩ allowlist do projeto, avaliados pelo guard e pela cota atual. Cada opção tem `availability ∈ {ok, warn, confirm, blocked, unverified}` e um motivo legível. Exemplos: Fable no Claude Pro → `blocked` (guard); `serviceTier: priority` no Codex → `confirm`; `gpt-6-luna` não confirmado no `model/list` → `unverified`; Antigravity sem leitura de cota → `warn`.

### 3. Sem troca silenciosa

`dispatch.send` executa exatamente o alvo escolhido ou falha com `E_TARGET_UNAVAILABLE` e o motivo. A UI então oferece as alternativas autorizadas, e o usuário escolhe.

### 4. Orquestrador governado

O coordenador recebe apenas a ferramenta MCP `hs_delegate_peer({ role, class, objective, inputs })` (já prevista na spec v3). A cada chamada, o core executa `decideRoute()`, uma **função pura** compartilhada com o simulador do Routing Studio, na ordem:

1. pronto → 2. permissão (allowlist, 1 escritor por worktree) → 3. cota/cobrança (guard, piso de cota, orçamento) → 4. adequação (papel × classe, alternativas) → 5. cache.

O resultado é `{ accepted, target, reason, alternatives }`, gravado como passo do plano. Recusas aparecem no plano com o motivo. O coordenador **propõe**; o core **decide**.

### 5. Despacho manual × automático

O despacho manual (modo Direto) pode escolher fora da preferência, mas **nunca** fora da allowlist, do guard ou dos invariantes de escrita. A decisão automática (Orquestrador) segue a preferência e as alternativas.

### 6. Schema `routing.yaml` v2

```yaml
version: 2
allowed:                       # por projeto
  codex:       [gpt-6.1-terra, gpt-6.2-sol]
  claude:      [claude-haiku-5-5, claude-sonnet-5-5, claude-opus-5-5]
  antigravity: [gemini-4-hydrogen, gemini-4-neon]
plans: { codex: "codex:plus", antigravity: "antigravity:pro", claude: "claude:pro" }
orchestrator: { provider: claude, model: claude-opus-5-5, effort: medium, mode: copilot }
roles:                         # papel × classe → preferido + alternativas
  implementation:
    N2:  { prefer: {codex: {model: gpt-6.1-terra, effort: high}}, alternatives: [claude/claude-sonnet-5-5/medium] }
  review:
    N2:  { prefer: {claude: {model: claude-sonnet-5-5, effort: high}}, alternatives: [codex/gpt-6.2-sol/medium] }
  # planning, analysis, research, tests …
budget: { max_concurrent_sessions: 3, max_depth: 2, max_delegations_per_task: 6, quota_floor_pct: 15 }
review: { independent_session: always, different_provider: preferred }
writes: { single_writer_per_worktree: true, human_approval: required, worktree_isolation: required }   # invariantes: não afrouxáveis
```

- **Migração v1 → v2** é automática e testada. `allowed_providers` + `classes.*.<provider>.model` geram `allowed`. Cada `classes.<N>` vira `roles.*.<N>` com `prefer` igual ao primeiro provedor de `preference`, e os demais viram `alternatives`. `requires_justification` e `requires_confirmation` são mantidos. O arquivo v1 original é salvo como `routing.v1.bak.yaml`.
- `writes.*` são **invariantes**: o validador rejeita qualquer valor que afrouxe a regra, e a UI mostra cadeado.
- `policy_version` continua monotônica no SQLite. O histórico guarda o YAML de cada versão para diff.

## Consequências

- **Positivas:** um único ponto de decisão (core), testável e explicável. O simulador mostra exatamente o que o motor fará.
- **Negativas:** schema novo, com migração e um editor de matriz maior. O Orquestrador depende do servidor MCP do core (v0.2).

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Coordenador chama outros CLIs diretamente | Fura guard, cota e allowlist |
| Escolha automática de alternativa sem avisar | Troca silenciosa, proibida |
| Manter v1 e adicionar papéis em arquivo separado | Duas fontes de verdade para a mesma decisão |

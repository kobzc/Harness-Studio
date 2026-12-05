# ADR-0004 — Adaptador Anthropic Claude Code (`claude -p stream-json`)

- **Status:** Aprovada com ressalvas (Gate M0 — 2026-12-04)
- **Data:** 2026-12-04

## Contexto

O adaptador do Claude Code precisa executar o binário oficial `claude` autenticado na assinatura do usuário sem intermediar OAuth, garantindo modo somente leitura robusto para o Prompt Lab e revisões, multi-turno em processo único, retomada com `--resume`, aprovação interativa de ferramentas na v0.3, interrupção em < 5 s e telemetria sem duplicação.

A M0.5 testou `2.1.334 (Claude Code)` e esclareceu pontos cruciais: presença real de `--restricted`, comportamento de MCPs cloud, diferença entre `result.usage` / `result.modelUsage` / `result.model_usage_since_last_result`, leitura de `/usage` com 0 turnos e roteamento interno de modelo sob `--permission-mode plan`.

## Decisão

1. **Canal de execução:** executar `claude -p --output-format stream-json --input-format stream-json --verbose` sobre `spawnSafe`, sempre com o binário oficial instalado e autenticado pelo usuário (`claude auth login`).
2. **Modo `read-only` blindado:** usar `--restricted --permission-mode plan --tools "Read,Grep,Glob"` somado a `--strict-mcp-config` (para isolar também conectores cloud como `claude.ai Claude Docs` observados em `C-P1` quando não solicitados). Caso versões antigas do CLI (`< v2.1.248`) não tenham `--restricted`, aplicar fallback documentado `--permission-mode plan --tools "Read,Grep,Glob"` (e `--disallowedTools "Edit,Write,Bash,NotebookEdit,WebFetch"` se `--tools` ausente).
3. **Aprovação interativa e MCP:** anexar `harness-bridge` via `--mcp-config` + `--strict-mcp-config`, e na v0.3 interceptar aprovações de escrita via `--permission-prompt-tool mcp__hs__permission_prompt` (validado com sucesso em `C-P8` negando `Edit` e preservando `sandboxClean: true`).
4. **Telemetria sem duplicação e cota híbrida:**
   - usar `result.model_usage_since_last_result` como fonte primária por turno/modelo (com fallback de delta sobre `result.modelUsage` acumulado por `session_id`, evitando soma duplicada entre turnos e após `--resume`);
   - documentar que em `--permission-mode plan`, `--model haiku` roteou execução para `claude-sonnet-5-5` com `subagent_stats.spawned: 0`, ajustando a heurística de `isSubagent` para não depender cegamente apenas de `model !== init.model`;
   - combinar leitura ativa sem turno (`claude -p "/usage" --output-format json`, `num_turns: 0` em `C-P6` sob TTL conservador) com leitura passiva (`rate_limit_event.unifiedWindows` em `C-P5` e coletor `statusLine` opt-in em `C-P7`).
5. **Interrupção e higiene:** interromper turnos ativos via `control_request` no `stream-json` (933 ms em `C-P4`), com `killTree` apenas como fallback. Nunca tocar `~/.claude/settings.json` sem consentimento explícito; qualquer coletor `statusLine` é opt-in e encadeado com backup.

## Consequências

- **Positivas:**
  - Read-only validado com `restrictedFlag: supported` em `2.1.334`, sem escrita no sandbox.
  - Descoberta do `/usage` com `num_turns: 0` + `rate_limit_event` estruturado resolve a observabilidade de cota sem depender de `SDKUsageReport` instável ou gastar turno.
  - `model_usage_since_last_result` garante deltas exatos mesmo com sessões retomadas via `--resume`.
- **Negativas / Trade-offs:**
  - No Windows (`2.1.334`), `sandbox_enabled` iniciou como `false` e não há flag `--sandbox` equivalente à do `agy`, tornando a combinação `--restricted --permission-mode plan --tools --strict-mcp-config` e worktrees isoladas essenciais.
  - Como Claude web/Desktop compartilha franquia com o Claude Code (`officialChatSharesQuota: supported`), uso paralelo no browser afeta a cota observada.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **`claude setup-token` ou Agent SDK com OAuth de assinatura** | Proibido pela conformidade Anthropic (Spec §2) e omite escopo de perfil/cota (`user:profile`). |
| **Somar `result.modelUsage` por turno** | Comprovadamente errado em `C-P2` e `C-P3`: `modelUsage` é acumulado por sessão (inclusive após `--resume`), o que multiplicaria a contagem de tokens. |
| **Apenas `--restricted` sem `--permission-mode plan --tools`** | `--restricted` remove shell/`WebFetch` e settings locais, mas não remove `Edit`/`Write` nem MCPs cloud sem `--strict-mcp-config`. |

## Ressalvas do Gate M0 (Condições Obrigatórias)

- **Ressalva #1 — Cobertura 5/5 de interrupção e retomada:** a retomada `1/1` em modo somente leitura observada em `C-P3` (`--resume`) foi aceita **temporariamente** no Gate M0 e **não** representa cumprimento integral do critério `5/5` por caminho usado.
  - **Pré-condição para v0.2 (`T2.5`):** executar e aprovar bateria **5/5 de retomada em modo somente leitura** antes de ativar o despacho do Claude Code.
  - **Pré-condição para v0.3 (`T3.2`):** executar e aprovar bateria **5× `kill mid-turn + resume` em modo escrita sem escrita duplicada** antes de habilitar execução com escrita no Claude Code.
- **Ressalva #2 — Divergência empírica de modelo em `--permission-mode plan`:** nos ensaios `C-P1`–`C-P3`, a solicitação `--model haiku` (`system/init` reportou `claude-haiku-5-5`) roteou e faturou efetivamente em `claude-sonnet-5-5`. O adaptador (`T2.5`) e o guard central (`T1.3`) **devem** inspecionar o modelo efetivo e o `serviceTier`, rejeitar fallbacks silenciosos e **bloquear qualquer despacho cuja cobertura na assinatura seja indeterminada**.

## Evidências M0

- Relatório completo M0.5 (11/11 aprovados): [`docs/m0/claude-results.md`](../m0/claude-results.md).
- Normalizador e regra `claude-2.1.334:model-usage-delta`: [`packages/core/src/telemetry/normalize/claude.ts`](../../packages/core/src/telemetry/normalize/claude.ts).
- 5 fixtures promovidas (`single-turn`, `multi-turn`, `resume`, `interrupt`, `quota-read`): `fixtures/claude/2.1.334/`.

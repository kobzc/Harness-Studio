# ADR-0018 — Sessões de Agentes e Agent Dock

- **Status:** Proposta
- **Data:** 2026-12-07
- **Substitui:** o "Cockpit de Sessões" como visão isolada (plano v2, T3.x). As regras de eventos honestos e virtualização do plano v2 (T2.3) permanecem.

## Contexto

O PO quer acompanhar até 3 agentes ao mesmo tempo, à direita do workspace, cada um ligado a uma sessão real. Fechar um painel não pode encerrar a sessão, e interromper deve ser uma ação separada. O app não pode inventar progresso nem raciocínio e não pode embutir janelas de outros programas via Win32. O terminal PTY fica para a v0.3.

## Decisão

1. **Sessão é entidade do core.** A tabela `sessions` (migration 003) guarda `id`, `project_id`, `run_id`, `parent_session_id`, `provider`, `requested_model`, `effective_model`, `role`, `effort`, `state`, `worktree`, `created_at` e `ended_at`. Os eventos ficam na tabela `events` já existente, com `session_id`.
2. **Painel é preferência de layout.** `dock.panes` (≤ 3 ids), pesos, recolhidos e maximizado, persistidos por projeto (ADR-0014). Fechar um painel não chama o core.
3. **Estados:** `queued`, `starting`, `running`, `waiting_approval`, `verifying`, `blocked`, `interrupting`, `done`, `failed` e `interrupted`. As transições são validadas no core por uma máquina de estados pura com teste exaustivo.
4. **Eventos normalizados** (`session.event`): `status`, `model.effective`, `output`, `tool.call`, `tool.result`, `file.change`, `approval.request`, `verify`, `usage.turn` e `error`. Os adaptadores (ADR-0002, 0003 e 0004) traduzem o protocolo de cada harness para esses tipos. **Não existe** tipo para raciocínio interno nem progresso estimado.
5. **Modelo efetivo:** quando `model.effective` difere de `requested_model`, o painel destaca a diferença (ressalva #2 do Gate M0).
6. **Interromper:** `sessions.interrupt(id)` com confirmação na UI. O adaptador usa o mecanismo do próprio harness (`turn/interrupt` no Codex, `session/cancel` no ACP, sinal ao processo do Claude), e o estado passa por `interrupting`.
7. **Renderização:** no máximo 3 painéis montados. Eventos paginados (`sessions.events`) e lista virtualizada. A 4ª sessão aberta substitui o painel visível mais antigo, e a sessão dele continua listada em "Sessões".
8. **Reorganização:** arrastar pelo cabeçalho ou usar o menu (subir e descer, para teclado). Os pesos são ajustados por divisores horizontais.

## Consequências

- **Positivas:** o acompanhamento fica ao lado do trabalho, sem trocar de visão. O modelo separa claramente sessão (dado) de painel (vista).
- **Negativas:** uma nova tabela e um novo conjunto de RPCs. Os adaptadores precisam de testes de contrato por tipo de evento (fixtures da M0 já existem).

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Painel por provedor (um Codex, um Claude…) | O PO pediu sessões reais; dois agentes do mesmo harness precisam coexistir |
| Embutir a janela do CLI via `SetParent` (Win32) | Frágil, proibido pela direção do PO |
| Barra de progresso estimada por tempo | Inventaria progresso; o progresso verificável vem de plano, scripts e aprovações |
| Fechar painel = encerrar sessão | Perde trabalho por um gesto de layout |

# ADR-0026: Continuidade por Cota, Fila Persistente e Transferência Entre Harnesses

- **Status:** Proposta (2026-12-09 — aguardando revisão independente e aprovação do PO)
- **Data:** 2026-12-09
- **Complementa:** ADR-0019 (Modos do Dispatcher e Orquestrador Governado), ADR-0021 (Warm Chats e Afinidade de Cache), ADR-0024 (Contexto Autenticado de Provedor)
- **Decisões de produto associadas:** DP-C01, DP-C02, DP-C04

## Contexto

Quem opera múltiplas assinaturas (Antigravity, Codex, Claude Code) enfrenta interrupções frequentes por limite de janela curta (`5h`) ou semanal (`7d`), especialmente no Antigravity. Sem governança explícita de continuidade, o usuário perde o fio da tarefa, precisa reconstruir contexto manualmente em outro harness ou corre risco de dupla escrita, gasto fora da assinatura (`allow_additional_billing=false`) ou retomada em conta errada.

Além disso, o `QuotaScheduler` atual (`packages/core/src/telemetry/quota/scheduler.ts`) apenas faz polling periódico de 60 s sem fila persistente nem revalidação pós-reset, e `decideRoute` (`packages/core/src/routing/decision.ts:172`) ainda fixa o bucket `gemini` para Antigravity sem considerar o bucket `3p` (`3p:5h`/`3p:7d`) nem políticas de continuidade.

## Decisão

### 1. Política explícita de continuidade por projeto e por tarefa (DP-C04)
Estender a política de roteamento (`RoutingPolicyV2` → seção opcional `continuity`, com override por tarefa) com quatro modos explícitos e auditáveis:
1. **`manual_pause`** *(padrão seguro)*: ao detectar exaustão de cota ou piso de cota (`quotaFloor`), pausa a tarefa, grava `TaskCheckpoint`, notifica o usuário e exibe ações claras (transferir para candidato elegível, aguardar reset ou encerrar).
2. **`wait_for_reset`**: enfileira a tarefa em `waiting_quota_reset` no mesmo `(provider, accountRef, bucket)` e **revalida a cota após `resetsAt`**. Permite configurar `resumeAction`:
   - `notify_and_confirm` *(padrão recomendado para escrita e v0.2 inicial)*;
   - `auto_resume_read_only` *(opcional e explícito por projeto, restrito a tarefas `read-only` na mesma conta/geração, nunca em `workspace-write` sem política explícita)*.
3. **`propose_transfer`**: seleciona o melhor candidato alternativo via `decideRoute` (respeitando elegibilidade + adequação + cobertura) e abre imediatamente uma **prévia de transferência** pronta para 1 clique do usuário (nunca substitui provedor/modelo em silêncio — preserva ADR-0019).
4. **`allow_preauthorized_read_transfer`** *(opt-in explícito no projeto, somente `read-only` em v0.2)*: permite transferência automática **somente** quando o usuário pré-autorizou a lista ordenada de destinos aprovados no projeto (provedor, modelo, esforço, piso de cota) e todas as revalidações em tempo de lançamento passam; cada transferência gera evento auditável e notificação visível. Para `workspace-write`, transferência **sempre exige consentimento explícito** (ou regra de orquestrador explicitamente assinada em v0.3 após Gate v0.2).

### 2. Classificação rigorosa de parada por cota vs. outros erros
Uma interrupção só aciona o fluxo de continuidade por cota quando há **sinal verificável**:
- **Sinal primário:** código/evento explícito de rate limit ou exaustão do harness (`rate_limit_event` / `overageStatus: "rejected"` no Claude, erro de quota/rate-limit ou `ordinaryUsageAllowed: false` no Codex, erro de quota / `remaining_fraction == 0` no Antigravity) **OU** queda confirmada em leitura ativa de cota que atinja `0%` ou `quotaFloor`.
- **Sinais que NÃO acionam continuidade por cota:** erro de rede/DNS/timeout (`transient_network_error`), erro de permissão/sandbox (`permission_denied`), `auth_required` / troca de conta (`auth_invalidated`), cancelamento pelo usuário (`user_cancelled`) ou erro de ferramenta/código (`tool_or_runtime_error`). Cada um vai para seu estado honesto com recuperação específica.

### 3. Prova de parada, single-writer fencing e reconciliação pós-interrupção
Antes de qualquer retomada ou transferência:
1. **Prova de parada do predecessor (`predecessor_stop_proof`):** o adaptador precisa confirmar término do turno (`turn/interrupt` → `interrupted`, ACP `session/cancel` → `cancelled`, Claude `control_request` interrupt → encerrado) ou encerramento verificado do processo filho (`exitCode` / PID inexistente na árvore do job Windows). Enquanto a parada não for provada, o estado permanece `stopping_predecessor` e nenhuma outra tentativa pode iniciar.
2. **Fencing token e lock single-writer (`worktree_locks` estendido em `005`):**
   - Tarefas `read-only` permitem leitores simultâneos, mas cada `TaskAttempt` tem `attempt_id` e `fencing_token` monotônico; eventos tardios de uma tentativa encerrada são descartados da mutação de estado (mas preservados no log de auditoria como `late_event_ignored`).
   - Tarefas `workspace-write` (v0.3) exigem worktree dedicada e lock exclusivo `(worktree_path, task_id, writer_run_id, fencing_token)`. O predecessor perde o lock somente após prova de parada + inspeção do estado do worktree (`git status` + `tree_state_hash`).
3. **Reconciliação de efeito de ferramenta desconhecido (`reconciliation_required`):** se a interrupção ou crash ocorrer com um `tool_call` iniciado e sem `tool_result` (ou quando `tree_state_hash_after !== tree_state_hash_before` sem evento de conclusão), o core **bloqueia retomada ou transferência automática**, marca a tarefa como `reconciliation_required`, captura o diff real no Git e exige inspeção/decisão do usuário (aceitar estado atual e gerar checkpoint, reverter alterações pendentes no worktree ou descartar).

### 4. Fila persistente de cota sobrevivendo a restart e hibernação (DP-C02)
- Persistida em `continuity_queue` (migração `005`), vinculada a `(task_id, checkpoint_id, target_provider, expected_account_ref, expected_generation, target_bucket, target_windows_json, earliest_revalidate_at, expires_at, status)`.
- **Regra de honestidade de processo:** o Harness Studio **não promete** executar retomada enquanto o aplicativo/core estiver fechado ou o computador estiver hibernando. Ao reabrir o HS ou detectar salto de relógio/retorno de suspensão do sistema operacional (`wake_detected`), o `ContinuityScheduler` varre a fila persistida, marca itens vencidos além do TTL de validade como `expired_needs_review` e agenda **revalidação ativa** dos itens cujo `earliest_revalidate_at <= now`.
- **`resetsAt` é apenas gatilho de nova leitura:** quando o timer dispara (com jitter de +5 s a +15 s após `resetsAt` para evitar corrida com o servidor do provedor), o HS lê a cota real do `(provider, accountRef, bucket)` e **revalida todas as janelas aplicáveis** (ex.: `5h` **e** `7d`). Se `5h` resetou mas `7d` continua esgotada (ou `remaining < quotaFloor`), a tarefa permanece pausada informando exatamente qual janela bloqueia (`7d` + novo `resetsAt`).
- **Prevenção de troca de conta:** toda entrada de fila e todo checkpoint gravam `expected_account_ref` e `expected_generation` (de `ProviderContextsRepo`). Se a conta ativa mudou, a fila entra em `blocked_account_changed` e exige confirmação explícita do usuário.

### 5. Prevenção de corrida contra espera nativa do harness
CLIs podem implementar retry/backoff próprio ao encontrar HTTP 429 ou limite de janela:
- O adaptador do HS configura timeouts explícitos de silêncio/espera e detecta eventos de rate-limit/retry no stream (`rate_limit_event`, `retry`, `overageStatus`, erro de cota).
- Quando a política do HS está em `manual_pause`, `propose_transfer` ou `wait_for_reset`, **o HS assume a autoridade da espera**: interrompe a tentativa ativa assim que a exaustão de janela é confirmada (evitando deixar o processo filho bloqueado em retry silencioso competindo com a fila do HS) e move o controle para `continuity_queue`.
- Enquanto o processo filho ainda não parou, nenhum novo turno é lançado para a mesma tarefa.

### 6. Integração com `decideRoute`, pools/buckets e Warm Chat (ADR-0021)
- Corrigir a resolução de bucket no `decideRoute`: cada entrada de modelo/provedor declara os pares `(bucket, window)` exigidos (ex.: Antigravity Gemini → `gemini:5h` + `gemini:7d`; Antigravity 3P → `3p:5h` + `3p:7d`; Codex → `codex:5h` + `codex:7d`, respeitando `not_applicable` quando Codex Pro não expuser `5h`; Claude → `claude:5h` + `claude:7d`).
- Ordem de decisão imutável no `decideRoute`:
  1. Projeto permite o provedor + modo de acesso (`read-only` em v0.2; `workspace-write` somente em v0.3 com worktree).
  2. `ProviderContext` válido, descoberta fresca na geração atual, cobertura verificada e `allow_additional_billing=false` (ADR-0024).
  3. Cota observada e acima do piso em **todas** as janelas exigidas pelo bucket.
  4. Adequação de modelo para a classe/tipo da tarefa (ADR-0027).
  5. **Desempate #5:** afinidade de Warm Chat / sessão quente (ADR-0021), preservando a regra de que **revisão independente sempre abre sessão nova** e nunca recicla o mesmo contexto quente do autor.

## Alternativas Rejeitadas

1. **Daemon residente no Windows para executar tarefas com o HS fechado:** rejeitado. Aumenta superfície de risco (execução não supervisionada, consumo silencioso de cota, manutenção de serviço Windows) e viola o princípio de execução transparente e controlada pelo usuário.
2. **Disparar retomada automaticamente apenas porque `now >= resetsAt` sem reler a cota:** rejeitado. Relógios divergem, janelas semanais podem continuar esgotadas e outra sessão (web/CLI) pode ter consumido cota no intervalo.
3. **Transferir silenciosamente de Antigravity para Codex/Claude sem aviso:** rejeitado. Viola ADR-0019 (sem substituição silenciosa) e a regra de fronteira de privacidade (`allowedProviders` por projeto).

## Consequências

- **Positivas:** continuidade real entre harnesses sem perder estado nem violar segurança; fila confiável após restart/sleep; eliminação do risco de dupla escrita e corrida com retry nativo; resolução correta dos buckets `gemini` e `3p` no Antigravity.
- **Custos / Trade-offs:** exige máquina de estados explícita de reconciliação (`reconciliation_required`) e validação empírica em v0.2 da bateria `5/5` de resume em leitura para Antigravity e Claude (ressalva #1 do Gate M0) antes de liberar v0.3 em escrita.

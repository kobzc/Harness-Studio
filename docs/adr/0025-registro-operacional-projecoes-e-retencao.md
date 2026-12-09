# ADR-0025: Registro Operacional Unificado, Projeções de Contexto e Retenção Baseada em Evidência

- **Status:** Proposta (2026-12-09 — aguardando revisão independente e aprovação do PO)
- **Data:** 2026-12-09
- **Complementa:** ADR-0009 (Persistência SQLite + NDJSON), ADR-0010 (Script Registry N0), ADR-0018 (Sessões e Agent Dock), ADR-0023 (Métricas de Insights)
- **Decisões de produto associadas:** DP-C03, DP-C09

## Contexto

O Harness Studio já possui no SQLite tabelas base para `tasks`, `runs`, `token_ledger`, `verification_runs`, `handoffs` e `events` (`001_init.sql`), além de um `chat-l0` determinístico com 6 intenções simples e gravação bruta via `NdjsonRecorder`. Com a evolução para tarefas multi-etapas, continuidade entre harnesses e controle explícito de recursos locais, surgem três pressões que não podem ser resolvidas com sistemas paralelos:

1. **Verdade operacional fragmentada:** planos de execução, etapas concluídas, tentativas interrompidas e decisões técnicas precisam existir em um registro versionado do `harness-core` — e não apenas no texto efêmero de um turno de agente ou em um checklist manual sem prova.
2. **Tensão entre fidelidade e orçamento de contexto:** o `HandoffCapsule v1` fixa um teto de 2.500 caracteres para economizar contexto, enquanto uma transferência de tarefa real exige rastreabilidade de evidências, diffs, erros, hipóteses descartadas e passos pendentes.
3. **Crescimento sem governança de artefatos locais:** ADR-0009 determinou que o banco é *append-only* sem exclusão silenciosa, mas `NdjsonRecorder` hoje grava indefinidamente sem índice físico, sem visibilidade de espaço por projeto/categoria e sem política reversível de arquivamento ou limpeza de caches reconstruíveis.

## Decisão

### 1. Registro operacional único no `harness-core` (migração `004`)
Unificar a verdade operacional da tarefa em cinco entidades relacionadas no SQLite (sem criar um banco paralelo de memória):
- **`tasks` (existente, estendida):** unidade raiz ancorada em `(project_id, base_sha, spec_ref)`.
- **`plan_versions` e `plan_steps`:** plano estruturado e versionado da tarefa (`version`, `status`, `acceptance_ref`, `evidence_ref`, `depends_on_json`). Uma etapa só passa a `verified_done` quando vinculada a uma evidência verificável (ex.: `verification_run_id`, `head_sha`, decisão registrada ou artefato assinado); marcação manual sem prova recebe estado distinto (`claimed_done_unverified`).
- **`sessions` (migração `004`, pois `003` já é `003_provider_contexts.sql`):** ciclo de vida real das sessões dos harnesses no Agent Dock (conforme ADR-0018).
- **`task_attempts`:** cada tentativa concreta de execução (vinculada a `run_id`, `session_id`, `provider`, `model_ref`, `attempt_index`, `parent_attempt_id`, `stop_reason`, `fencing_token`, `cost_snapshot_id`).
- **`task_checkpoints` (migração `005`):** foto durável, versionada e imutável de um ponto seguro da tarefa (incluindo plano/etapa ativa, `base_sha`/`head_sha`/`tree_state_hash`, alterações conhecidas, efeitos pendentes ou desconhecidos, decisões técnicas, hipóteses descartadas e lista de ponteiros `artifact_id` + `sha256`).

### 2. Três projeções determinísticas do mesmo registro
Toda leitura deriva do mesmo registro no SQLite, sem LLM oculto:
1. **Projeção Usuário (Zero-Cota / Tasks):** responde consultas estruturadas (fase atual, o que falta com evidência, último checkpoint, motivo de pausa/erro, tentativas por harness, uso de armazenamento) com `asOf`, fontes exatas e links clicáveis. Respostas Zero-Cota passam a ser registradas em `zero_cota_queries` (fechando a lacuna de `insights.operations.zeroCotaAnswers`).
2. **Projeção Agente Sucessor (`HandoffCapsule v2` + recuperação sob demanda):**
   - Mantém o orçamento compacto de entrada (**≤ 2.500 chars** por padrão, preservando a economia do `HandoffCapsule v1`), contendo apenas objetivo da etapa ativa, estado Git, último veredito de verificação, decisões vinculantes, hipóteses descartadas e **índice de ponteiros verificados** (`artifact_id`, tipo, tamanho, `sha256`, estado de retenção).
   - O agente sucessor puxa detalhes maiores (diff específico, trecho de log de teste ou decisão completa) sob demanda via ferramenta MCP escopada **`hs_artifact_fetch`** no `harness-bridge` (somente artefatos ligados ao `taskId`/`checkpointId` autorizado e nunca fora da fronteira do projeto).
3. **Projeção Auditoria/Relatório (`report.build` / `verify.bundle`):** reúne a cadeia completa de tentativas, provas, SHA e custos sem perda de fidelidade.

### 3. Separação estrita das 4 dimensões de recurso (DP-C09)
Arquitetura, protocolo e UI mantêm quatro dimensões distintas — nunca somadas num número único:
1. **Disco (armazenamento local):** SQLite (`harness.db` + `-wal`/`-shm`), NDJSON bruto, logs de verificação/scripts, snapshots/arquivos comprimidos e índices reconstruíveis.
2. **RAM (memória de processos):** separada por processo observado (`core`, `desktop/webview`, processos filhos de adaptadores gerenciados pelo HS) com indicação explícita do que o HS não mede (ex.: browser externo do Gemini Dock).
3. **Contexto da sessão:** tokens da janela ativa de cada sessão (`ContextRing`), influenciado por Preflight, Precision Mode, Output Filter e `HandoffCapsule v2`.
4. **Prompt cache:** reaproveitamento de prefixo na sessão (`WarmChat`), controlado por ADR-0021.

### 4. Catálogo de artefatos, atribuição sem dupla contagem e grafo de proteção (migração `007`)
- Todo arquivo gerenciado pelo HS sob `dataDir` entra em `storage_artifacts` com `storage_class`, `owner_scope` (`project`, `session`, `shared_global`), `physical_bytes`, `logical_bytes`, `sha256` e `storage_state` (`active | archived | expired_pointer | deleted`).
- **Regra de reconciliação física:** cada arquivo físico pertence a exatamente um `owner_scope` primário (`project_id` ou `shared_global`). Artefatos referenciados por múltiplos projetos/sessões entram como *atribuição referenciada* em memória/visão, mas só somam uma vez na coluna `physical_bytes`, garantindo:
  `sum(physical_bytes por projeto) + physical_bytes(shared_global) + unindexed_bytes == total_fisico_dataDir`.
- **Grafo de proteção (`artifact_references`):** nenhum artefato sai de `active` enquanto tiver qualquer referência de proteção ativa:
  - tarefa aberta (`pending`, `running`, `waiting_quota_reset`, `paused`, `reconciliation_required`);
  - handoff ou transferência pendente;
  - sessão aberta ou pausada no Agent Dock;
  - decisão técnica/ADR vinculada a fase/branch ativa;
  - evidência de revisão ou relatório final dentro da janela de proteção ativa;
  - item fixado (`pinned`) pelo usuário.

### 5. Ciclo de retenção reversível, crash-safe e reconciliação com ADR-0009
Esta ADR **complementa e refina ADR-0009** para permitir gerenciamento explícito de espaço **sem jamais violar a garantia contra exclusão silenciosa**:
- **Tabelas transacionais essenciais** (`tasks`, `plan_versions`, `plan_steps`, `task_attempts`, `task_checkpoints`, `token_ledger`, `verification_runs` metadados, `catalog_snapshots`) **nunca sofrem exclusão automática silenciosa**.
- **Camada de detalhe pesado** (NDJSON bruto de stream, logs extensos de stdout/stderr, arquivos de captura e caches reconstruíveis) segue ciclo de vida governado:
  1. `active` → íntegro no disco principal.
  2. `archived` → empacotado em arquivo comprimido (`gzip`/`zstd` verificado por `sha256`) em `dataDir/archive/` via **journal transacional** (`retention_operations`), mantendo ponteiro consultável e restauração em 1 clique. **Deixa-se explícito na UI que arquivo local no mesmo disco não substitui backup externo.**
  3. `expired_pointer` → remoção do corpo pesado **somente após política explícita habilitada pelo usuário ou confirmação individual**, mantendo no SQLite o ponteiro histórico (`sha256`, tamanho anterior, timestamps, motivo, `retention_op_id`) para auditoria honesta ("detalhe bruto expirou em YYYY-MM-DD").
  4. **Caches e índices reconstruíveis** (`rebuildable_cache`, `rebuildable_index`): única classe elegível para limpeza rápida sem perda de histórico, sempre sob ação do usuário ou limite explicitamente ativado.
- **Revalidação anti-corrida:** entre a prévia (*dry-run*) e a execução de qualquer arquivamento/expiração, o core verifica novamente o grafo de proteção em transação SQLite (`BEGIN IMMEDIATE`). Se o usuário reabriu a tarefa, fixou o item ou iniciou handoff nesse intervalo, o artefato é automaticamente pulado e reportado no resumo.
- **SQLite / WAL / VACUUM seguro:** configurar `PRAGMA wal_autocheckpoint`, `PRAGMA journal_size_limit`, `PRAGMA auto_vacuum = INCREMENTAL` para bancos novos e manutenção com `PRAGMA incremental_vacuum(N)`. `VACUUM` completo nunca roda automaticamente em background: exige ação explícita do usuário, verificação de espaço livre ≥ `2.2× tamanho(harness.db + wal)`, ausência de tarefas ativas e bloqueio contra escrita concorrente.

## Alternativas Rejeitadas

1. **Criar um serviço paralelo de "memória de projeto" fora do SQLite (ex.: depender de `ai-memory` ou Markdown livre como fonte primária):** rejeitado. Quebraria a atomicidade com `tasks`/`runs`/`verification_runs`, duplicaria verdade e transformaria ferramenta experimental em dependência obrigatória.
2. **Expandir `HandoffCapsule v1` para despejar todo o histórico bruto no prompt:** rejeitado. Destruiria o ganho de economia de contexto e cota. O par `TaskCheckpoint` completo + `HandoffCapsule v2` compacta + `hs_artifact_fetch` sob demanda resolve fidelidade e economia ao mesmo tempo.
3. **Retenção por TTL cego (apagar tudo após N dias):** rejeitado. Destrói provas de tarefas pausadas, bloqueadas ou revisões longas. Retenção é sempre governada primeiro pelo grafo de proteção e depois por idade/orçamento.
4. **Exclusão silenciosa ou `VACUUM` automático na inicialização:** rejeitado. Viola ADR-0009 e traz risco de corrupção ou travamento em disco quase cheio.

## Invariantes e Limites

- Zero LLM oculto em consultas operacionais ou de armazenamento.
- Resumo nunca substitui prova original (diff, SHA, saída de verificação ou log bruto enquanto não expirado explicitamente).
- Todo arquivo escrito em `dataDir` passa a ser contabilizado no inventário; qualquer arquivo desconhecido em `dataDir` aparece explicitamente como `unindexed_bytes`, nunca omitido.
- `NdjsonRecorder` respeita backpressure de stream, limite configurável por arquivo/segmento e política de falha segura em disco cheio (`ENOSPC`): pausa gravação bruta de telemetria com alerta crítico sem corromper o SQLite nem abortar silenciosamente o estado da tarefa.
- Defaults numéricos de retenção, orçamentos de disco e limites de RAM propostos no documento [04-armazenamento-memoria-e-retencao.md](../plans/plano-integrado-2026-12-09/04-armazenamento-memoria-e-retencao.md) permanecem marcados como **proposta pendente de aprovação do PO** até ratificação explícita.

## Consequências

- **Positivas:** uma única verdade operacional para usuário, sucessor e auditoria; rastreabilidade real de disco/RAM/contexto/cache; arquivamento seguro e reversível; fim de crescimento descontrolado de NDJSON/WAL.
- **Custos / Trade-offs:** exige duas novas migrações (`004` e `007`), um journal transacional para operações de arquivo em disco (mais cuidado no Windows com file locks) e testes específicos de crash-recovery.

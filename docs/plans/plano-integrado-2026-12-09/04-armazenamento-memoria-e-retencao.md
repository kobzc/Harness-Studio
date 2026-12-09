# 04 — Armazenamento, Memória, Recursos e Política de Retenção (DP-C09)

- **Escopo:** Entregável #10 do planejamento integrado, integrando integralmente [Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md](../../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) à arquitetura de registro operacional ([ADR-0025](../../adr/0025-registro-operacional-projecoes-e-retencao.md)).
- **Direção aprovada com limites:** o [registro 08 §2](08-decisoes-aprovadas-e-recomendacao-personalizada.md#2-ajustes-aceitos-sobre-o-relatório-do-neon) aceita a política conservadora e os pontos de partida configuráveis. Valores técnicos adicionais e protocolos de crash/retenção ainda exigem validação; aprovação de produto não declara este desenho seguro por si só.

---

## 1. Separação Estrita das Quatro Dimensões de Recurso

| Dimensão | O que Mede | Onde Mora no Core / Protocolo | Impacto Direto | Como Aparece na UI |
|---|---|---|---|---|
| **1. Disco (Armazenamento Local)** | Bytes reais ocupados sob `dataDir` (SQLite + WAL/SHM + NDJSON + logs + arquivos comprimidos + caches/índices + não indexados) | `storage.audit` (`storage_artifacts` + varredura física de `dataDir`) | Espaço em disco do usuário e tempo de backup/startup | Configurações → **Armazenamento e memória** + alerta discreto no rodapé se cruzar orçamento |
| **2. RAM (Memória de Processos)** | Memória privada e working set/RSS por processo e árvore, com método/escopo explícitos; páginas compartilhadas não representam uso físico exclusivo quando somadas | `perf.snapshot` estendido (`coreRssBytes`, `desktopRssBytes`, `managedChildrenRssBytes`, `unmeasuredExternalNote`) | Leveza percebida e estabilidade no Windows | Cartão **Memória (RAM)** em Armazenamento e memória + Insights de performance, informando explicitamente processos externos não medidos (ex.: navegador do Gemini Dock) |
| **3. Contexto da Sessão** | Tokens usados vs. janela máxima da sessão ativa de cada harness | `sessions.list` (`context_used_tokens` / `context_max_tokens`) | Qualidade de resposta, compactação e consumo por turno | **`ContextRing`** individual em cada painel do Agent Dock (nunca misturado com disco ou cota) |
| **4. Prompt Cache** | Reaproveitamento de prefixo na sessão (`warm`, `cooling`, `cold`, `unknown`) | `sessions.list` (`warmth_state`, `warmth_expires_at`) + `insights.cache` | Economia de tokens de entrada e latência (ADR-0021) | Indicador de temperatura no Agent Dock e cartão Cache no Insights (com ícone + rótulo + `≈` quando heurístico) |

---

## 2. Inventário de Disco e Fórmula de Atribuição Sem Dupla Contagem

### 2.1 Fórmula de Reconciliação Física (Invariante Matemático)
Para impedir que um arquivo compartilhado (como `harness.db`, `harness.db-wal` ou um log referenciado por 2 sessões) seja somado duas vezes e gere um total maior que o disco real:

1. Todo arquivo físico regular sob `dataDir` pertence a **exatamente um** dono físico primário (`owner_scope`):
   - `owner_scope = 'project'` (com `project_id` não nulo): arquivos exclusivos daquele projeto (NDJSON bruto de execuções do projeto, logs de `verify.bundle` e scripts do projeto, blobs de checkpoint/handoff do projeto, pacotes `.gz` de arquivamento do projeto, índices reconstruíveis do projeto).
   - `owner_scope = 'shared_global'` (`project_id = NULL`): arquivos estruturalmente compartilhados (`harness.db`, `harness.db-wal`, `harness.db-shm`, `perf.ndjson`, caches globais de catálogo, logs de diagnóstico do core).
2. Qualquer arquivo presente em `dataDir` que não conste em `storage_artifacts` (ex.: arquivo temporário órfão, resto de crash ou pasta antiga) é descoberto pela varredura física e contabilizado na classe **`unindexed_other`** dentro de `shared_global` (com aviso acionável).
3. **Equação de reconciliação obrigatória (verificada por teste automatizado):**
   $$\text{Total Físico}(\text{dataDir}) = \sum_{p \in \text{Projetos}} \text{physicalBytes}(p) + \text{physicalBytes}(\text{shared\_global})$$
**`unindexed_other` já está incluído em `shared_global`; não somá-lo novamente.** Exibir bytes temporários/duplicatas durante arquivamento no inventário físico enquanto existirem.

4. **Visão secundária informativa (nunca somada ao total físico):** para o SQLite (`harness.db`), o auditor pode opcionalmente mostrar uma estimativa proporcional de *linhas/páginas por projeto* (via contagem de registros nas tabelas indexadas por `project_id`) com rótulo explícito **"Estimativa lógica dentro do banco compartilhado (já incluída em Compartilhado/Global)"** — jamais somada duas vezes ao total de disco.

### 2.2 Atribuição por Sessão e por Categoria
- **Por categoria (`storage_class`):** soma dos `physical_bytes` de `storage_artifacts` agrupada pelas 9 classes (`sqlite_main_and_wal`, `raw_ndjson_stream`, `verification_and_script_logs`, `handoff_and_checkpoint_blobs`, `archived_bundles`, `rebuildable_cache`, `rebuildable_index`, `app_perf_and_diagnostics`, `unindexed_other`). A soma das 9 categorias **também** reconcilia 1:1 com `Total Físico(dataDir)`.
- **Por sessão:** soma de artefatos cujo `session_id` é igual à sessão (subconjunto do projeto dono), exibido como drill-down do projeto sem alterar o total físico.

---

## 3. Classes de Artefatos e Regras de Elegibilidade

| Classe (`storage_class`) | O que Contém | Prova Original? | Pode Arquivar? | Pode Expirar Corpo? | Limpeza Rápida Reconstruível? |
|---|---|---|---|---|---|
| `sqlite_main_and_wal` | `harness.db`, `-wal`, `-shm` (planos, tarefas, tentativas, ledger, relatórios resumidos, ponteiros) | **Sim (autoridade)** | **Não** | **Não** | **Não** (apenas `incremental_vacuum` ou `VACUUM` explícito seguro) |
| `raw_ndjson_stream` | Streams brutos D.6 gravados por `NdjsonRecorder` (redigidos) | Sim (auditoria de stream) | **Sim** (se sem proteção) | **Somente por política explícita / confirmação** (vira `expired_pointer`) | Não |
| `verification_and_script_logs` | Logs extensos de `verify.bundle` e scripts N0 | Sim (prova de teste) | **Sim** (se sem proteção) | **Somente por política explícita / confirmação** (mantém veredito e SHA no SQLite) | Não |
| `handoff_and_checkpoint_blobs` | Blobs grandes anexados a `TaskCheckpoint` (diffs longos, anexos) | Sim (evidência de handoff) | **Sim** (somente após tarefa encerrada + sem referência ativa) | **Somente confirmação individual** | Não |
| `archived_bundles` | Pacotes `.gz` verificados por `sha256` em `dataDir/archive/` | Cópia comprimida da prova | Já arquivado (restaurável em 1 clique) | **Somente política explícita / confirmação** (vira `expired_pointer`) | Não |
| `rebuildable_cache` | Caches efêmeros (payloads de catálogo já importados, caches de preview/diff) | Não | Não precisa | Limpeza direta → `deleted` | **Sim** |
| `rebuildable_index` | Futuros índices de busca ou CodeGraph (Faixa 2) | Não | Não precisa | Limpeza direta → `deleted` | **Sim** |
| `app_perf_and_diagnostics` | `perf.ndjson` e logs de diagnóstico do core | Não | Rotação/compressão | Rotação após janela configurada | **Sim** (mantendo janela recente) |
| `unindexed_other` | Arquivos órfãos/desconhecidos sob `dataDir` | Desconhecida | **Não automaticamente** | **Não automaticamente** (só após inspeção do usuário) | Não |

---

## 4. Grafo de Dependências e Proteção (`artifact_references`)

Um artefato **NUNCA** é elegível para arquivamento ou expiração enquanto existir qualquer linha em `artifact_references` com `released_at IS NULL` ou enquanto `storage_artifacts.pinned = 1`:

| `ref_kind` | Quando é Criada | Quando é Liberada (`released_at`) |
|---|---|---|
| `active_task` | Ao criar artefato ligado a uma tarefa em `draft`, `ready`, `running`, `stopping_predecessor`, `reconciliation_required`, `paused_*`, `waiting_quota_reset`, `transfer_*`, `blocked_*` | Somente quando a tarefa entra em `completed_verified` ou `cancelled` |
| `pending_handoff_or_queue` | Ao criar `TaskCheckpoint`, `continuity_queue` ativa ou `transfer_records` em `proposed`/`approved` | Somente após entrega confirmada + conclusão/cancelamento da tarefa |
| `open_session` | Enquanto a `session` estiver em `starting`, `active`, `idle` ou `paused` no Agent Dock | Quando a sessão é encerrada (`closed`) |
| `active_architectural_decision` | Quando um artefato ancora uma decisão técnica/ADR vinculada a fase/branch ativa ou marcada como vinculante em `plan_versions` | Somente quando a fase/decisão for explicitamente marcada como obsoleta pelo usuário |
| `recent_review_or_report` | Quando um artefato sustenta o relatório final ou a revisão independente de uma tarefa encerrada | Após expirar a **janela de proteção pós-conclusão** (proposta: 14 dias) |
| `pinned_by_user` | Ação explícita "Fixar evidência" na UI | Somente quando o usuário desafixar manualmente |

> **Invariante anti-corrida:** se o usuário reabrir uma tarefa encerrada, o core recria a referência `active_task` imediatamente. Na execução de qualquer job de retenção, `retention.execute` reavalia `artifact_references` **dentro de transação `BEGIN IMMEDIATE`** antes de tocar cada arquivo.

---

## 5. Limites, Orçamentos e Defaults Configuráveis

> O PO aceitou os pontos de partida conservadores descritos no registro 08, não tetos rígidos de descarte nem garantia de capacidade para todos os usuários. Medir e ajustar os demais parâmetros técnicos sem reduzir proteções. A meta de RAM do aplicativo completo no Gate permanece uma decisão/metodologia própria.

### 5.1 Retenção e Ciclo de Vida (Proposta Inicial)
| Parâmetro | Default Proposto | Justificativa Técnica | Comportamento |
|---|---|---|---|
| **Arquivamento automático em background** | **Desligado (`false`) por padrão** | Respeita rigorosamente "nenhuma limpeza automática silenciosa"; usuário opta por ativar após ver o primeiro alerta ou prévia | Em v0.2, começa em modo **observação + alertas + prévia em 1 clique** |
| **Expiração automática definitiva** | **Desligado (`false`) por padrão** | Evita qualquer remoção irreversível sem consentimento explícito | Exige opt-in dedicado + confirmação dupla |
| **Janela de proteção pós-conclusão (`recent_review_or_report`)** | **14 dias** | Cobre um ciclo típico de PR, revisão e regressão pós-merge | Protege artefatos mesmo após `completed_verified` |
| **Idade sugerida para arquivar NDJSON / logs sem proteção** | **14 dias após liberação de referências** | Economia depende do conteúdo; medir bytes antes/depois e validar restauração íntegra, sem prometer percentual | Só sugere/executa em artefatos desprotegidos |
| **Idade sugerida para expirar pacotes arquivados (se opt-in habilitado)** | **90 dias após arquivamento** | Preserva 1 trimestre completo de auditoria comprimida; após expiração, mantém ponteiro + `sha256` + relatório no SQLite | Sempre precedido de contagem de itens e respeito a `pinned` |
| **Rotação de `perf.ndjson` e diagnósticos** | **30 dias ou 20 MB** | Evita crescimento silencioso de telemetria local de startup | Rotaciona mantendo os últimos 30 dias |

### 5.2 Orçamentos de Disco, Limites de Stream e RAM (Proposta Inicial)
| Dimensão / Recurso | Alerta Amarelo (Proposto) | Alerta Crítico / Ação Segura (Proposto) | Justificativa |
|---|---|---|---|
| **Orçamento global `dataDir`** | **1,5 GB** | **3,0 GB** (exibe alerta persistente com atalho para prévia; nunca apaga sozinho) | Suficiente para meses de desenvolvimento multi-projeto sem surpresas em SSDs de notebook |
| **Orçamento por projeto** | **500 MB** | **1,0 GB** (destaca projeto no topo do inventário) | Isola rapidamente qual repositório gerou logs ou streams pesados |
| **Teto por segmento NDJSON (`NdjsonRecorder`)** | **25 MB por segmento** (rotaciona para segmento seguinte indexado) | **100 MB por tentativa** como limiar configurável de pressão, não autorização para truncamento cego; reduzir detalhes reconstruíveis com marcador de parcialidade e preservar fatos indispensáveis. Se não houver durabilidade mínima, bloquear novas execuções e parar a atual com segurança | Controla volume sem perder restrições, estado de ferramentas/efeitos desconhecidos, checkpoint, métricas ou evidências obrigatórias |
| **SQLite WAL (`journal_size_limit` / `wal_autocheckpoint`)** | `wal_autocheckpoint = 1000` páginas (~4 MB) | `journal_size_limit = 67108864` (64 MB) | Mantém WAL enxuto sem travar escrita |
| **Buffer de eventos em memória (UI / Core)** | **2.000 eventos** em ring buffer por sessão na UI (histórico completo fica no SQLite/disco sob paginação) | **512 MB RSS** no core como alerta técnico inicial a validar, não meta do app inteiro; informar também memória privada/working set da árvore e seus limites de medição | Protege leveza de RAM sem perder histórico persistido |

---

## 6. Arquivamento, Restauração e Expiração Crash-Safe (Windows-Safe)

### 6.1 Protocolo Transacional com Journal (`retention_operations`)
Para lidar com crashes abruptos e *file locks* do Windows (`EBUSY`/`EPERM`):
1. **Prévia (*dry-run*):** `storage.archive.preview` calcula lista de elegíveis, lista de protegidos (com `ref_kind` exato), bytes estimados e grava nada em disco.
2. **Início da operação (`storage.archive.execute`):** cria `retention_operations(status='running')`.
3. **Para cada artefato candidato (um por vez, para minimizar janela de lock):**
   - **Passo A (Revalidação atômica):** `BEGIN IMMEDIATE` verifica `pinned = 0` e ausência de `artifact_references` com `released_at IS NULL`. Se agora protegido → marca item `skipped_now_protected` e segue para o próximo. Caso contrário, muda `storage_artifacts.storage_state = 'archiving'` e grava `retention_operation_items(item_status='pending')`.
   - **Passo B (Escrita temporária + hash):** lê arquivo original, valida `sha256` contra o banco, comprime em `dataDir/archive/<projectId>/<artifactId>.gz.tmp`, calcula `sha256` do comprimido e executa `fsync` no arquivo temporário. Atualiza item para `temp_written`.
   - **Passo C (Rename atômico + commit SQLite):** renomeia `.gz.tmp` → `.gz`, atualiza em transação `storage_state = 'archived'`, `archive_rel_path`, `physical_bytes = compressedBytes`, `archived_at` e `item_status = 'committed'`.
   - **Passo D (Remoção do original com retry Windows):** remove arquivo original (até 3 tentativas curtas em caso de `EBUSY` de antivírus/indexador Windows). Se falhar após 3 tentativas, registra pendência de limpeza de original já arquivado (reconciliada no próximo startup), sem perder dados.
4. **Recovery no startup do core:** varre `retention_operations WHERE status = 'running'`:
   - item em `pending` ou `temp_written` → remove `.gz.tmp` se existir e restaura `storage_state = 'active'` (`rolled_back`);
   - item em `committed` cujo original ainda existe → verifica existência e integridade do `.gz`, conclui remoção do original.
5. **Restauração em 1 clique (`storage.restore`):** descomprime `.gz` para `<rel_path>.restore.tmp`, valida `sha256 === expected_sha256` (falha se corrompido sem apagar o `.gz`), renomeia para `<rel_path>` e atualiza `storage_state = 'active'`.
6. **Aviso obrigatório sobre backup:** tanto no card de arquivamento quanto na confirmação, a UI declara explicitamente: *"O arquivamento comprime e libera espaço no mesmo disco, com restauração em 1 clique. Ele não substitui backup externo."*

---

## 7. Manutenção Segura do SQLite e Tratamento de Pressão de Disco (`ENOSPC`)

### 7.1 SQLite, WAL e `VACUUM` Controlado
- **Ao abrir `harness.db` (`packages/core/src/db/sqlite.ts`):**
  - Novos bancos executam `PRAGMA auto_vacuum = INCREMENTAL;` antes das migrações.
  - Todos os bancos configuram `PRAGMA wal_autocheckpoint = 1000;` e `PRAGMA journal_size_limit = 67108864;` (64 MB).
- **Manutenção leve (segura em operação normal):** `PRAGMA wal_checkpoint(PASSIVE);` + `PRAGMA incremental_vacuum(200);` (somente se `auto_vacuum` já for `INCREMENTAL`), sem bloquear o usuário.
- **Compactação completa (`VACUUM` — somente sob comando explícito do usuário):**
  1. `storage.sqlite.maintenancePreview` checa: (a) páginas livres recuperáveis (`freelist_count × page_size`), (b) se há tarefas/sessões ativas (exige zero em andamento), (c) espaço livre real no volume (`statfs`) ≥ **`2.2 × (bytes(harness.db) + bytes(harness.db-wal))`**.
  2. Se qualquer pré-condição falhar, o botão fica desabilitado com o motivo exato ("Espaço livre insuficiente no disco: necessários 240 MB, disponíveis 110 MB" ou "Encerre as sessões ativas antes de compactar").
  3. Durante a execução, o core trava novas mutações RPC (`MAINTENANCE_IN_PROGRESS`), roda `PRAGMA wal_checkpoint(TRUNCATE); VACUUM;`, opcionalmente habilita `auto_vacuum = INCREMENTAL` se estava `NONE`, e registra o ganho real em `retention_operations`.

### 7.2 Backpressure de `NdjsonRecorder` e Pressão Crítica de Disco (`ENOSPC`)
- `NdjsonRecorder.record()` passa a:
  1. Verificar o retorno booleano de `stream.write(...)` e respeitar uma fila limitada de backpressure (descartando apenas linhas intermediárias verbosas de debug se o disco travar, nunca linhas de `usage`/`result`/`error`, marcando `dropped_verbose_lines`).
  2. Monitorar erros assíncronos no stream (`ENOSPC`, `EACCES`, `EIO`): ao capturar `ENOSPC`, fecha o gravador de stream com segurança, emite evento crítico `storage.disk_pressure.enospc` para a UI (com atalho direto para Armazenamento e memória / limpeza de rebuildáveis), **não** derruba o `harness-core` e **não** silencia o erro.
  3. Antes de iniciar novas tentativas ou gravações pesadas, um *preflight* rápido verifica espaço livre mínimo de segurança no volume de `dataDir` (proposta: `< 100 MB` livres bloqueia novas execuções pesadas com mensagem clara e permite apenas operações de leitura, cancelamento e limpeza).

---

## 8. Rastreabilidade Completa dos 14 Critérios de Aceite da Política DP-C09

Todos os 14 cenários exigidos em [Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md §10](../../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) estão mapeados para tarefas TDD concretas no documento [06-plano-executavel-sol.md](./06-plano-executavel-sol.md):

| # | Cenário Obrigatório (§10 da Política) | Mecanismo Projetado | Tarefa Sol |
|---|---|---|---|
| **1** | Inventário reconcilia com total físico sem dupla contagem de compartilhados | Equação §2.1 (`owner_scope` único + `unindexed_other`) | `A4` |
| **2** | Artefato de tarefa aberta/pausada/fila/reconciliação nunca arquivado ou expirado | `artifact_references(active_task, pending_handoff_or_queue)` | `A5` |
| **3** | Artefato de decisão/ADR ainda referenciada permanece protegido mesmo após conclusão da fase | `artifact_references(active_architectural_decision)` | `A5` |
| **4** | Artefato de revisão/relatório recente permanece protegido dentro da janela | `artifact_references(recent_review_or_report)` | `A5` |
| **5** | Item fixado pelo usuário nunca entra em arquivamento/expiração automática | `storage_artifacts.pinned = 1` + `pinned_by_user` | `A5` |
| **6** | Reabrir ou fixar entre dry-run e execução cancela arquivamento desse item | Revalidação em `BEGIN IMMEDIATE` → `skipped_now_protected` | `A6` |
| **7** | Arquivamento reversível restaura conteúdo idêntico validado por `sha256` | `storage.archive.execute` + `storage.restore` com verificação de hash | `A6` |
| **8** | Crash simulado no meio do arquivamento não corrompe nem perde dados | Journal `retention_operations` + recovery sweep no startup | `A6` |
| **9** | Limpeza de caches/índices reconstruíveis reduz espaço sem afetar histórico/relatórios/evidências | `storage.pruneRebuildable` restrito a `rebuildable_cache`/`rebuildable_index` | `A6` |
| **10** | Após expiração explícita de detalhe antigo, ponteiro histórico permanece íntegro e relatório/decisão legíveis | Estado `expired_pointer` + resposta estruturada em `hs_artifact_fetch` | `A6`, `A3` |
| **11** | Orçamento/alerta dispara no limiar sem apagar dados silenciosamente | `storage.audit` avalia limiares amarelo/crítico → evento + banner UI, zero delete | `A4`, `A7` |
| **12** | Simulação de pressão de disco (`ENOSPC`) / WAL grande trata erro sem corromper SQLite | `NdjsonRecorder` `ENOSPC` handler + `VACUUM` pré-checagem `2.2×` + `wal_autocheckpoint` | `A7` |
| **13** | UI separa claramente disco, RAM, contexto da sessão e prompt cache | 4 cartões/indicadores distintos sem soma cruzada (`05-fluxos-ux` §5) | `A8` |
| **14** | Consultas Zero-Cota sobre armazenamento respondem sem LLM com timestamp e fonte | Nova intenção `storage_status` em `chat-l0` (`answerChatLayer0`) | `A3`, `A8` |


## 9. Pesquisa e avaliações pessoais na política de dados

Catálogo/pesquisa pública, votos pessoais e decisões históricas de recomendação são registros distintos ([08 §5](08-decisoes-aprovadas-e-recomendacao-personalizada.md#5-contratos-e-persistência-a-planejar)). Mostrar sua ocupação no inventário sem somar linhas lógicas novamente ao tamanho físico do SQLite. Arquivar logs de uma tarefa não remove implicitamente seu feedback; reset/retirada explícitos removem a influência dos votos e invalidam agregados/caches. Uma decisão histórica pode conservar suas versões e motivos, mas nunca ressuscitar um voto excluído.

O protocolo de arquivamento desta proposta ainda precisa da revisão de concorrência, recovery e integridade antes de implementação; estado `archived` no SQLite sozinho não prova que a cópia durável foi verificada. Sob pressão de disco, priorizar fatos mínimos indispensáveis e parada segura. Limites de RAM, buffers e WAL são medidos; números de configuração não são garantia de limite físico absoluto.

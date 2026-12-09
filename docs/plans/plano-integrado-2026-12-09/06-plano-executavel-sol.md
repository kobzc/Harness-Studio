# 06 — Plano Incremental TDD Executável pelo Sol (Módulos A–F)

- **Escopo:** Entregável #7 do planejamento integrado (`DP-C01`..`DP-C09`).
- **Estado em 2026-12-09:** a direção de produto e os ajustes registrados em [08 — Decisões aprovadas e recomendação personalizada](./08-decisoes-aprovadas-e-recomendacao-personalizada.md) foram aceitos pelo PO. Isso não é aceite de implementação nem aprovação integral de segurança das ADRs.
- **Pré-requisito de implementação da v0.2:** fechar formalmente o **Gate v0.1-R**, resolver os achados aplicáveis e concluir a revisão independente dos contratos/fronteiras do incremento. As pendências do Gate continuam primeiro; não pedir novamente aprovação para decisões de produto já registradas nem tratar esta documentação como liberação de despacho real.
- **Regra TDD:** nos incrementos de comportamento descritos, reproduzir o cenário de aceite em teste antes de alterar produção. Validar o escopo afetado e os gates exigidos; documentação isolada não exige executar suítes do runtime. Entregar commits pequenos por feature, com revisão nas fronteiras indicadas.
- **Sequência de schemas proposta:** `004` plano/sessões → `005` armazenamento → `006` catálogo → `007` continuidade. Confirmar o próximo número livre no Git ao implementar; migrações já distribuídas não são reescritas. Feedback pessoal entra depois como incremento aditivo separado, com o próximo número livre.

---

## 1. Visão de Cortes e Ordem no Caminho Crítico

- **Corte 1 — v0.2 (Agentes exclusivamente `read-only`):** `A1/A2` → projeções/checkpoints e inventário úteis (`A3/A4`) → catálogo/conta/sessões conforme dependências → continuidade e recomendação (`B1..B7`, `C1a..C1c`, `C2..C4`). `A5..A8` e `F1/F2` são incrementos posteriores com seus próprios critérios; não transformar as tarefas abaixo em uma única entrega indivisível.
  - **Gate v0.2 (critério de saída):** Zero-Cota + registro operacional + armazenamento/retenção (14 testes) + snapshots imutáveis/custos + onboarding guiado + `ProviderContext` real + recomendação + fila/transferência `read-only` entre Antigravity, Codex e Claude + bateria `5/5` de resume em leitura para Antigravity e Claude (Ressalva #1 do Gate M0) + revisão independente aprovada.
- **Corte 2 — v0.3 (Escrita isolada e protegida):** `B8..B10` + `F3` (somente após aprovação do Gate v0.2).
  - Worktree dedicada, single-writer fencing, reconciliação de efeito de ferramenta pós-crash, aprovações interativas e bateria `5× kill+resume` nos 3 CLIs.

---

## 2. Módulo A — Registro Operacional, Projeções de Contexto e Armazenamento/Retenção (`DP-C02`, `DP-C03`, `DP-C09`)

### `A1` — Contratos `@hs/protocol` de Registro Operacional, Armazenamento e Retenção
- **Fase / Escopo:** v0.2 · `Read-Only` (protocolo/schemas)
- **Dependências:** Gate v0.1-R fechado + decisões do documento 08 incorporadas + revisão técnica aplicável; A1/A2 formam a primeira entrega delimitada da nova fundação.
- **Arquivos-alvo:**
  - `packages/protocol/src/operational-plan.ts` (novo)
  - `packages/protocol/src/storage.ts` (novo)
  - `packages/protocol/src/index.ts` (exportar novos schemas/tipos)
  - `packages/protocol/src/operational-plan.test.ts` e `storage.test.ts` (novos)
- **Teste que falha primeiro:** `operational-plan.test.ts` valida rejeição de `verified_done` sem `evidenceRef` (ou invariante de schema), `PlanStepSchema`, `TaskAttemptSchema` e `StorageAuditSchema` com separação estrita das 4 dimensões.
- **Critérios de aceite:** todos os schemas com `z.strictObject`, tipos inferidos exportados, zero quebra nos testes existentes do protocolo.
- **Revisão independente:** não obrigatória individualmente (revisada junto com `A2`).
- **Rollback:** `git revert` do commit da tarefa (sem impacto em DB).

### `A2` — Migrações Aditivas `004_operational_plan_and_sessions.sql` e `005_storage_artifacts_and_retention.sql` + Repositórios Base
- **Fase / Escopo:** v0.2 · `Local State Write` (SQLite)
- **Dependências:** `A1`
- **Arquivos-alvo:**
  - `packages/core/src/db/migrations/004_operational_plan_and_sessions.sql` (novo; **nunca** tocar `003_provider_contexts.sql`)
  - `packages/core/src/db/migrations/005_storage_artifacts_and_retention.sql` (novo; aplicar após `004`, preservando `006` para catálogo e `007` para continuidade na sequência proposta; confirmar FKs/dependências antes de executar, sem criar migrações vazias para reservar números).
  - `packages/core/src/db/repos/{plans,attempts,sessions,zero-cota,storage-artifacts}.ts` (novos)
  - `packages/core/src/db/migrate.test.ts` (estender para upgrade limpo de DB `v0.1` → nova versão)
- **Teste que falha primeiro:** teste de migração abrindo um banco criado em `001`+`002`+`003` com dados reais (incluindo `provider_contexts`) e aplicando as novas migrações preservando 100% dos registros + teste de integridade das FKs e constraints `CHECK`.
- **Critérios de aceite:** upgrade idempotente sem perda de dados de `001`–`003`; `PlansRepo` impede marcar `verified_done` sem `evidence_ref` válida; `AttemptsRepo` incrementa `tasks.current_fencing_token` atomicamente em `BEGIN IMMEDIATE`.
- **Revisão independente:** **obrigatória** (esquema SQLite, FKs, preservação de `003_provider_contexts.sql`, fencing).
- **Rollback:** remover migrações ainda não distribuídas em branch de feature; em DB local de teste, recriar via fixture.

### `A3` — Projeções Determinísticas (Zero-Cota Enriquecido + Contador + `TaskCheckpoint` → `HandoffCapsule v2`)
- **Fase / Escopo:** v0.2 · `Read-Only` + `Local State Write` (`zero_cota_queries`)
- **Dependências:** `A2`
- **Arquivos-alvo:**
  - `packages/core/src/chat-l0/answer.ts` (adicionar intenções `plan_status`, `pause_reason`, `storage_status`, registro em `zero_cota_queries`, cabeçalho `asOf` + fontes)
  - `packages/core/src/insights/metrics.ts` (`buildOperations` lê `zero_cota_queries` fechando `zeroCotaAnswers`)
  - `packages/core/src/handoff/capsule-v2.ts` (novo: gera projeção mínima segura de `HandoffCapsule v2`, com orçamento alvo de 2.500 chars, recuperação progressiva por `artifactPointers` e tratamento de `expired_pointer`)
  - `packages/core/src/chat-l0/answer.test.ts`, `capsule-v2.test.ts`
- **Teste que falha primeiro:** (1) pergunta "o que falta?" diferencia `verified_done` de `claimed_done_unverified` com `asOf`, zero chamadas a adaptador/LLM e incrementa `insights.operations.zeroCotaAnswers`; (2) pergunta "quanto espaço o HS está usando?" responde do catálogo local sem LLM (Aceite DP-C09 #14); (3) cápsula excedendo o orçamento seleciona campos estruturados e referências sob demanda sem perder restrições, última ação confirmada ou efeitos desconhecidos; se o mínimo seguro não couber, retorna bloqueio explícito para revisão do orçamento, nunca truncamento cego; (4) referência expirada retorna `expired_pointer` legível (Aceite DP-C09 #10).
- **Critérios de aceite:** latência < 100 ms em fixture média; 100% determinístico em `pt-BR`, `en`, `es`.
- **Rollback:** reverter adição das novas intenções mantendo as 6 originais.

### `A4` — Auditor de Armazenamento e Reconciliação Física Sem Dupla Contagem + Extensão de RAM
- **Fase / Escopo:** v0.2 · `Read-Only`
- **Dependências:** `A2`
- **Arquivos-alvo:**
  - `packages/core/src/storage/audit.ts` (novo: varredura física `dataDir`, fórmula `sum(project) + shared_global + unindexed == total`, detecção de limiares de orçamento sem apagar nada)
  - `packages/core/src/insights/metrics.ts` (estender `buildPerfSnapshot` com `managedChildrenRssBytes` + `unmeasuredExternalNote`)
  - `packages/core/src/storage/audit.test.ts` (novo)
- **Teste que falha primeiro:** cria diretório temporário com 2 projetos + `harness.db` + `harness.db-wal` + arquivo compartilhado referenciado por 2 sessões + arquivo órfão não indexado e prova `sum(projectBytes) + sharedGlobalBytes === physicalTotalBytes` (`unindexedBytes` já é subconjunto de `sharedGlobalBytes`, nunca uma segunda soma) (Aceite DP-C09 #1) e disparo de alerta de orçamento sem exclusão (Aceite DP-C09 #11).
- **Critérios de aceite:** zero dupla contagem; relatório lista projetos, categorias, sessões e `unindexed_other`. RAM informa método, processos incluídos e horário; não confundir soma de working sets compartilhados com memória física exclusiva nem usar alerta do core como meta da árvore completa do app.
- **Revisão independente:** **obrigatória** (aritmética de reconciliação física).
- **Rollback:** desregistrar RPC `storage.audit`.

### `A5` — Grafo de Proteção (`artifact_references`), Fixação (`pinned`) e Prévia (*Dry-Run*) de Retenção
- **Fase / Escopo:** v0.2 · `Local State Write` (metadados de proteção)
- **Dependências:** `A4`
- **Arquivos-alvo:**
  - `packages/core/src/storage/protection.ts` (novo: criação/liberação de referências + consulta de elegibilidade)
  - `packages/core/src/storage/preview.ts` (novo: `storage.archive.preview` — somente leitura)
  - `packages/core/src/storage/protection.test.ts` (novo)
- **Teste que falha primeiro:** suíte cobrindo **Aceites DP-C09 #2, #3, #4 e #5**: (a) tarefa aberta/pausada/fila/reconciliação protege artefatos; (b) decisão/ADR ativa continua protegida após fase encerrada; (c) revisão/relatório dentro de 14 dias permanece protegido; (d) item `pinned = 1` nunca entra como elegível.
- **Critérios de aceite:** `preview` nunca modifica arquivo algum no disco e retorna o motivo exato de proteção de cada item ignorado.
- **Rollback:** desregistrar `storage.pin.set` / `storage.archive.preview`.

### `A6` — Motor Crash-Safe de Arquivamento, Restauração, Limpeza Reconstruível e Expiração Explícita
- **Fase / Escopo:** v0.2 · `Local State Write` (gerenciado por journal em `dataDir`)
- **Dependências:** `A5`
- **Arquivos-alvo:**
  - `packages/core/src/storage/retention-engine.ts` (novo: journal `retention_operations`, gzip + `sha256` + `fsync`, revalidação anti-corrida em `BEGIN IMMEDIATE`, recovery sweep no startup, `restore`, `pruneRebuildable`, `expireExplicit`)
  - `packages/core/src/scripts-registry/registry.ts` (registrar scripts N0 `storage.audit`, `storage.prune-rebuildable`, `storage.archive-execute`, `storage.restore` com flag `mutatesLocalState: true` excluída de `hs_run_script` de agentes)
  - `packages/core/src/storage/retention-engine.test.ts` (novo)
- **Teste que falha primeiro:** suíte cobrindo **Aceites DP-C09 #6, #7, #8, #9 e #10**:
  - reabrir ou fixar tarefa entre `preview` e `execute` → item marcado `skipped_now_protected` e preservado (#6);
  - arquivar e restaurar → conteúdo byte-a-byte e `sha256` idênticos (#7);
  - crash injetado após `.gz.tmp` e antes do commit SQLite → recovery no restart limpa `.tmp` e mantém original `active` (#8);
  - `pruneRebuildable` remove só `rebuildable_cache`/`rebuildable_index` sem tocar relatórios/histórico (#9);
  - `expireExplicit` (somente quando confirmado) remove corpo e mantém `expired_pointer` + `sha256` + relatório legível (#10).
- **Critérios de aceite:** 100% crash-safe no Windows (incluindo retry em `EBUSY`); zero remoção automática silenciosa.
- **Revisão independente:** **obrigatória** (risco de perda de dados e recovery de journal).
- **Rollback:** manter engine atrás de flag de recurso/somente `preview` até revisão passar.

### `A7` — Hardening de `NdjsonRecorder` (Backpressure, Segmentação, `ENOSPC`) e Manutenção Segura de SQLite/WAL
- **Fase / Escopo:** v0.2 · `Local State Write`
- **Dependências:** `A4`
- **Arquivos-alvo:**
  - `packages/core/src/raw/ndjson-recorder.ts` (segmentação e orçamento configurável de logs brutos (propostas iniciais 25 MB/segmento e 100 MB/tentativa), canal durável para fatos indispensáveis, backpressure e handler `ENOSPC` + registro em `storage_artifacts`)
  - `packages/core/src/db/sqlite.ts` (`auto_vacuum = INCREMENTAL` em bancos novos, `wal_autocheckpoint`, `journal_size_limit`)
  - `packages/core/src/storage/sqlite-maintenance.ts` (novo: `incremental_vacuum` + `VACUUM` explícito com pré-checagem de `2.2×` espaço livre e zero sessões ativas)
  - `packages/core/src/raw/ndjson-recorder.test.ts` e `sqlite-maintenance.test.ts`
- **Teste que falha primeiro:** simulação de erro `ENOSPC` no stream NDJSON emite `storage.disk_pressure.enospc` sem lançar exceção não tratada nem corromper SQLite; `VACUUM` com espaço livre `< 2.2×` é recusado com erro estruturado (Aceite DP-C09 #12).
- **Critérios de aceite:** zero corrupção em simulação de disco cheio; monitorar WAL e crescimento real sem tratar parâmetros SQLite como teto absoluto garantido. Atingir orçamento pode reduzir detalhes reconstruíveis com aviso de registro parcial, nunca descartar silenciosamente plano/checkpoint, decisões, provas ou estado de ferramenta. Sem capacidade de persistir fatos mínimos, interromper/impedir novo trabalho com estado explícito, preservando o que já foi gravado.
- **Revisão independente:** **obrigatória** (integridade do SQLite e pressão de disco).
- **Rollback:** reverter `sqlite-maintenance` mantendo apenas `wal_autocheckpoint`.

### `A8` — UI de Configurações → Armazenamento e Memória + Zero-Cota Atualizado (`pt-BR`/`en`/`es`)
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `A3`, `A6`, `A7`
- **Arquivos-alvo:**
  - `apps/desktop/src/views/settings/StorageMemoryView.tsx` (novo: 4 dimensões separadas, inventário reconciliado, prévia com protegidos, arquivar/restaurar, limpeza rebuildável, manutenção SQLite, políticas)
  - `apps/desktop/src/views/chat-l0/` (novos chips determinísticos + badge `0 tokens` + `asOf`)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
  - `apps/desktop/src/views/settings/StorageMemoryView.test.tsx`
- **Teste que falha primeiro:** renderiza os 4 cartões separados (disco, RAM, contexto, cache) sem somar grandezas (Aceite DP-C09 #13); exibe aviso explícito de que arquivo local não substitui backup; passa `parity.test.ts` e `no-literal-text.test.ts`.
- **Critérios de aceite:** segue `DESIGN.md` (4 temas, AA ≥ 4,5:1, teclado/ARIA), passa testes de i18n.
- **Rollback:** ocultar aba Armazenamento no menu de Configurações.

---

## 3. Módulo D — Snapshots Imutáveis de Preço, Semântica Financeira e Atualizador de Catálogo (`DP-C05`, `DP-C06`)

*(Pode executar em paralelo com o Módulo E logo após `A2`.)*

### `D1` — Migração `006_catalog_snapshots_and_profiles.sql` e Repositório Imutável de Snapshots
- **Fase / Escopo:** v0.2 · `Local State Write`
- **Dependências:** `A2`
- **Arquivos-alvo:**
  - `packages/core/src/db/migrations/006_catalog_snapshots_and_profiles.sql`
  - `packages/core/src/db/repos/catalog-snapshots.ts` (novo — **INSERT ONLY**, elimina a mutabilidade de `PricingRepo.upsertRates`)
  - `packages/core/src/pricing/seed-2026-12-01.ts` (exportar seed de preços como `CatalogSnapshot` imutável; a pesquisa de adequação é versionada em C1a, sem inventar notas para perfis históricos)
  - `packages/core/src/db/repos/catalog-snapshots.test.ts`
- **Teste que falha primeiro:** inserir novo snapshot `2026-12-15` com tarifa alterada do `gpt-6.2-sol` **não altera** o cálculo de uma tentativa antiga vinculada a `seed-2026-12-01`; `rollback` restaura `seed-2026-12-01` sem apagar `2026-12-15`.
- **Critérios de aceite:** zero sobrescrita histórica; `checked_at` separado de `effective_from`.
- **Revisão independente:** **obrigatória** (imutabilidade financeira).
- **Rollback:** manter leitura na tabela legada `price_tables` (não removida).

### `D2` — Motor Financeiro Honesto e Anti-Dupla-Contagem (`insights.financialSummary` + Relatórios)
- **Fase / Escopo:** v0.2 · `Read-Only`
- **Dependências:** `D1`, `A2`
- **Arquivos-alvo:**
  - `packages/core/src/insights/financial.ts` (novo: `observedTokens`, `apiReferenceEquivalent`, `providerCreditsDelta`, `actualBilledExtraUsd`, `subscriptionAllocationEstimateUsd` opt-in, `observedAccountQuotaDelta`)
  - `packages/core/src/insights/metrics.ts` (conectar `buildSpendByDay`, `buildLastTask`, `buildModels`, `buildCache` a dados reais de `token_ledger` + `task_attempts` quando houver sessões)
  - `packages/core/src/insights/financial.test.ts`
- **Teste que falha primeiro:** tarefa com 3 tentativas (1 pausada por cota no Antigravity + 1 descartada + 1 aceita no Codex) + subagente incluído no pai soma cada tentativa exatamente 1 vez, não duplica subagente, separa créditos de USD e nunca exibe rateio da assinatura sem opt-in explícito.
- **Critérios de aceite:** modelo sem tarifa no snapshot retorna `apiReferenceEquivalent.usd = null` (nunca `0`); anomalia `isUsingOverage: true` dispara alerta explícito.
- **Revisão independente:** **obrigatória** (aritmética e semântica financeira).
- **Rollback:** retornar stub `unavailable` em `insights.financialSummary`.

### `D3` — Atualizador Seguro de Catálogo (Allowlist Oficial, Validação, Diff, Offline, Rollback)
- **Fase / Escopo:** v0.2 · `Read-Only` (rede HTTPS somente allowlist) + `Local State Write`
- **Dependências:** `D1`
- **Arquivos-alvo:**
  - `packages/core/src/catalog/updater.ts` (novo: fetch allowlisted com timeout ≤ 10 s, Zod estrito, sanidade, diff estruturado, modo offline, atualização automática habilitada por padrão com cadência conservadora inicial de 24h, desativável e com botão manual)
  - `packages/core/src/rpc/methods.ts` (`catalog.status`, `catalog.snapshots.list`, `catalog.sync.check`, `catalog.snapshot.rollback`)
  - `packages/core/src/catalog/updater.test.ts`
- **Teste que falha primeiro:** (a) URL fora da allowlist rejeitada; (b) payload com preço negativo ou JSON corrompido falha em `failed_validation` preservando o snapshot ativo; (c) erro de rede mantém modo offline funcional; (d) sync bem-sucedido **nunca** altera `ProviderContext` nem cobertura de assinatura.
- **Critérios de aceite:** 100% testado offline com fetcher injetável (zero acesso de rede em `pnpm test`); default automático e modo offline/desativado cobertos. Fontes de preços são oficiais dos provedores; evidências de pesquisa usam também mantenedores oficiais dos benchmarks, validados separadamente em C1a.
- **Rollback:** definir `catalog_auto_check_hours = 0`.

### `D4` — UI de Semântica Financeira no Insights e Gestão de Catálogo nas Configurações
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `D2`, `D3`
- **Arquivos-alvo:**
  - `apps/desktop/src/views/insights/` (rótulos explícitos de equivalente API × cobrança extra × créditos × rateio opt-in)
  - `apps/desktop/src/views/settings/CatalogSettingsSection.tsx` (novo: versão ativa, `checked_at`, diff, botão "Verificar agora", rollback, toggle offline)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
- **Teste que falha primeiro:** UI exibe explicitamente `"Equivalente de referência (tabela API · não é cobrança da assinatura)"` e só mostra rateio se habilitado pelo usuário; passa testes i18n.
- **Critérios de aceite:** contraste AA, acessibilidade, zero confusão visual entre equivalente API e cobrança real.
- **Rollback:** ocultar seção de catálogo nas configurações.

---

## 4. Módulo E — Onboarding Guiado de Assinaturas e `ProviderContext` Live (`DP-C07`)

*(Pode executar em paralelo com o Módulo D logo após `A2`.)*

### `E1` — Probes Controlados de Identidade (`ProviderContext` Live) para Codex, Antigravity e Claude
- **Fase / Escopo:** v0.2 · `Read-Only` (probes zero-turn / leitura de conta)
- **Dependências:** `A2`
- **Arquivos-alvo:**
  - `packages/core/src/billing/provider-context.ts` (suporte explícito a `workspaceScope: 'personal'` somente quando o CLI confirmar `nativeAccountId` + escopo pessoal)
  - `packages/core/src/adapters/discovery/{codex,antigravity,claude}.ts` (novos: runners de descoberta populando `ProviderContextsRepo.beginDiscovery` → `finishDiscovery` → `recordEvidence`)
  - `packages/core/src/adapters/discovery/discovery.test.ts` (com fixtures gravadas de CLI)
- **Teste que falha primeiro:** (a) troca de `nativeAccountId` incrementa `generation` e invalida evidências/atestações da geração anterior; (b) ausência de `nativeAccountId` mantém `authorizeReadOnlyTarget` em *fail-closed* (`coverage_unverified`); (c) presença de `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` no env pai é removida por `buildChildEnv` e reportada no diagnóstico.
- **Critérios de aceite:** nenhum arquivo privado de credencial é lido; zero custódia de token; documentação das lacunas reais caso `agy` ou `claude` não exponham `nativeAccountId` na versão instalada.
- **Revisão independente:** **obrigatória** (segurança de identidade e fronteiras ADR-0005/ADR-0024).
- **Rollback:** manter `ProviderContext` em modo manual/fixture sem desbloquear execução automática.

### `E2` — Serviço de Onboarding Guiado e Máquina de Prontidão (`connected ≠ ready`)
- **Fase / Escopo:** v0.2 · `Read-Only` + abertura de navegador externo / terminal preparado
- **Dependências:** `E1`
- **Arquivos-alvo:**
  - `packages/protocol/src/onboarding.ts` (novo)
  - `packages/core/src/onboarding/service.ts` (novo: `providers.readiness.list`, `providers.onboarding.{start,cancel,verify}`; fluxo nativo oficial quando validado por capacidade; Codex `account/login/start` `{ type: 'chatgpt' | 'chatgptDeviceCode' }` sob validação + fallback terminal preparado; Antigravity e Claude começam com terminal externo preparado sem `*_API_KEY` onde não houver fluxo nativo homologado)
  - `packages/core/src/onboarding/service.test.ts`
- **Teste que falha primeiro:** (a) tentativa de passar `apiKey` ou `chatgptAuthTokens` ao serviço Codex é rejeitada em tempo de schema/código; (b) `cancel` encerra fluxo `authenticating` sem vazar processo; (c) estado `connected_unverified` permanece distinto de `ready_read_only` enquanto faltar cota ou atestação do Claude.
- **Critérios de aceite:** 100% aderente à ADR-0005 e ADR-0028; zero WebView embutida.
- **Revisão independente:** **obrigatória** (segurança de autenticação e aderência aos fluxos oficiais; não criar um veto genérico de ToS sem fonte/regra aplicável).
- **Rollback:** restringir canais de onboarding a "instruções manuais + botão verificar".

### `E3` — Comandos Tauri Seguros para Abrir URL Oficial e Terminal Preparado no Windows
- **Fase / Escopo:** v0.2 · Desktop Rust (`apps/desktop/src-tauri`)
- **Dependências:** `E2`
- **Arquivos-alvo:**
  - `apps/desktop/src-tauri/src/onboarding_launch.rs` (novo: abrir `https://` validada no navegador padrão + abrir PowerShell externo sanitizado sem `*_API_KEY` apenas para comandos allowlisted `codex login`, `agy login`, `claude`)
  - `apps/desktop/src-tauri/src/lib.rs`
- **Teste que falha primeiro:** `cargo test` prova que URLs não-HTTPS (`file://`, `javascript:`, `http://`) e comandos fora da allowlist são recusados.
- **Critérios de aceite:** `cargo test` verde; zero injeção de shell.
- **Revisão independente:** **obrigatória** (fronteira de comando OS no Rust).
- **Rollback:** remover comandos Tauri mantendo cópia do comando para o usuário.

### `E4` — UI "Contas e conexões" (Cartões de Prontidão, Fluxo Guiado e i18n)
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `E2`, `E3`
- **Arquivos-alvo:**
  - `apps/desktop/src/views/settings/AccountsConnectionsView.tsx` (novo)
  - `apps/desktop/src/workspace/Welcome.tsx` (atalho opcional para conectar assinaturas)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
- **Teste que falha primeiro:** `AccountsConnectionsView.test.tsx` comprova distinção visual entre `Conectado (não verificado)` e `Pronto (somente leitura)`, cancelamento via teclado (`Esc`) e anúncio `aria-live`.
- **Critérios de aceite:** segue `DESIGN.md`, passa `parity.test.ts` e `no-literal-text.test.ts`.
- **Rollback:** ocultar link na Welcome mantendo página em Configurações.

---

## 5. Módulo B — Continuidade Entre Harnesses, Sessões e Fila de Cota (`DP-C01`, `DP-C02`, `DP-C03`)

### Parte B1 — Corte v0.2 (`read-only`)

### `B1` — Migração `007_continuity_queue_and_checkpoints.sql` + Correção de Bucket `3p` no `decideRoute`
- **Fase / Escopo:** v0.2 · `Local State Write` + `Read-Only` routing
- **Dependências:** `A2`, `D1`
- **Arquivos-alvo:**
  - `packages/core/src/db/migrations/007_continuity_queue_and_checkpoints.sql`
  - `packages/core/src/db/repos/{checkpoints,continuity-queue,transfers}.ts` (novos)
  - `packages/core/src/routing/decision.ts` (corrigir linha 172 para resolver bucket/janelas via catálogo/perfil: `gemini` vs `3p` no Antigravity, `not_applicable` no Codex Pro `5h`)
  - `packages/core/src/routing/decision.test.ts`
- **Teste que falha primeiro:** rota com modelo `3p` no Antigravity valida `3p:5h` e `3p:7d` (não `gemini:5h`); Codex Pro com `5h = not_applicable` e `7d = 80%` é elegível.
- **Critérios de aceite:** zero regressão nos testes existentes de `decision.test.ts`.
- **Rollback:** manter bucket resolution atrás do catálogo com fallback para o comportamento anterior.

### `B2` — `SessionManager` e Adaptadores `read-only` (Codex App Server, Antigravity ACP/Headless, Claude Stream-JSON) + `T2.7`
- **Fase / Escopo:** v0.2 · `Read-Only` para agentes (execução somente leitura)
- **Dependências:** `B1`, `E1`, `A7`
- **Arquivos-alvo:**
  - `packages/core/src/sessions/manager.ts` (novo: ciclo de vida `sessions`, `fencing_token`, prova de parada `rpc_confirmed` homologada / `process_exit` da árvore gerenciada, rejeição de `late_event_ignored`, interrupção imediata ao confirmar exaustão de cota evitando corrida com espera nativa do CLI)
  - `packages/core/src/adapters/{codex,antigravity,claude}/session-adapter.ts` (novos, exclusivamente `read-only`: Codex `sandbox: 'read-only'`, Antigravity `--mode plan --sandbox` / ACP `mode: 'plan'`, Claude `--restricted --permission-mode plan --tools "Read,Grep,Glob" --strict-mcp-config`)
  - `packages/core/src/context/{preflight,precision-mode,output-filter}.ts` (implementação de `T2.7` em TypeScript preservando erro bruto + `ArtifactRef`)
  - `packages/core/src/sessions/manager.test.ts`
- **Teste que falha primeiro:** (a) tentativa de abrir sessão `workspace-write` na v0.2 é recusada (`write_requires_isolation`); (b) evento tardio com `fencingToken` antigo não altera estado da tarefa e grava `attempt.late_event_ignored`; (c) ao detectar exaustão de cota no stream, o adaptador interrompe o CLI imediatamente em vez de aguardar retry nativo; (d) no Antigravity headless, `--mode plan --sandbox` está sempre presente; (e) token de fencing vencido ou TTL expirado com processo anterior ainda vivo não autoriza sucessor; resposta de cancelamento sem confirmação de inatividade permanece bloqueada.
- **Critérios de aceite:** `sessions.list` retorna sessões reais com `ContextRing` e `WarmthState` (ADR-0018/0021); bateria controlada `5/5` de resume em leitura no Antigravity e Claude executada com aprovação do PO (fechando Ressalva #1 do Gate M0 para leitura).
- **Revisão independente:** **obrigatória** (fencing, prova de parada, confinamento read-only, anti-corrida com retry nativo).
- **Rollback:** manter `sessions.list` em modo stub `[]` até aprovação da revisão.

### `B3` — `harness-bridge` MCP Somente Leitura com `hs_artifact_fetch` Escopado (`T2.10`)
- **Fase / Escopo:** v0.2 · `Read-Only`
- **Dependências:** `A3`, `A6`, `B2`
- **Arquivos-alvo:**
  - `packages/mcp-bridge/src/server.ts` (novo: expõe somente ferramentas read-only `hs_task_context`, `hs_artifact_fetch(taskId, checkpointId, artifactId, byteRange)` e `hs_run_script` filtrado para `mutatesLocalState: false`)
  - `packages/mcp-bridge/src/server.test.ts`
- **Teste que falha primeiro:** (a) pedido de `artifactId` de outro projeto ou outra tarefa é negado; (b) tentativa de invocar `storage.archive-execute` por `hs_run_script` é negada; (c) artefato em `expired_pointer` retorna metadados íntegros + código `artifact_body_expired`.
- **Critérios de aceite:** zero path traversal; zero escrita via MCP na v0.2.
- **Revisão independente:** **obrigatória** (fronteira de segurança MCP).
- **Rollback:** não anexar `mcpServers` nos adaptadores (entregar apenas `HandoffCapsule v2` textual).

### `B4` — Classificador de Parada, `CheckpointBuilder` e `ReconciliationService`
- **Fase / Escopo:** v0.2 · `Local State Write`
- **Dependências:** `B2`, `A3`
- **Arquivos-alvo:**
  - `packages/core/src/continuity/stop-classifier.ts` (separa `quota_exhausted` de erro de rede, auth, permissão, cancelamento ou erro de ferramenta)
  - `packages/core/src/continuity/checkpoint-builder.ts` (gera `TaskCheckpoint` + `HandoffCapsule v2` + `artifact_references`)
  - `packages/core/src/continuity/reconciliation.ts` (detecta `tool_call` aberta ou divergência `tree_state_hash`, bloqueia retomada automática até decisão explícita)
  - `packages/core/src/continuity/checkpoint-builder.test.ts`
- **Teste que falha primeiro:** erro transitório de rede (`ETIMEDOUT`) ou `429` sem prova de exaustão de janela NÃO dispara fila de cota/transferência, usa retry limitado; só exaustão confirmada da janela/pool aplicável habilita esse fluxo. `tool_call` sem `tool_result` força `reconciliation_required` e bloqueia `transfer.execute`.
- **Critérios de aceite:** 100% dos tipos de parada classificados com teste unitário.
- **Rollback:** reverter para pausa manual simples.

### `B5` — `ContinuityScheduler` (Fila Persistente de Cota, `resetsAt` + Jitter, Wake/Restart, Anti-Corrida)
- **Fase / Escopo:** v0.2 · `Local State Write`
- **Dependências:** `B4`, `E1`
- **Arquivos-alvo:**
  - `packages/core/src/continuity/queue-scheduler.ts` (novo: fila persistente, wake/clock-jump detector, timer `resetsAt + jitter`, revalidação ativa obrigatória de `5h` e `7d`, verificação de `expected_account_ref`/`expected_generation`, cancelamento transacional)
  - `packages/core/src/telemetry/quota/scheduler.ts` (gravar `account_ref` e `provider_generation` em `quota_snapshots`)
  - `packages/core/src/continuity/queue-scheduler.test.ts`
- **Teste que falha primeiro:** (a) após restart do core com `now > resetsAt`, o scheduler **revalida a cota** e NÃO dispara turno direto; (b) se `5h` resetou mas `7d = 0%`, mantém em `waiting` citando `7d`; (c) troca de `accountRef` move para `blocked_account_changed`; (d) corrida simulada entre `cancel()` e timer de revalidação jamais despacha turno cancelado; (e) item vencido após `expires_at` vai para `expired_needs_review`.
- **Critérios de aceite:** default notifica e pede confirmação após revalidar; retomada automática somente leitura depende de opt-in vigente e nova autorização. Nenhuma promessa de execução com HS fechado; zero corrida sob testes determinísticos com relógio injetado.
- **Revisão independente:** **obrigatória** (concorrência, timers, restart e identidade).
- **Rollback:** desabilitar `queue-scheduler` mantendo modo `manual_pause`.

### `B6` — Motor de Transferência Entre Harnesses (`Antigravity → Codex/Claude`, `read-only`)
- **Fase / Escopo:** v0.2 · `Read-Only` para agentes
- **Dependências:** `B3`, `B5`
- **Arquivos-alvo:**
  - `packages/core/src/continuity/transfer-service.ts` (novo: `continuity.transfer.preview`, `continuity.transfer.execute`, revalidação completa no lançamento via `authorizeReadOnlyTarget`, suporte a `propose_transfer` e opt-in `allow_preauthorized_read_transfer`)
  - `packages/core/src/rpc/methods.ts` (registrar RPCs de continuidade/reconciliação)
  - `packages/core/src/continuity/transfer-service.test.ts`
- **Teste que falha primeiro:** (a) Antigravity esgota `gemini:5h` → parada provada → checkpoint criado → prévia sugere Codex/Claude elegível → execução valida `ProviderContext` no instante do lançamento, entrega `HandoffCapsule v2` e vincula `att_2.parentAttemptId = att_1.id`; (b) se destino perder cota entre prévia e clique final, aborta limpo sem iniciar sessão; (c) provedor fora de `project.allowedProviders` nunca é sugerido nem aceito.
- **Critérios de aceite:** nenhuma substituição silenciosa (ADR-0019); tokens de `att_1` e `att_2` somam sem duplicação.
- **Revisão independente:** **obrigatória** (autorização em tempo de lançamento e fronteira de privacidade).
- **Rollback:** desabilitar `continuity.transfer.execute` mantendo apenas exportação manual de `HandoffCapsule v2`.

### `B7` — UI de Pausa por Cota, Prévia de Transferência, Fila Persistente e Reconciliação
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `B5`, `B6`
- **Arquivos-alvo:**
  - `apps/desktop/src/views/tasks/{ContinuityQueuePanel,TransferPreviewDialog,ReconciliationDialog}.tsx` (novos)
  - `apps/desktop/src/workspace/DispatcherHost.tsx` (banner de pausa por cota integrado ao Dispatcher inferior WS-05/06)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
- **Teste que falha primeiro:** testes RTL validando prévia de transferência (origem, destino, cota, modo read-only, cápsula, cancelar com `Esc`), fila com status honesto e alerta de reconciliação (`role="alertdialog"`).
- **Critérios de aceite:** preservação 100% do layout aprovado; `parity.test.ts` e `no-literal-text.test.ts` verdes.
- **Rollback:** ocultar ações de transferência/fila na UI.

---

### Parte B2 — Corte v0.3 (`workspace-write` protegido — somente pós-Gate v0.2)

### `B8` — Gerenciador de Worktree Isolada e Single-Writer Fencing (`v0.3`)
- **Fase / Escopo:** v0.3 · `Workspace Write` (em worktree dedicada, nunca no checkout principal)
- **Dependências:** Gate v0.2 aprovado
- **Arquivos-alvo:**
  - `packages/core/src/git/worktree-manager.ts` (novo: criação/limpeza controlada de worktree por tarefa + lock exclusivo em `worktree_locks` com `fencing_token` + heartbeat/TTL)
  - `packages/core/src/routing/decision.ts` (liberar `workspace-write` somente quando `worktree_path` isolada + lock exclusivo ativo + `allow_additional_billing=false`)
  - `packages/core/src/git/worktree-manager.test.ts`
- **Teste que falha primeiro:** duas tentativas simultâneas de escrita no mesmo worktree falham na aquisição do lock; escrita no checkout raiz do projeto é sempre bloqueada; lock/TTL vencido não permite nova escrita enquanto o processo anterior não estiver comprovadamente parado. Fencing no SQLite não revoga acesso ao filesystem de um processo vivo.
- **Revisão independente:** **obrigatória** (single-writer e segurança de repositório).
- **Rollback:** restaurar bloqueio incondicional `write_requires_isolation` em `decision.ts`.

### `B9` — Adaptadores `workspace-write` com Aprovações Interativas e Bateria `5× kill+resume` (`T3.2`)
- **Fase / Escopo:** v0.3 · `Workspace Write`
- **Dependências:** `B8`
- **Arquivos-alvo:**
  - `packages/core/src/adapters/{codex,antigravity,claude}/write-adapter.ts` (aprovações interativas Codex `requestApproval`, Antigravity ACP `session/request_permission`, Claude `--permission-prompt-tool mcp__hs__permission_prompt`)
  - `docs/qa/v0.3-kill-resume-evidence.md` (evidência da bateria `5× kill+resume` nos 3 CLIs)
- **Teste que falha primeiro:** recusa de aprovação mantém `tree_state_hash` inalterado; kill abrupto durante `tool_call` leva obrigatoriamente a `reconciliation_required` sem dupla escrita.
- **Revisão independente:** **obrigatória** (Ressalva #1 do Gate M0 para escrita).
- **Rollback:** desabilitar `workspace-write` mantendo v0.2 read-only íntegra.

### `B10` — Transferência com Consentimento Explícito em `workspace-write` e Revisão Independente
- **Fase / Escopo:** v0.3 · `Workspace Write`
- **Dependências:** `B9`
- **Arquivos-alvo:**
  - `packages/core/src/continuity/transfer-service.ts` (habilitar transferência no mesmo worktree somente após `stop_proof` + `toolEffectState !== 'unknown_requires_reconciliation'` + consentimento explícito do usuário + novo `fencing_token`)
  - `packages/core/src/continuity/independent-review.ts` (garantir sessão nova e provedor diferente/isolado em `purpose = 'review'`, jamais reciclando Warm Chat do autor)
- **Teste que falha primeiro:** tentativa de transferir escrita sem `stop_proof` ou sem consentimento explícito falha; revisão independente ignora Warm Chat do autor e abre sessão nova.
- **Revisão independente:** **obrigatória**.
- **Rollback:** restringir transferência a `read-only`.

---

## 6. Módulo C — Pesquisa, Preferência Pessoal e Routing Studio Simples/Detalhado (`DP-C04`, `DP-C05`, `DP-C06`)

O contrato completo está no [documento 08](./08-decisoes-aprovadas-e-recomendacao-personalizada.md). `C1` passa a nomear o conjunto `C1a/C1b/C1c`; referências anteriores a C1 só estão concluídas quando os três incrementos aplicáveis tiverem aceite. Cada incremento é uma feature separada, não um único commit.

### `C1a` — Evidências de Pesquisa e Baseline por Tipo de Tarefa
- **Fase / Escopo:** v0.2 · catálogo/metadados locais; sem turnos de LLM
- **Dependências:** `D1`, `D3` (pipeline de atualização seguro)
- **Arquivos-alvo:** `packages/protocol/src/model-recommendation.ts`, `packages/core/src/catalog/benchmark-evidence.ts`, pesquisa/seed versionado, fixtures e testes correspondentes (novos).
- **Teste que falha primeiro:** catálogo sem histórico pessoal recomenda por evidências comparáveis; uma nota sem fonte/configuração/versão é rejeitada ou marcada insuficiente, nunca preenchida com zero. Métricas diferentes não são agregadas cegamente e a nota original permanece imutável após atualização/rollback.
- **Critérios de aceite:** seed utilizável offline com benchmark/versão, métrica e direção, nota publicada, fonte/data, tipo de tarefa, modelo/versão/esforço e configuração do agente quando disponível. Modelo anunciado sem adequação conhecida não ganha equivalência automaticamente. `taskType`, papel e classe de risco são dimensões separadas. Pesquisa dos resultados reais é parte desta tarefa; a antiga matriz nominal não vale como seed pesquisado.
- **Revisão independente:** **obrigatória** para procedência/comparabilidade e limites da normalização.
- **Rollback:** preservar último snapshot confiável e sinalizar idade/lacunas.

### `C1b` — Feedback Pessoal Persistente e Revisável
- **Fase / Escopo:** v0.2 · `Local State Write`, somente ação do usuário; sem LLM
- **Dependências:** `A2`, `B1`, `C1a`
- **Arquivos-alvo:** contratos de feedback/perfil em `@hs/protocol`, migração aditiva no próximo número livre, `packages/core/src/db/repos/task-feedback.ts`, RPCs de listar/votar/alterar/retirar/resetar e testes (novos).
- **Teste que falha primeiro:** voto repetido é idempotente; trocar 👍 por 👎 ou retirar recalcula uma única amostra; ausência de voto não penaliza; reset do escopo apaga a influência futura sem alterar benchmarks ou falsificar decisões históricas. Um voto de tarefa multi-harness sem atribuição inequívoca não afeta todos os modelos.
- **Critérios de aceite:** persistir usuário/perfil, tarefa/contribuição lógica, tipo/papel, alvo efetivo e versão/esforço/harness, entrega/tentativa e revisão. Somente votos ativos contam; retomadas/novas tentativas não multiplicam votos para o mesmo escopo. Perfil local isolado por usuário, opção por projeto, sem coleta em nuvem por padrão. A CLI/MCP não pode autoavaliar a própria entrega. Atualização do catálogo não apaga nem ressuscita votos; aliases/versões novas exigem regra explícita.
- **Revisão independente:** **obrigatória** para atribuição, isolamento, idempotência e retirada/reset.
- **Rollback:** desabilitar gravação/personalização preservando dados e recomendações públicas.

### `C1c` — Recomendador Determinístico com Ajuste Gradual e Explicação
- **Fase / Escopo:** v0.2 · `Read-Only`
- **Dependências:** `C1a`, `C1b`, `B1`
- **Arquivos-alvo:** `packages/core/src/routing/recommender.ts`, `routing.recommend`, `recommender.test.ts` e integração com prévia/simulador.
- **Teste que falha primeiro:** mantendo contexto/base constantes, positivo aumenta e negativo diminui o ajuste daquele modelo para aquele tipo de tarefa em casos fora da saturação; no limite, provar monotonicidade sem exigir ultrapassá-lo; retirada desfaz a influência; poucos votos têm peso limitado; não existe promoção automática por cinco amostras. Nota pública, preferência pessoal e verificação operacional permanecem campos distintos. Modelo inelegível nunca é recomendado para execução, mesmo com muitos positivos.
- **Critérios de aceite:** algoritmo versionado e explicável, ajustando gradualmente desde os primeiros votos; valores são índices de ranking, não probabilidades de sucesso nem notas publicadas alteradas. Verificações, restrições/cobertura e política fixada precedem ordenação; preferência não transforma teste falho em sucesso. Sem pesquisa comparável, marcar insuficiência e apresentar evidência pessoal separada; sem exploração silenciosa com modelo inferior. Revisão independente não reutiliza Warm Chat do autor. Motivos via chaves i18n, snapshots de versões/base/escopo para reprodução, nenhuma mudança em tarefa já em execução.
- **Revisão independente:** **obrigatória** para propriedades do ranking e separação das fontes.
- **Rollback:** desativar ajuste pessoal, mantendo baseline pesquisado e filtro de elegibilidade.

### `C2` — Extensão de `RoutingPolicyV2` com Política de Continuidade e Presets Simples
- **Fase / Escopo:** v0.2 · `Local State Write` (`.harness-studio/routing.yaml` + `routing_policies`)
- **Dependências:** `C1c`, `B1`
- **Arquivos-alvo:**
  - `packages/protocol/src/routing-v2.ts` (adicionar campo opcional `continuity: ContinuityPolicySchema`)
  - `packages/core/src/routing/presets.ts` (novo: presets determinísticos `save_quota`, `balanced`, `max_quality` mapeando para YAML v2 auditável)
  - `packages/core/src/routing/service.test.ts`
- **Teste que falha primeiro:** política v2 antiga sem campo `continuity` continua válida com default `manual_pause`; preset simples gera YAML v2 válido e versionado com rollback em `routing.history`.
- **Critérios de aceite:** 100% retrocompatível com `.harness-studio/routing.yaml` existente.
- **Rollback:** ignorar seção `continuity` se ausente.

### `C3` — Recomendação no Dispatcher e Avaliação Pós-Entrega (WS-05/06)
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `C1b`, `C1c`, `B7`
- **Arquivos-alvo:**
  - `apps/desktop/src/workspace/DispatcherHost.tsx` + `RecommendationBadge.tsx` e controle de feedback junto da entrega/Tarefas (novos)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
- **Teste que falha primeiro:** distingue `Pesquisas e benchmarks`, `Personalizada para você` e `Evidência insuficiente`; exibe sugestão/razão e alternativas bloqueadas com motivo. 👍/👎 são opcionais e acessíveis, com alterar/retirar; voto de fluxo multiagente não é atribuído a modelos sem contribuição identificada. Erro de gravação preserva o voto anterior e retry não duplica amostra.
- **Critérios de aceite:** mantém Dispatcher inferior (WS-05/06) e círculos no topo; teclado/ARIA e `pt-BR/en/es`. Avaliação e verificação técnica aparecem separadas, com tipo/escopo visíveis. Zero-Cota explica a recomendação pelo registro local, sem LLM.
- **Rollback:** voltar ao seletor simples de `dispatch.options`.

### `C4` — Routing Studio: Visão `Simples` × `Detalhado`
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `C2`, `C3`
- **Arquivos-alvo:**
  - `apps/desktop/src/views/routing/` (alternância `Simples` × `Detalhado`, pesquisa/personalização/resultados separados, controles de continuidade, gerenciar avaliações, desligar/redefinir perfil, prévia e simulador)
  - `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`
- **Teste que falha primeiro:** alterar preset mostra diff/prévia e preserva histórico/simulador. A visão detalhada conserva nota original/fonte/configuração e mostra contagens/ajuste pessoal separados. Desligar/resetar personalização confirma escopo, remove influência futura e não apaga baseline público; novas versões do catálogo não recuperam votos retirados.
- **Critérios de aceite:** ambos os modos editam o mesmo `RoutingPolicyV2` versionado.
- **Rollback:** fixar Routing Studio na visão Detalhada existente.

---

## 7. Módulo F — Extensibilidade de Provedores (`DP-C08`)

### `F1` — `ProviderSlugSchema`, `ProviderAdapterManifest` e `ProviderRegistry` no Core
- **Fase / Escopo:** v0.2 · `Read-Only` (refatoração estrutural limpa)
- **Dependências:** `A1`, `E2`
- **Arquivos-alvo:**
  - `packages/protocol/src/ids.ts`, `packages/protocol/src/insights.ts`, `packages/protocol/src/provider-manifest.ts` (novo)
  - `packages/core/src/providers/registry.ts` (novo: registra os 3 oficiais + metadados de `research_candidate` para Openbot/Grok/Cursor como não-executáveis)
  - `packages/core/src/insights/metrics.ts`, `packages/core/src/telemetry/quota/scheduler.ts`, `packages/core/src/rpc/methods.ts` (remover loops hardcoded sobre 3 provedores)
  - `packages/core/src/providers/registry.test.ts`
- **Teste que falha primeiro:** registrar um adaptador mock `test-provider` em teste unitário funciona em `QuotaScheduler`, `InsightsSummary` e `decideRoute` sem editar enum central; provedor `maturity: 'research'` é bloqueado em `decideRoute`.
- **Critérios de aceite:** zero quebra nos 3 provedores oficiais; nenhum candidato de pesquisa liberado para execução.
- **Rollback:** manter alias `PROVIDER_IDS` para os 3 oficiais.

### `F2` — Evolução da Barra Superior (`QuotaOrbs`) com Pílula `+N` para 4+ Provedores
- **Fase / Escopo:** v0.2 · UI + i18n
- **Dependências:** `F1`
- **Arquivos-alvo:**
  - `apps/desktop/src/indicators/QuotaOrbs.tsx` e `QuotaOrbs.test.tsx`
- **Teste que falha primeiro:** com 3 provedores renderiza exatamente 3 círculos ao lado da marca HS (zero regressão visual); com 4+ provedores em fixture renderiza 3 círculos + pílula `+1` acessível por teclado abrindo popover unificado (nunca migra círculos para o Agent Dock).
- **Critérios de aceite:** invariante `DESIGN.md` 100% preservado.
- **Rollback:** renderizar apenas os 3 provedores oficiais.

### `F3` — Checklist Formal e Template de Mini-Gate M0 para Novos Provedores (`v0.3`)
- **Fase / Escopo:** v0.3 · Documentação técnica + harness de conformidade
- **Dependências:** `F1`, Gate v0.2
- **Arquivos-alvo:**
  - `docs/adr/template-novo-provedor-m0.md` e `packages/core/src/adapters/conformance-suite.ts` (suíte reutilizável de testes de contrato: read-only, stop proof, token arithmetic, quota three-state, zero credential custody)
- **Teste que falha primeiro:** a própria suíte de conformidade roda contra os mocks dos 3 provedores oficiais e falha propositalmente quando um adaptador viola `allow_additional_billing` ou duplica tokens.
- **Critérios de aceite:** qualquer futuro candidato (Openbot, Grok, Cursor) tem barra técnica objetiva antes de entrar no produto.
- **Rollback:** manter como documentação/test-helper opcional.

---

## 8. Matriz de Rastreabilidade dos Critérios de Aceite dos Documentos-Fonte

| Fonte de Critérios | Critério / Exigência | Tarefas que Comprovam |
|---|---|---|
| **Decisões de Produto §10** | Continuidade Antigravity → Codex/Claude sem perder progresso ou duplicar escrita | `B4`, `B6`, `B8`, `B10` |
| **Decisões de Produto §10** | Fila persistente sobrevive a restart/sleep e revalida cota real pós-reset | `B5` |
| **Decisões de Produto §10** | Zero-Cota responde fase/pendências/pausa/armazenamento sem LLM com `asOf` | `A3`, `A8` |
| **Decisões de Produto §4/§10 + documento 08** | Baseline pesquisado por tarefa; feedback pessoal opcional/revisável; recomendação explicável; Routing Studio Simples/Detalhado | `C1a`, `C1b`, `C1c`, `C2`, `C3`, `C4` |
| **Decisões de Produto §10** | Semântica financeira honesta + snapshots imutáveis + catálogo offline/rollback | `D1`, `D2`, `D3`, `D4` |
| **Decisões de Produto §10** | Onboarding guiado sem custódia + `connected ≠ ready` | `E1`, `E2`, `E3`, `E4` |
| **Decisões de Produto §10** | Extensibilidade sem reescrever núcleo + 3 círculos preservados | `F1`, `F2`, `F3` |
| **Continuidade Brief §7** | Prova de parada, single-writer fencing, reconciliação de efeito desconhecido, anti-corrida espera nativa, sem substituição silenciosa | `B2`, `B4`, `B5`, `B6`, `B8`, `B9`, `B10` |
| **Armazenamento Política §10** | Todos os **14 cenários obrigatórios** (reconciliação, proteções, anti-corrida, arquivamento/restauração, crash recovery, rebuildáveis, ponteiro expirado, alertas, `ENOSPC`/WAL, 4 dimensões na UI, Zero-Cota) | `A3`, `A4`, `A5`, `A6`, `A7`, `A8` *(tabela 1:1 em `04-armazenamento` §8)* |

---

## 9. Estimativa Histórica — Recalcular Após o Desdobramento de C1

> A tabela abaixo preserva a estimativa original do Neon para rastreabilidade. Ela antecede C1a/C1b/C1c, feedback e seus testes/revisões; **não é estimativa válida do escopo atualizado nem compromisso de prazo**. Recalcular contagens, esforço e caminho crítico após revisar as dependências e o backlog; não embutir o trabalho novo nas antigas 29 tarefas/20–28 sessões. Os incrementos entregam valor e são revisados separadamente.

| Módulo / Corte | Tarefas | Esforço Estimado | Revisões Independentes Obrigatórias |
|---|---|---|---|
| **Módulo A** (Registro, Projeções, Armazenamento/Retenção) | `A1`–`A8` (8 tarefas) | 5–7 sessões | 4 pontos (`A2`, `A4`, `A6`, `A7`) |
| **Módulo D** (Snapshots Imutáveis, Custos, Catálogo) | `D1`–`D4` (4 tarefas) | 2,5–3,5 sessões | 2 pontos (`D1`, `D2`) |
| **Módulo E** (Onboarding Guiado + `ProviderContext` Live) | `E1`–`E4` (4 tarefas) | 3–4 sessões | 3 pontos (`E1`, `E2`, `E3`) |
| **Módulo B1** (Sessões Leitura, `T2.7`/`T2.10`, Fila, Transferência Leitura) | `B1`–`B7` (7 tarefas) | 6–8 sessões | 4 pontos (`B2`, `B3`, `B5`, `B6`) |
| **Módulo C** (Recomendação + Routing Studio Simples/Detalhado) | `C1`–`C4` (4 tarefas) | 2,5–3,5 sessões | 1 ponto (Gate v0.2) |
| **Módulo F (v0.2)** (Registry Extensível + `+N` no Topo) | `F1`–`F2` (2 tarefas) | 1,5–2 sessões | 1 ponto (Gate v0.2) |
| **Subtotal Corte v0.2 (`read-only`)** | **29 tarefas** | **~20–28 sessões** *(com paralelismo D/E: ~16–22 em caminho crítico)* | **Gate v0.2 completo** |
| **Módulo B2 + F3 (`v0.3` escrita protegida)** | `B8`–`B10`, `F3` (4 tarefas) | 4–6 sessões | 3 pontos (`B8`, `B9`, `B10`) + **Gate v0.3** |

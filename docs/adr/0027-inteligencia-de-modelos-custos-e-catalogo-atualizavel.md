# ADR-0027: Inteligência de Modelos, Semântica Financeira e Catálogo Atualizável Imutável

- **Status:** Proposta (2026-12-09 — aguardando revisão independente e aprovação do PO)
- **Data:** 2026-12-09
- **Complementa:** ADR-0006 (Cobrança e Proteção contra Custos Adicionais), ADR-0008 (Telemetria e Atribuição de Tokens), ADR-0023 (Métricas de Insights e Metodologia de Economia)
- **Decisões de produto associadas:** DP-C05, DP-C06

## Contexto

Hoje o Harness Studio já possui uma tabela de preços semente (`PRICE_TABLE_2026_12_01`) e o motor inicial `decideRoute`. Entretanto, a inspeção do código em `89e46c3` revelou três lacunas estruturais que impedem cumprir DP-C05 e DP-C06 com honestidade técnica:

1. **Mutabilidade histórica em `PricingRepo.upsertRates` (`packages/core/src/db/repos/pricing.ts:118-137`):** a cláusula `ON CONFLICT (...) DO UPDATE SET price = excluded.price, price_table_version = excluded.price_table_version, source_url = excluded.source_url` sobrescreve tarifas antigas quando uma nova tabela é inserida na mesma chave, quebrando a reprodutibilidade de relatórios históricos.
2. **Roteamento cego à adequação do modelo:** `decideRoute` hoje apenas percorre `[prefer, ...alternatives]` na ordem estática do YAML, sem explicar *por que* um modelo é mais adequado para determinada classe/natureza de tarefa nem combinar perfis curados com evidência empírica observada no próprio projeto.
3. **Risco de confusão financeira:** em assinaturas com franquia fechada (Plus/Pro/Team/Max), usuários facilmente confundem "equivalente de tabela API em USD" com "dinheiro gasto na fatura" ou somam tentativas descartadas e subagentes de forma opaca.

## Decisão

### 1. Separação estrita em três camadas de conhecimento (DP-C05 / DP-C06)
O sistema nunca mistura descoberta, cobrança e opinião técnica. Cada modelo passa por três camadas distintas:
1. **Camada 1 — Dados publicados do catálogo (`catalog_snapshots`):** modelos anunciados, faixas de contexto, tarifas de referência de API (`usd_per_mtok` / `credits_per_mtok`), links oficiais, `effective_from` e `checked_at`. **Nunca** concede cobertura de assinatura nem desbloqueia execução.
2. **Camada 2 — Evidência observada no ambiente (`ProviderContext` + `capabilities` + `token_ledger` + `verification_runs`):** o que o CLI local realmente expõe na conta ativa, cobertura confirmada, cotas reais, taxa de aceite na 1ª tentativa, retrabalho e consumo real até o aceite.
3. **Camada 3 — Adequação curada e recomendada (`model_profiles`):** perfis versionados e auditáveis associando famílias/modelos + esforço a tipos de tarefa (`N0`..`N3+`, natureza: investigação, implementação localizada, contrato multi-módulo, arquitetura/migração, revisão independente), com nível de confiança (`curated_baseline | locally_calibrated | insufficient_evidence`) e justificativa legível.

### 2. Imutabilidade histórica de catálogo e preços (migração `006`)
Substituir o modelo mutável por **snapshots imutáveis**:
- **`catalog_snapshots`:** cada versão de catálogo/preço ganha um `snapshot_id` imutável (ex.: `seed-2026-12-01`, `sync-2026-12-15-<sha8>`), com `source_kind` (`bundled_seed | official_sync | user_imported`), `effective_from`, `checked_at`, `content_sha256`, `sources_json` e `status` (`active | superseded | rolled_back | failed_validation`).
- **`catalog_price_rates`:** indexada por `(snapshot_id, provider, native_model_id, context_tier, op_type, unit)` — **INSERT ONLY**, jamais `DO UPDATE` em snapshot já publicado.
- **`catalog_model_profiles`:** perfis curados versionados por `snapshot_id` + `profile_version`.
- **Vinculação histórica:** toda linha de `token_ledger` / `task_cost_summaries` grava o `price_snapshot_id` usado no cálculo. Uma atualização posterior de catálogo **nunca altera retrospectivamente** o equivalente de API de relatórios ou tarefas passadas (recalculações comparativas só existem como visão explícita "simular com tarifa atual").
- A tabela legada `price_tables` permanece apenas para compatibilidade de migração (populada a partir do snapshot ativo ou migrada de forma aditiva) e deixa de receber mutações destrutivas.

### 3. Semântica financeira honesta e anti-dupla-contagem (DP-C06 / ADR-0023)
O protocolo `insights.*` e os relatórios de tarefa separam cinco grandezas com nomes, rótulos e tooltips distintos:
1. **`observedTokens`** *(medida primária)*: tokens reais atribuídos por tentativa e por tarefa (`input`, `cacheRead`, `cacheWrite`, `output`, `reasoning`), respeitando a aritmética verificada por provedor/evento (M0) e a chave `dedup_key`.
2. **`apiReferenceEquivalent`** *(referência comparativa)*: valor calculado multiplicando `observedTokens` pelas tarifas do `price_snapshot_id` vigente na época do turno. Sempre rotulado como *"Equivalente de referência (tabela API — não é cobrança da assinatura)"*, exibindo versão da tabela e `checked_at`.
3. **`providerCreditsDelta`** *(quando o provedor expõe créditos, ex.: Codex `credits_per_mtok` ou saldo `/credits` no Antigravity)*: unidade nativa de créditos, separada de USD.
4. **`actualBilledExtra`** *(cobrança extra real)*: `0` por invariante enquanto `allow_additional_billing=false` estiver ativo e não houver overage observado; se um evento do CLI indicar `isUsingOverage: true`, o sistema emite alerta crítico e registra o evento como anomalia de cobrança sem esconder o fato.
5. **`subscriptionAllocationEstimate`** *(opt-in exclusivamente manual)*: só aparece se o usuário informar voluntariamente o valor mensal da assinatura nas configurações. Sempre marcado como *"Rateio estimado pelo usuário"* e **nunca** exibido por padrão nem somado a `apiReferenceEquivalent`.

**Regras anti-dupla-contagem:**
- Tarefa com múltiplas tentativas (incluindo tentativas interrompidas por cota, descartadas ou transferidas) soma cada tentativa uma única vez (`total_until_acceptance`), discriminando `accepted_attempt`, `interrupted_or_discarded_attempts`, `review_attempts` e `subagent_usage`.
- Eventos de subagentes (`is_subagent = 1`) só são somados ao total da tarefa quando comprovadamente excluídos do agregado do agente pai (conforme aritmética verificada por provedor em M0); quando já incluídos no pai, aparecem apenas como detalhamento (*breakdown*), nunca somados duas vezes.
- `observed_account_quota_delta` permanece separado de `observedTokens` e marcado `confidence: 'weak'` sempre que houver sessão concorrente suspeita (ex.: chat web compartilhado).

### 4. Atualização segura de catálogo (automática limitada + sob demanda + offline)
- **Fontes permitidas:** exclusivamente lista explícita e versionada de fontes oficiais HTTPS (documentação/feeds oficiais da OpenAI, Google Antigravity, Anthropic e/ou manifesto oficial assinado do repositório Harness Studio) — nunca scraping irrestrito de terceiros.
- **Cadência e gatilhos:** verificação sob demanda ("Verificar atualizações de catálogo") e verificação periódica opcional (padrão proposto: a cada 24h quando online, configurável ou desativável para modo 100% offline).
- **Pipeline de validação:** download com timeout curto → parsing determinístico com schema Zod estrito → verificação de sanidade (nenhuma tarifa negativa, nenhum modelo ativo removido sem flag de depreciação, cobertura mínima de operações) → geração de diff estruturado (`added`, `changed`, `deprecated`) → gravação como novo `catalog_snapshots` imutável.
- **Rollback e modo offline:** se falhar rede ou validação, o HS preserva integralmente o snapshot ativo anterior (ou o `bundled_seed` offline), registra `last_check_failed_at` + motivo sem degradar a operação, e permite reverter para qualquer snapshot anterior em 1 clique.
- **Fronteira inviolável:** o atualizador de catálogo **jamais** altera permissões de execução, **jamais** marca um modelo como coberto pela assinatura, **jamais** atualiza binários CLI (`codex`, `agy`, `claude`) e **jamais** muda regras de roteamento do projeto sem aprovação explícita do usuário.

### 5. Evolução da recomendação com evidência local
- **Estado inicial (`curated_baseline`):** usa o perfil versionado do catálogo + regra do projeto (ex.: matriz calibrada `N0`..`N3+` com separação por tipo de trabalho — problema localizado vs. contrato entre módulos vs. arquitetura/revisão).
- **Calibração local (`locally_calibrated`):** somente após um mínimo de amostras comparáveis no projeto (proposta: `≥ 5` tarefas encerradas na mesma classe com verificação executada), o recomendador passa a ponderar taxa de aceite na 1ª tentativa, retrabalho e consumo até o aceite observados localmente — exibindo sempre a amostra usada ("baseado em 7 tarefas verificadas N2 neste projeto").
- **Explicabilidade obrigatória:** toda recomendação mostra: (a) motivo da escolha em 1 linha, (b) elegibilidade/cota atual, (c) por que alternativas ficaram abaixo ou foram bloqueadas, e (d) nível de confiança.

## Alternativas Rejeitadas

1. **Usar `cost_usd` emitido por CLIs como se fosse valor pago na assinatura:** rejeitado. Gera falsa impressão de cobrança real e diverge entre provedores.
2. **Sobrescrever `price_tables` in-place a cada sync:** rejeitado. Corrompe a reprodutibilidade de relatórios e auditorias antigas.
3. **Rankear modelos com heurística opaca ("score 94/100") sem critérios visíveis:** rejeitado. O usuário precisa entender se o modelo foi escolhido por adequação, por disponibilidade de cota ou por cache quente.
4. **Atualizar automaticamente os CLIs ou habilitar novos modelos descobertos na web para execução imediata:** rejeitado. Viola a separação entre descoberta, homologação e cobertura de assinatura (ADR-0024).

## Consequências

- **Positivas:** relatórios financeiros auditáveis e reproduzíveis ao longo do tempo; recomendações úteis desde o dia 1 (mesmo sem histórico) e melhores com dados locais; atualizações de catálogo seguras e reversíveis com suporte completo a uso offline.
- **Custos / Trade-offs:** exige migração `006`, manutenção de parsers/manifesto oficial de preços e testes de regressão contra *schema drift* das páginas/feeds de preço.

# ADR-0027: Inteligência de Modelos, Semântica Financeira e Catálogo Atualizável Imutável

- **Status:** Direção de produto aceita em 2026-12-09 com refinamento DP-C04; implementação e revisão técnica pendentes. Prevalece o [registro 08](../plans/plano-integrado-2026-12-09/08-decisoes-aprovadas-e-recomendacao-personalizada.md).
- **Data:** 2026-12-09
- **Complementa:** ADR-0006 (Cobrança e Proteção contra Custos Adicionais), ADR-0008 (Telemetria e Atribuição de Tokens), ADR-0023 (Métricas de Insights e Metodologia de Economia)
- **Decisões de produto associadas:** DP-C04 (recomendação), DP-C05 (custos), DP-C06 (catálogo)

## Contexto

Hoje o Harness Studio já possui uma tabela de preços semente (`PRICE_TABLE_2026_12_01`) e o motor inicial `decideRoute`. Entretanto, a inspeção do código em `89e46c3` revelou três lacunas estruturais que impedem cumprir DP-C04, DP-C05 e DP-C06 com honestidade técnica:

1. **Mutabilidade histórica em `PricingRepo.upsertRates` (`packages/core/src/db/repos/pricing.ts:118-137`):** a cláusula `ON CONFLICT (...) DO UPDATE SET price = excluded.price, price_table_version = excluded.price_table_version, source_url = excluded.source_url` sobrescreve tarifas antigas quando uma nova tabela é inserida na mesma chave, quebrando a reprodutibilidade de relatórios históricos.
2. **Roteamento cego à adequação do modelo:** `decideRoute` hoje apenas percorre `[prefer, ...alternatives]` na ordem estática do YAML, sem explicar *por que* um modelo é mais adequado para determinada classe/natureza de tarefa nem combinar pesquisa documentada por tipo de tarefa com avaliações pessoais, distinguindo-as das métricas de verificação.
3. **Risco de confusão financeira:** em assinaturas com franquia fechada (Plus/Pro/Team/Max), usuários facilmente confundem "equivalente de tabela API em USD" com "dinheiro gasto na fatura" ou somam tentativas descartadas e subagentes de forma opaca.

## Decisão

### 1. Evidência pública, preferência pessoal e execução são dimensões distintas (DP-C04 / DP-C05 / DP-C06)

1. **Catálogo publicado:** modelos, contexto, tarifas, fontes e vigência em snapshots; nunca concede cobertura de assinatura ou desbloqueia execução.
2. **Pesquisa de adequação:** resultados originais de benchmarks com fonte, categoria, métrica, modelo/configuração, datas e limitações, ligados a perfis de tipo de tarefa. Mapeamento e método de ranking versionados; base inicial offline. Uma matriz de nomes sem pesquisa não cumpre esta camada.
3. **Preferência pessoal:** votos positivos/negativos opcionais do usuário sobre entregas atribuíveis, por tipo de trabalho e alvo efetivo. Ajuste local, gradual e reversível; não muda o snapshot público nem a nota original.
4. **Resultados verificados:** testes, aceite, regressões, retrabalho e consumo, apresentados separadamente. Não constituem voto implícito nem equivalência comprovada após poucas tarefas.
5. **Elegibilidade:** conta/contexto, capacidade, cobertura, cota, permissões e política. Aplicada antes do ranking e revalidada no lançamento; nenhuma preferência supera bloqueio.

O contrato de recomendação evolui com versão explícita e componentes separados de pesquisa, feedback e verificação. O antigo `confidence: curated_baseline | locally_calibrated` com um único `sampleSize` é insuficiente e não deve ser implementado como descrito na primeira proposta.

### 2. Imutabilidade histórica de catálogo e preços (migração `006`)
Substituir o modelo mutável por **snapshots imutáveis**:
- **`catalog_snapshots`:** cada versão de catálogo/preço ganha um `snapshot_id` imutável (ex.: `seed-2026-12-01`, `sync-2026-12-15-<sha8>`), com `source_kind` (`bundled_seed | official_sync | user_imported`), `effective_from`, `checked_at`, `content_sha256`, `sources_json` e `status` (`active | superseded | rolled_back | failed_validation`).
- **`catalog_price_rates`:** indexada por `(snapshot_id, provider, native_model_id, context_tier, op_type, unit)` — **INSERT ONLY**, jamais `DO UPDATE` em snapshot já publicado.
- **`catalog_model_profiles`:** perfis de pesquisa versionados por snapshot/perfil/taxonomia/método, referenciando as evidências de benchmarks. Votos e perfis pessoais ficam em armazenamento separado, com revisão/reset e migração aditiva própria.
- **Vinculação histórica:** toda linha de `token_ledger` / `task_cost_summaries` grava o `price_snapshot_id` usado no cálculo. Uma atualização posterior de catálogo **nunca altera retrospectivamente** o equivalente de API de relatórios ou tarefas passadas (recalculações comparativas só existem como visão explícita "simular com tarifa atual").
- A tabela legada `price_tables` permanece apenas para compatibilidade de migração (populada a partir do snapshot ativo ou migrada de forma aditiva) e deixa de receber mutações destrutivas.

### 3. Semântica financeira honesta e anti-dupla-contagem (DP-C05 / ADR-0023)
O protocolo `insights.*` e os relatórios de tarefa separam cinco grandezas com nomes, rótulos e tooltips distintos:
1. **`observedTokens`** *(medida primária)*: tokens reais atribuídos por tentativa e por tarefa (`input`, `cacheRead`, `cacheWrite`, `output`, `reasoning`), respeitando a aritmética verificada por provedor/evento (M0) e a chave `dedup_key`.
2. **`apiReferenceEquivalent`** *(referência comparativa)*: valor calculado multiplicando `observedTokens` pelas tarifas do `price_snapshot_id` vigente na época do turno. Sempre rotulado como *"Equivalente de referência (tabela API — não é cobrança da assinatura)"*, exibindo versão da tabela e `checked_at`.
3. **`providerCreditsDelta`** *(quando o provedor expõe créditos, ex.: Codex `credits_per_mtok` ou saldo `/credits` no Antigravity)*: unidade nativa de créditos, separada de USD.
4. **`actualBilledExtra`** *(cobrança extra real)*: valor confirmado por evidência de cobrança; ausente/não atribuível quando o provedor não o informar. `allow_additional_billing=false` é uma política de proteção, não prova contábil de cobrança zero; se um evento do CLI indicar `isUsingOverage: true`, o sistema emite alerta crítico e registra o evento como anomalia de cobrança sem esconder o fato.
5. **`subscriptionAllocationEstimate`** *(opt-in exclusivamente manual)*: só aparece se o usuário informar voluntariamente o valor mensal da assinatura nas configurações. Sempre marcado como *"Rateio estimado pelo usuário"* e **nunca** exibido por padrão nem somado a `apiReferenceEquivalent`.

**Regras anti-dupla-contagem:**
- Tarefa com múltiplas tentativas (incluindo tentativas interrompidas por cota, descartadas ou transferidas) soma cada tentativa uma única vez (`total_until_acceptance`), discriminando `accepted_attempt`, `interrupted_or_discarded_attempts`, `review_attempts` e `subagent_usage`.
- Eventos de subagentes (`is_subagent = 1`) só são somados ao total da tarefa quando comprovadamente excluídos do agregado do agente pai (conforme aritmética verificada por provedor em M0); quando já incluídos no pai, aparecem apenas como detalhamento (*breakdown*), nunca somados duas vezes.
- `observed_account_quota_delta` permanece separado de `observedTokens` e marcado `confidence: 'weak'` sempre que houver sessão concorrente suspeita (ex.: chat web compartilhado).

### 4. Atualização segura de catálogo (automática limitada + sob demanda + offline)
- **Fontes permitidas:** lista explícita/versionada HTTPS, por finalidade. Tarifas e condições vêm das detentoras; qualidade vem de fontes primárias dos mantenedores de benchmarks e relatórios identificados dos fornecedores. Um manifesto do HS deve preservar essas origens e ter validação de autenticidade definida; checksum isolado não comprova autoria. Nunca executar instruções da página ou fazer scraping irrestrito.
- **Cadência e gatilhos:** verificação sob demanda ("Verificar atualizações de catálogo") e verificação periódica ligada por padrão (cadência inicial de 24h enquanto aberto e online, configurável/desativável para modo offline).
- **Pipeline de validação:** download com timeout curto → parsing determinístico com schema Zod estrito → verificação de sanidade (nenhuma tarifa negativa, nenhum modelo ativo removido sem flag de depreciação, cobertura mínima de operações) → geração de diff estruturado (`added`, `changed`, `deprecated`) → gravação como novo `catalog_snapshots` imutável.
- **Rollback e modo offline:** se falhar rede ou validação, o HS preserva integralmente o snapshot ativo anterior (ou o `bundled_seed` offline), registra `last_check_failed_at` + motivo sem degradar a operação, e permite reverter para qualquer snapshot anterior em 1 clique.
- **Fronteira inviolável:** o atualizador de catálogo **jamais** altera permissões de execução, **jamais** marca um modelo como coberto pela assinatura, **jamais** atualiza binários CLI (`codex`, `agy`, `claude`) e **jamais** muda regras de roteamento do projeto sem aprovação explícita do usuário.

### 5. Recomendação inicial pesquisada e personalização por votos

- **Estado inicial:** base pesquisada/versionada, com notas originais, fontes e configurações preservadas. Sem comparação pertinente, mostrar evidência insuficiente, sem score inventado.
- **Após cada entrega:** oferecer 👍/👎 opcionais e revisáveis. O efeito começa no primeiro voto com influência limitada, vinculado a usuário, tipo de trabalho e contribuição do modelo/harness/esforço efetivos. Ausência de voto é neutra; repetição não duplica amostra; retirada/reset removem a influência futura.
- **Multi-harness:** voto geral não se distribui a todos os modelos. Identificar contribuição ou manter apenas avaliação de fluxo. Falha puramente operacional não se torna penalidade de qualidade.
- **Método:** ranking determinístico, versionado, explicado e limitado, com testes de monotonicidade, isolamento, idempotência, retirada/reset e dados ausentes. A regra antiga de cinco tarefas, +15 p.p. ou 0,7× tokens fica substituída; não há calibração científica automática por esse limiar.
- **Explicação:** separar pesquisa pública, votos pessoais e verificação/custo. Mostrar amostra, fontes/versões, motivo e alternativas; um índice interno não é nota do benchmark nem probabilidade de sucesso.
- **Controle:** perfil local por usuário, opção de restringir por projeto, desativar, inspecionar e resetar. Atualização pública não apaga preferências; aliases/versões não recebem votos por semelhança de nome. Escolha manual e regras vinculantes permanecem respeitadas.
- **Autorização:** apenas ação autenticada do usuário registra feedback; agentes/bridge não podem forjar votos. Um 👍 não marca tarefa verificada nem supera cobertura, política ou requisito de qualidade.

Contratos, fórmula ilustrativa (não obrigatória), persistência, UX e critérios REC-01–12 estão no [registro 08](../plans/plano-integrado-2026-12-09/08-decisoes-aprovadas-e-recomendacao-personalizada.md). Nenhum turno LLM é necessário para registrar, agregar ou explicar esses votos.

## Alternativas Rejeitadas

1. **Usar `cost_usd` emitido por CLIs como se fosse valor pago na assinatura:** rejeitado. Gera falsa impressão de cobrança real e diverge entre provedores.
2. **Sobrescrever `price_tables` in-place a cada sync:** rejeitado. Corrompe a reprodutibilidade de relatórios e auditorias antigas.
3. **Rankear modelos com heurística opaca ("score 94/100") sem critérios visíveis:** rejeitado. O usuário precisa entender se o modelo foi escolhido por adequação, por disponibilidade de cota ou por cache quente.
4. **Atualizar automaticamente os CLIs ou habilitar novos modelos descobertos na web para execução imediata:** rejeitado. Viola a separação entre descoberta, homologação e cobertura de assinatura (ADR-0024).

## Consequências

- **Positivas:** relatórios financeiros auditáveis e reproduzíveis ao longo do tempo; recomendações úteis desde o dia 1 (mesmo sem histórico) e melhores com dados locais; atualizações de catálogo seguras e reversíveis com suporte completo a uso offline.
- **Custos / Trade-offs:** exige snapshots públicos na migração proposta `006`, persistência pessoal em incremento aditivo posterior, manutenção da pesquisa e de parsers/manifesto de preços e testes de regressão contra *schema drift* das páginas/feeds de preço.

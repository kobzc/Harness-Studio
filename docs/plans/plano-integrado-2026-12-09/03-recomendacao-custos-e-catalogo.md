# 03 — Recomendação de Modelos, Semântica Financeira e Atualização de Catálogo

- **Escopo:** Entregável #9 do planejamento integrado (`DP-C04`, `DP-C05`, `DP-C06`).
- **ADR vinculada:** [ADR-0027](../../adr/0027-inteligencia-de-modelos-custos-e-catalogo-atualizavel.md).

---

## 1. Separação Conceitual: Descoberta × Observação × Homologação × Elegibilidade × Adequação × Recomendação

Para impedir que catálogo web, preferência subjetiva ou cota desatualizada causem cobrança surpresa ou escolhas enganosas, o `harness-core` avalia cada candidato em seis estágios distintos:

| Estágio | Fonte de Verdade | Pergunta que Responde | Pode Desbloquear Execução? |
|---|---|---|---|
| **1. Descoberta (Catálogo)** | `catalog_snapshots` + `model/list` / `agy models` | "Este modelo existe e quais são suas tarifas/faixas publicadas?" | **Não** |
| **2. Observação Local** | `ProviderContext` + `quota_snapshots` + `token_ledger` | "Qual conta/plano está ativo, qual cota real restou e como este modelo se saiu aqui?" | **Não isoladamente** |
| **3. Homologação** | `capabilities` (M0 / probe da versão do CLI) | "O Harness Studio provou que esta versão do CLI respeita read-only/cancel/uso?" | Pré-requisito técnico |
| **4. Elegibilidade** | `authorizeReadOnlyTarget` / guard de escrita + `allowedProviders` + `allow_additional_billing=false` + cotas acima do piso | "Este destino **pode** executar esta tarefa agora com segurança e dentro da assinatura?" | **Sim (único portão)** |
| **5. Adequação** | Pesquisa/benchmarks versionados + ajuste pessoal por avaliações, com resultados verificados separados | "Quão bem este modelo/esforço combina com a classe e natureza do trabalho?" | Ordena apenas **elegíveis** |
| **6. Recomendação Final** | `decideRoute` (elegibilidade + requisitos/política vinculantes → adequação pesquisada + preferência pessoal → desempate #5 Warm Chat) | "Qual candidato sugerir ao usuário — e por que?" | Apresenta prévia explicável |

---

## 2. Recomendação pesquisada e personalização por tipo de tarefa (`DP-C04`)

**Decisão vigente do PO:** base inicial por pesquisas/benchmarks; depois, ajuste gradual por avaliações positivas/negativas do usuário. O [registro 08](08-decisoes-aprovadas-e-recomendacao-personalizada.md) detalha contratos, algoritmo ilustrativo, UX e aceite. Esta seção substitui a matriz nominal sem fontes e a regra anterior de cinco tarefas.

### 2.1 Seed pesquisado, com procedência

Entregar seed utilizável offline que associe evidências públicas a tipos de trabalho, diferenciando-os de classe de risco e papel do agente. Preservar fonte primária, benchmark/versão, categoria, nota/métrica/unidade/direção, modelo/versão, esforço/configuração quando publicados, data, amostra/incerteza e limitações. Versionar o mapeamento para o HS e qualquer normalização usada no ranking.

A matriz nominal da primeira proposta não vinha acompanhada de notas ou fontes e não deve ser usada como classificação comprovada. Não há neste documento notas atuais de Luna/Terra/Sol/Hydrogen/Neon/Opus ou outros modelos; a tarefa C1a deve pesquisar a base e validar seu alcance. Um nome ou esforço alto não comprova adequação.

Usar benchmarks pertinentes: por exemplo, resolução de issues, tarefas de terminal ou categorias de raciocínio, respeitando configuração/versão. [SWE-bench](https://www.swebench.com/), [Terminal-Bench](https://www.tbench.ai/) e [LiveBench](https://livebench.github.io/) são fontes primárias metodológicas a avaliar, não resultados intercambiáveis. Ausência de evidência fica explícita; não inventar zero nem comparar todos numa escala comum sem método.

Separar identidade do modelo e configuração avaliada da integração observada no HS. N0 determinístico continua sendo script/consulta sem LLM. Cobertura e janelas/pools continuam observados por conta, sem fixar a assinatura pessoal do PO.

### 2.2 Feedback pessoal e limites

Depois de uma entrega, oferecer 👍/👎 opcionais, editáveis e removíveis. Uma avaliação atribuível afeta aquele usuário, tipo de trabalho e alvo efetivo (modelo, versão, esforço, harness e papel). Ausência de avaliação é neutra. O ajuste é gradual desde o primeiro voto e limitado para amostras pequenas; sua influência e contagens ficam visíveis.

Requisições repetidas e várias tentativas da mesma tarefa/contribuição não multiplicam votos. Avaliação geral de fluxo multi-harness não se atribui a todos os agentes; exigir contribuição identificada. Falhas de cota/login/conexão e métricas verificadas permanecem separadas de satisfação com o modelo.

O perfil é local por usuário, com opção de escopo por projeto, desativação e reset. Atualizar catálogo preserva votos; modelos novos/aliases não herdam avaliações indiscriminadamente. Retirada/reset invalidam agregados e caches, inclusive sob replay/concorrência.

**Substituído:** `sampleSize >= 5`, promoção por `+15 p.p.` de aceite ou `0,7×` tokens. Menor consumo e testes aprovados não produzem voto automático nem comprovam equivalência de qualidade. O método de ranking deve provar monotonicidade, influência limitada, isolamento, idempotência e reversibilidade; não divulgar o índice interno como nota publicada ou probabilidade de sucesso.

A recomendação respeita primeiro elegibilidade, requisitos críticos e política vinculante. Feedback não habilita cobrança, aprova testes falhos ou muda a execução em andamento. Regras fixadas e escolha manual permanecem explícitas. Um destino sem pesquisa pode ser manualmente selecionável quando elegível, sem receber uma falsa recomendação de benchmark.

### 2.3 Explicação e interface

As frases abaixo são exemplos de apresentação, sem dados reais nem preferência nominal de modelos:

- **“Baseada em pesquisas”**: tipo de trabalho, benchmark pertinente, data/configuração, limitações, alvo elegível e razão da escolha. Abrir detalhes para a nota original e a fonte.
- **“Personalizada para você”**: informar quais votos positivos/negativos do mesmo tipo de tarefa ajustaram a sugestão, mantendo a evidência pública em coluna própria.
- **“Evidência insuficiente”**: indicar lacuna de pesquisa ou correspondência com a integração; mostrar preferência pessoal disponível separadamente, sem inventar baseline.
- **Continuidade/Warm Chat**: explicar desempate apenas quando elegibilidade e adequação permitirem, com indicador de cache observado/estimado e sua idade. Não inferir cache garantido de uma sessão retomável.
- **Revisão independente**: respeitar isolamento do autor conforme a política; preferência pessoal e cache não removem esse requisito.

Routing Studio detalhado separa pesquisa, feedback, verificação/eficiência, custo e elegibilidade. O Zero-Cota usa os registros para explicar a recomendação localmente. Todos os fluxos têm pt-BR/en/es, teclado e rótulos acessíveis.

---

## 3. Semântica Financeira Honesta e Anti-Dupla-Contagem (`DP-C05`)

### 3.1 As Cinco Grandezas Separadas (Protocolo e UI)

| Grandeza | Unidade | Obrigatoriedade | Rótulo Obrigatório na UI (pt-BR) | O que NUNCA Pode Fazer |
|---|---|---|---|---|
| **1. Tokens observados** | tokens (`in`, `cacheRead`, `cacheWrite`, `out`, `reasoning`) | Primária | `Tokens atribuídos` | Somar eventos acumulados (ex.: `result.usage` do Antigravity) como se fossem deltas |
| **2. Equivalente de referência API** | USD (com `priceSnapshotId` + `checkedAt`) | Secundária comparativa | `Equivalente de referência (tabela API · não é cobrança da assinatura)` | Ser chamado de "gasto real" ou "valor pago"; mudar retroativamente quando o catálogo atualiza |
| **3. Créditos do provedor** | créditos nativos | Quando exposto pelo CLI | `Créditos observados` | Ser convertido arbitrariamente para USD sem taxa oficial publicada |
| **4. Cobrança extra real** | Moeda da fonte | Apenas com evidência de débito/fatura e atribuição | `Cobrança extra observada` ou `Não informado/não atribuível` | Deduzir cobrança zero só de `allow_additional_billing=false`; esconder evento de overage |
| **5. Rateio da assinatura** | USD/mês ÷ uso | **Opt-in estritamente manual** | `Rateio estimado pelo usuário (opcional)` | Aparecer ligado por padrão ou somar com `Equivalente API` |

### 3.2 Regras Anti-Dupla-Contagem em Tarefas Multi-Tentativa / Multi-Harness
1. **Deduplicação por turno (`dedup_key`):** cada turno contabiliza exatamente um registro por `(run_id, turn_id, native_model_id, is_subagent)` usando a aritmética homologada em M0:
   - Codex: `delta(t) = lastEventOfTurn(t).total - lastEventOfTurn(t-1).total`; `input` exclui `cachedInputTokens`.
   - Antigravity headless: `delta(t) = result[t].usage - result[t-1].usage` (nunca somar `step_update` com `result`); `input_tokens` exclui `cache_read_tokens`.
   - Antigravity ACP: `promptResult.usage` por turno.
   - Claude: `result.usage` (ou `model_usage_since_last_result` por modelo no turno); **nunca** somar `result.modelUsage` (que é acumulado na sessão).
2. **Múltiplas tentativas e transferências:** uma tarefa iniciada no Antigravity (`att_1`, pausada por cota), transferida para Codex (`att_2`, descartada) e concluída no Claude (`att_3`, aceita) exibe:
   - `Total até o aceite` = `att_1 + att_2 + att_3` (cada tentativa somada uma única vez, com breakdown por provedor e modelo);
   - `Tentativa aceita` (`att_3`) separada de `Tentativas interrompidas/descartadas` (`att_1 + att_2`);
   - `Revisão independente` (`purpose = 'review'`) listada em linha própria e no consolidado da tarefa.
3. **Subagentes:** quando um harness já inclui o consumo de subagentes no agregado do turno pai, os registros `is_subagent = 1` entram apenas como *detalhamento interno* (`includesSubagents: true`), jamais somados novamente ao total da tarefa.
4. **Cálculo de preço imutável por faixa de contexto:** cada turno seleciona a faixa (`le_100k`/`gt_100k` no Haiku 5.5; `le_272k`/`gt_272k` no Codex; `all` nos demais) **do `price_snapshot_id` vinculado à tentativa (`task_attempts.price_snapshot_id`)**. Se um modelo não possuir tarifa no snapshot vigente, `apiReferenceEquivalent.usd` retorna `null` (`unavailable: 'price_rate_missing'`), nunca `0`.

---

## 4. Arquitetura do Atualizador Seguro de Catálogo (`DP-C06`)

### 4.1 Fontes primárias e manifesto versionado

Definir allowlist HTTPS versionada por finalidade: documentação das detentoras para tarifas/condições; mantenedores de benchmarks e relatórios primários identificados para resultados de qualidade. Evidência de pesquisa não concede cobertura de assinatura. Validar URLs, redirecionamentos e limites do conteúdo; não executar instruções recebidas.

Um manifesto distribuído pelo HS pode reunir dados previamente pesquisados, desde que preserve URLs, datas, versões/configurações e o método de mapeamento. Definir autenticação de origem e integridade na implementação; um checksum solto não autentica o editor. Não declarar um feed/serviço já existente nem prometer que HTML arbitrário nunca mudará. Falha de parsing conserva o último snapshot válido.

A allowlist e o seed serão pesquisados no incremento C1a/D1; links antigos no código não são automaticamente fontes verificadas para a atualização. O catálogo de preços e a pesquisa de desempenho podem compartilhar snapshots de distribuição, mas conservam semânticas, versões e proveniência distintas.

### 4.2 Pipeline de Atualização, Validação e Rollback
1. **Gatilhos:**
   - **Manual sob demanda:** botão *"Verificar catálogo agora"* em Configurações / Insights (`catalog.sync.check`).
   - **Periódico ligado por padrão:** cadência inicial **a cada 24 horas** enquanto o app está aberto e online (`settings.catalog_auto_check_hours = 24`, podendo ser definido como `0` para modo estritamente offline).
2. **Validação estrita (fail-closed):**
   - Timeout de rede ≤ 10 s; tamanho máximo de payload ≤ 1 MB; HTTPS obrigatório.
   - Validação Zod completa do manifesto (`effective_from`, `sources`, `rates`, `model_profiles`, `content_sha256`).
   - Regras de sanidade: nenhum preço `< 0`, nenhum modelo oficial ativo removido sem registro explícito `deprecated_at`, todas as operações obrigatórias presentes (`input`, `output`, `cache_read` quando aplicável), verificação de assinatura/hash íntegro.
3. **Gravação imutável + Diff auditável:**
   - Se o `content_sha256` for igual ao snapshot ativo: apenas atualiza `catalog_sync_runs(status='no_change')` e `last_checked_at` — não cria duplicata.
   - Se houver mudança válida: calcula `diff_summary_json` (`modelsAdded`, `modelsDeprecated`, `ratesChanged`, `profilesChanged`), insere o novo `catalog_snapshots` + `catalog_price_rates` + `catalog_model_profiles` em transação SQLite, marca o anterior como `superseded` e ativa o novo.
4. **Modo offline e Rollback:**
   - Sem internet ou com erro de validação: mantém o snapshot ativo (ou o `bundled_seed` empacotado no instalador), registra `catalog_sync_runs(status='failed_network' | 'failed_validation')` e exibe o aviso discreto com data da última checagem bem-sucedida (`checked_at`) sem travar nenhuma função do app.
   - `catalog.snapshot.rollback(snapshotId)` reativa qualquer snapshot histórico em transação sem apagar os demais.

### 4.3 Limites Invioláveis da Automação de Catálogo
| Ação | Permitido pelo Atualizador? | Motivo |
|---|---|---|
| Atualizar tabela de referência de preços em novo snapshot imutável | **Sim** | Preserva histórico anterior e mantém referência atualizada |
| Atualizar base pública pesquisada de adequação | **Sim** (fontes verificadas, diff e rollback) | Preserva votos pessoais e motivos históricos; não promove modelos sem pesquisa pertinente |
| Alterar cálculos de relatórios/tarefas já encerradas | **Não** | Relatórios permanecem ancorados ao `price_snapshot_id` original |
| Liberar execução ou declarar cobertura de assinatura para modelo novo | **Não** | Exclusivo de `ProviderContext` + `capabilities` (ADR-0024) |
| Alterar `.harness-studio/routing.yaml` do projeto sem aprovação | **Não** | Política do projeto pertence ao usuário |
| Baixar ou atualizar `codex`, `agy` ou `claude` | **Não** | CLIs são gerenciados pelo usuário fora do atualizador |

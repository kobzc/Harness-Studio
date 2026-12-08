# ADR-0023 — Métricas de Insights e metodologia de economia

- **Status:** Aprovada pelo PO (diretrizes) · Proposta (técnica)
- **Data:** 2026-12-07

## Contexto

O dashboard Insights (aprovado no protótipo) mostra cota, gasto, economia por roteamento, scripts, Zero-Cota e cache. O protótipo usa dados simulados. O PO decidiu:

- não mostrar dado simulado em produção;
- manter o "custo equivalente de API" como estimativa comparativa;
- documentar a metodologia de economia;
- diferenciar economia estimada de economia demonstrada, sem dupla contagem.

## Decisão

1. **Estados de cada métrica:** `available` (com fonte e hora), `insufficient` (há fonte, mas a amostra é pequena; mostra o mínimo necessário) e `unavailable` (sem fonte nesta fase, com o motivo e a fase prevista). Não existe um quarto estado com número inventado.
2. **Custo equivalente de API** = tokens por tipo (entrada sem cache, cache lido, cache escrito, saída) × tabela de preços versionada `pricing.yaml` (data e fonte de cada preço). O rótulo é sempre "estimativa comparativa, não é cobrança". O guard `allow_additional_billing=false` continua igual.
3. **Economia, atribuída a uma única origem** (sem dupla contagem), na ordem:
   1. **Script N0** (tarefa resolvida sem LLM): custo evitado = mediana do custo equivalente de tarefas da mesma classe executadas por LLM nos últimos 30 dias.
   2. **Zero-Cota**: resposta da Camada 0 = custo médio de uma pergunta equivalente no modelo preferido do projeto.
   3. **Roteamento**: custo no modelo preferido (baseline manual) − custo no modelo escolhido pela política, por turno, com os tokens reais do turno.
   4. **Cache**: tokens lidos do cache × (preço de entrada − preço de cache lido).

   Um token que já contou numa origem não conta nas seguintes.
4. **Estimada × demonstrada:** toda economia é "estimada" por padrão. Ela só vira "demonstrada" quando um experimento pareado da mesma classe (≥ 10 pares, mediana e IC 95% por bootstrap, `experiments/` com semente) mostra a diferença com o intervalo inteiro acima de zero. O cartão mostra o selo e o tamanho da amostra.
5. **Contexto:** janela de contexto vem de `capabilities` por modelo e, quando houver, da telemetria real da sessão (ADR-0008). Não há limite fixo por harness. Sem janela conhecida, o anel diz "janela desconhecida".
6. **Limiares iniciais:** contexto 60/80/90%, cota 40/20% de disponibilidade. Os valores ficam num módulo único compartilhado entre UI e core.
7. **Cores:** a identidade dos harnesses não muda. Nos gráficos, a série do Claude usa a cor misturada com a superfície (≈ 66%) para o rosa não dominar as barras empilhadas.
8. **Contratos (Fase R, só leitura, locais):** `insights.summary`, `insights.spendByDay`, `insights.lastTask`, `insights.routingComparison`, `insights.cache`, `insights.operations`, `insights.models` e `perf.snapshot`. Cada resposta traz `state` e `source` por métrica.

## Consequências

- **Positivas:** os números do dashboard são defensáveis. O usuário sabe o que é medido, estimado ou demonstrado.
- **Negativas:** na v0.1-R vários cartões aparecerão como indisponíveis (custo, roteamento, cache), porque as sessões reais chegam na v0.2.

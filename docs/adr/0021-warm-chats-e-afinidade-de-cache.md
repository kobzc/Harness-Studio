# ADR-0021 — Warm Chats e afinidade de cache (roteamento térmico)

- **Status:** Aprovada pelo PO (requisitos) · implementação em fases
- **Data:** 2026-12-07
- **Recupera:** Relatório Mestre v2 §5.2 ("Orquestrador *Cache-Aware*"), Relatório Mestre v3 §4.4 (critério 5 da ordem de decisão), Plano v2 T3.6 ("Radar de cache, afinidade e calibração"). Relaciona-se com ADR-0008 (telemetria), ADR-0018 (sessões) e ADR-0019 (ordem de decisão).

## Contexto

Os documentos de planejamento com o Antigravity previam que o Dispatcher e o Orquestrador enxergassem a **temperatura do prompt cache** das sessões das 3 assinaturas, para reaproveitar sessões quentes quando fizer sentido. A revisão v4 citava a T3.6 só de passagem, e o PO pediu que a funcionalidade não se perca.

Fatos que limitam o desenho:

- O Claude Code informa o estado do cache pelo `statusLine` em JSON. Esse dado é tratado como `provider_reported`.
- Codex e Antigravity não publicam o TTL do servidor. O que existe é `last_turn_at` mais a taxa observada de `cache_read_tokens` por turno (ADR-0008).
- Uma sessão **retomável** (existe e o harness aceita `resumeRef`) não tem necessariamente **cache disponível**.
- Uma revisão independente reaproveitada perde a independência.
- O Relatório v2 propunha "Prioridade Anti-Expiração": despachar para uma sessão `COOLING` só para renovar o relógio do cache. **Essa regra está rejeitada** (veja abaixo).

## Decisão

1. **Modelo de temperatura por sessão** (`sessions.warmth`, calculado no core e nunca no cliente):
   - `state`: `hot` | `cooling` | `cold` | `unknown`;
   - `source`: `provider_reported` | `estimated_heuristic` | `none`;
   - `ttlRemainingSec` (aproximado quando heurístico), `hitRatio`, `cacheReadTokens`, `cacheWriteTokens` e `lastActivityAt`;
   - `resumable` (booleano, com o motivo quando falso);
   - `unsuitable` (motivo, quando falso não há campo).
2. **Inadequada para reaproveitar** quando: o papel é revisão independente, o contexto está em 70% ou mais (limiar de troca, configurável no Routing Studio), o worktree ou a fase da tarefa são diferentes, ou a política proíbe. Uma sessão inadequada continua visível, com o motivo.
3. **Ordem de decisão preservada** (ADR-0019): pronto → permissão → cota e cobrança → adequação → **cache**. A afinidade de cache é **apenas desempate**. Ela fica **desligada por projeto** até um experimento pareado passar (≥ 10 pares, mediana e IC 95% por bootstrap, `experiments/`, reproduzível pela semente — aceite da T3.6).
4. **Revisão independente sempre abre sessão nova**, mesmo com cache quente.
5. **Proibido consumir cota para manter cache:** nada de keep-alive, pré-aquecimento, "ping" ou despacho feito para renovar TTL. A temperatura é só leitura. Um aviso passivo de expiração existe, desligado por padrão.
6. **Rótulos honestos:** toda estimativa aparece como "estimativa heurística" e com "≈" no TTL. Sem telemetria, a temperatura é "sem dado", nunca "fria".
7. **Superfícies:**
   - **Dispatcher (Direto):** seletor "Nova sessão (padrão) ▸ Retomar…" que lista as sessões do harness escolhido com temperatura, última atividade, tarefa, modelo, contexto e motivo de inadequação. O padrão é sempre sessão nova; retomar exige escolha explícita.
   - **Orquestrador:** o plano mostra o que o coordenador enxerga (quentes, resfriando, frias, inadequadas). A ferramenta MCP `hs_peers_status(spec_id)` devolve cota e temperatura por harness (formato do Relatório v2 §5.2, sem a regra anti-expiração).
   - **Agent Dock:** chip de temperatura no painel da sessão, com o cartão de detalhes.
   - **Atividade Sessões:** lista agrupada por temperatura.
   - **Insights:** taxa de acerto de cache, tokens lidos e escritos, despachos que retomaram sessão e economia de cache marcada como estimada ou demonstrada (ADR-0023).

## Fases

| Fase | Entrega |
|---|---|
| R | Contratos (`SessionWarmth`, `insights.cache`, campos de `usage` já existentes) e estados "indisponível nesta fase" na UI. Nenhum dado simulado no app. |
| 0.2 | Sessões reais (ADR-0018): temperatura calculada, seletor Retomar no modo Direto, chip no Dock, lista em Sessões, `hs_peers_status` somente leitura. |
| 0.3 | T3.6: calibração empírica, desempate por cache ativável por projeto após o experimento, simulador do Routing Studio com o critério 5. |

## Consequências

- **Positivas:** recupera uma economia prevista sem quebrar a governança. O usuário vê por que uma sessão é ou não reaproveitável.
- **Negativas:** heurísticas para 2 dos 3 provedores. O ganho só é afirmado depois do experimento.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Prioridade anti-expiração (despachar para renovar o TTL) | Consome cota sem pedido do usuário e inverte a ordem de decisão |
| Afinidade de cache como critério principal | Viola a ordem rígida da v3 §4.4 e a revisão independente |
| Tratar toda sessão aberta como quente | Falso: retomável ≠ cache disponível |

# Plano — Identidade de conta, assinatura observada, capacidades e cobertura

- **Status:** Proposta para o próximo ciclo (Sol). Ainda não é ADR aprovada; deve virar a ADR-0024 antes do primeiro despacho real.
- **Data:** 2026-12-08
- **Origem:** auditoria independente B-01..B-05 ([independent-audit-2026-12-08.md](../qa/independent-audit-2026-12-08.md) §5) e instrução do PO: o suporte a assinaturas varia por conta e por usuário.

## Problema

Hoje a cota, o lastValid e os atestados são chaveados por provider/bucket/janela ou provider/nome (`db/repos/quota.ts`, `db/repos/attestations.ts`). Nenhum deles registra qual conta ou workspace estava autenticado. O guard de cobrança (`billing/guard.ts`) recebe o plano informado pelo chamador, e o catálogo fixo (`billing/plans.ts`, `telemetry/quota/normalize.ts`) pode sobrepor-se ao dado observado (B-02).

Consequências:
- Trocar Team por Plus, ou trocar de conta no CLI nativo, mantém decisões da conta anterior (B-03).
- O plano escolhido no Routing Studio funciona como se fosse prova de assinatura, o que não é.
- O app tende a assumir a assinatura pessoal atual como padrão global.

## Princípios

1. **A identidade vem de interfaces nativas suportadas**, nunca da leitura de arquivos de autenticação ou segredos. Se não houver fonte, o valor é `unknown`, de forma visível.
2. **O nome comercial do plano não é autoridade.** Uma observação real (janela de cota, modelo listado) prevalece sobre a tabela estática. Uma contradição é mostrada, não apagada.
3. **A cobertura é decidida por ação e por contexto**, não pelo plano. `unknown` bloqueia uma autorização não comprovada.
4. **Trocar de conta invalida, mas não apaga.** Cota corrente, decisões e atestados do contexto anterior saem de vigor; o histórico fica.
5. **Nada exige editar código para mudar de plano.** Team → Plus, ou Pro → Max, é só uma nova observação.
6. **Modelos futuros (por exemplo, Fable)** entram por capacidade observada + cobertura verificada no contexto atual + guard + consentimento. Não são liberados pelo nome de um plano nem proibidos para sempre.

## Modelo de dados (quatro camadas separadas)

| Camada | Campos mínimos | Fonte |
|---|---|---|
| **ProviderAccountContext** (conta autenticada) | `provider`, `accountRef` opaco (hash estável do identificador nativo; nunca o e-mail em claro), `workspaceRef` opaco, `authMode` (assinatura, API key, desconhecido), `authGeneration` (incrementa a cada troca detectada), `discoveredAt`, `discoveryState` (`observed`, `unknown`, `unavailable`, `stale`) | Codex: `account/read` do app-server (tipos já gerados em `adapters/codex/generated/0.173.0/v2/GetAccount*`). Claude e Antigravity: somente o que o CLI expõe de forma suportada; senão `unknown` |
| **ObservedSubscription** | `contextId`, `planRaw` (texto bruto), `planNormalized` (`plus`, `pro`, `team`, `business`, `max`, `enterprise`, `unknown`), `source`, `observedAt`, `state` | Mesmas leituras da cota (`telemetry/quota/*`) |
| **ObservedCapabilities** | `contextId`, modelos, esforços, tiers e recursos listados pelo harness, `source`, `observedAt` | Catálogo de modelos do harness, quando houver API suportada; `capabilities` do core |
| **CoverageDecision** | `contextId`, `action` (por exemplo, `dispatch:model=X,effort=Y`), `verdict` (`included`, `excluded`, `unknown`), `reasons[]`, `evidence[]` (observação, atestado, tabela de preços com data), `decidedAt`, `validUntilGeneration` | Calculada no core; nunca no cliente |

Cota (`quota_windows`, lastValid) e atestados passam a carregar `contextId`. Uma leitura sem contexto conhecido fica ligada a um contexto `unknown` explícito, nunca ao "último conhecido".

## Regras de transição

- **Snapshot completo com plano omitido ou desconhecido:** `planNormalized=unknown`, `planRaw` preservado e a decisão anterior invalidada. Corrige B-01: um fallback só vale para um delta da **mesma** geração.
- **Delta:** atualiza apenas as janelas presentes, mescladas por contexto, bucket e janela. Uma remoção exige sinalização explícita (B-04). O contrato `quota.updated` passa a declarar `kind: snapshot | delta`.
- **Observação × catálogo:** uma janela observada nunca vira `not_applicable` por tabela. Se divergir do catálogo, guarda o valor, marca `contradiction` e mostra na UI (B-02).
- **Troca de conta** (accountRef, workspaceRef ou authMode diferente):
  - `authGeneration++`;
  - cotas correntes, lastValid e atestados do contexto anterior saem de vigor;
  - decisões de cobertura expiram;
  - a UI mostra "conta trocada — reconfirme".
- **Cobrança extra (B-05):** `allow_additional_billing` sai da RPC genérica `settings.set`. Se ficar fora do escopo, o core rejeita `true`. Um opt-in futuro exige ação privilegiada própria, consentimento específico por contexto e registro de auditoria.

## Guard e despacho

`checkDispatch` passa a receber `contextId` + ação. Ele exige:
1. contexto `observed` e não `stale`;
2. capacidade observada para o modelo e o esforço;
3. `CoverageDecision.included` válida na geração atual;
4. atestados do mesmo contexto.

Qualquer `unknown` resulta em bloqueio, com o motivo mostrado ao usuário. O plano escolhido no Routing Studio é preferência de roteamento, não evidência.

## Migração e entrega (ordem sugerida)

1. ADR-0024 com este modelo e com o contrato snapshot/delta.
2. Corrigir B-01/B-02 e B-04 na telemetria, com testes de payload sintético: `unknown` explícito, preservação da observação, merge por janela.
3. Migração SQLite: tabelas `provider_contexts`, `observed_subscriptions`, `observed_capabilities`, `coverage_decisions`; `context_id` em cota e atestados; dados antigos ligados a um contexto `legacy-unknown`.
4. Ler `account/read` do Codex no app-server já usado para cota (sem turno). Para Claude e Antigravity, manter `unknown` até existir uma fonte suportada.
5. UI: identidade opaca, plano bruto/normalizado e estado no cartão de cota; aviso de contradição; aviso de troca de conta.
6. Ligar o guard ao contexto antes de qualquer despacho real da v0.2.

## Critérios de aceite

- Trocar a conta nativa (fixture) invalida cota, atestados e cobertura do contexto anterior sem apagar o histórico.
- Snapshot com `planType` desconhecido nunca herda Plus/Team.
- Janela 5h observada com plano "Pro" continua visível com o valor real.
- Um delta só de 5h preserva a 7d na UI.
- `settings.set allow_additional_billing=true` é rejeitado no core.
- `checkDispatch` com plano "max" + modelo "fable", mas sem capacidade observada e cobertura `included` no contexto atual, retorna bloqueio com motivo.
- Nenhum teste lê arquivos de autenticação; nenhum teste executa um CLI real.

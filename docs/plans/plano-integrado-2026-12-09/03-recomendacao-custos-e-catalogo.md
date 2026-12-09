# 03 — Recomendação de Modelos, Semântica Financeira e Atualização de Catálogo

- **Escopo:** Entregável #9 do planejamento integrado (`DP-C05`, `DP-C06`).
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
| **5. Adequação** | `catalog_model_profiles` + calibração local opcional (`≥ 5` tarefas verificadas) | "Quão bem este modelo/esforço combina com a classe e natureza do trabalho?" | Ordena apenas **elegíveis** |
| **6. Recomendação Final** | `decideRoute` (elegibilidade → adequação → política do projeto → desempate #5 Warm Chat) | "Qual candidato sugerir ao usuário — e por que?" | Apresenta prévia explicável |

---

## 2. Perfis Curados de Adequação e Evolução com Dados Reais (`DP-C05`)

### 2.1 Matriz Curada Baseline (`snapshot: seed-2026-12-01` → evoluída em `006`)
Incorpora o desempate consolidado no Relatório Mestre v3 (incluindo a distinção por **natureza do trabalho**, não apenas contagem de arquivos) e o mapeamento explícito de **pool/bucket** (corrigindo o bug atual de `routing/decision.ts:172`):

| Classe | Natureza do Trabalho (`work_nature`) | Codex (`codex:5h`, `codex:7d`*) | Antigravity (`gemini:5h`/`7d` ou `3p:5h`/`7d`) | Claude Code (`claude:5h`, `claude:7d`) |
|---|---|---|---|---|
| **N0** | `verification_only` / consulta operacional | Script N0 local (**0 tokens**) | Script N0 local (**0 tokens**) | Script N0 local (**0 tokens**) |
| **N1 / N1+** | `investigation` / `localized_change` | `gpt-6-luna` (low/med) ou `gpt-6.1-terra` (low/med) | `gemini-4-hydrogen` (low/med, bucket `gemini`) | `claude-haiku-5-5` *(nota M0: em `plan` pode rotear para `sonnet-5-5`, exibir alerta)* |
| **N2** | `localized_change` com teste claro | `gpt-6.1-terra` (`high`) | `gemini-4-hydrogen` (`high`, bucket `gemini`) | `claude-sonnet-5-5` (`medium`) |
| **N2+** | `localized_change` profunda | `gpt-6.1-terra` (`xhigh`) | `gemini-4-neon` (`medium`, bucket `gemini`) | `claude-sonnet-5-5` (`high`) |
| **N2+** | `cross_module_contract` | `gpt-6.2-sol` (`medium`) | `gemini-4-neon` (`high`, bucket `gemini`) | `claude-sonnet-5-5` (`high`) |
| **N3** | `architecture_migration` / `independent_review` | `gpt-6.2-sol` (`high`) | `gemini-4-neon` (`xhigh`, bucket `gemini`) | `claude-opus-5-5` (`medium`/`high`) |
| **N3+** | Concorrência / risco alto / revisão crítica | `gpt-6.2-sol` (`xhigh`) | `gemini-4-carbon` (`high`, bucket `gemini`) | `claude-opus-5-5` (`high`/`xhigh`) |
| **Excepcional** | Impasse documentado | `gpt-6.2-astra` *(somente sob escolha explícita; aviso de consumo elevado)* | — | `claude-fable-5-2` *(**bloqueado** sob `allow_additional_billing=false` se exigir créditos extras)* |

*\*Nota Codex Pro: quando `codex:5h` retornar `state: 'not_applicable'`, o portão valida `codex:7d` sem tratar `not_applicable` como falha ou como 100% livre.*

### 2.2 Política de Confiança e Calibração Local
1. **`curated_baseline` (`sampleSize < 5`):** usa o perfil versionado do catálogo ativo. Exibe selo `"Perfil curado (v2026-12-01)"` — nunca finge ter histórico estatístico local.
2. **`locally_calibrated` (`sampleSize >= 5` tarefas encerradas com `verification_runs` na mesma `(task_class, work_nature)` no projeto):**
   - Calcula para cada candidato `(provider, effective_model, effort)`:
     - `firstAttemptAcceptRate` = tarefas aceitas sem retrabalho / total;
     - `medianTokensUntilAccept` = mediana de `observedTokens` (incluindo tentativas descartadas!);
     - `regressionReopenRate` = tarefas reabertas por falha pós-aceite / total.
   - Se um modelo `viable` supera um `recommended` por margem consistente (`>= +15 p.p.` em aceite na 1ª tentativa ou `<= 0.7×` tokens até o aceite sem piorar aceite), o recomendador promove sua posição para aquele projeto e mostra exatamente a amostra: *"Calibrado neste projeto (7 tarefas N2 verificadas)"*.
3. **`insufficient_evidence`:** usado para modelos recém-descobertos no CLI local sem perfil curado no catálogo. O modelo permanece selecionável no modo manual/detalhado se for elegível, mas nunca é promovido automaticamente como principal.

### 2.3 Exemplos de Explicação na Interface (Explicabilidade Obrigatória)
- **Exemplo 1 — Sugestão normal (N2+ contrato entre módulos, leitura):**
  > **Recomendado:** `Codex · gpt-6.2-sol (medium)` · *Perfil curado*
  > **Por quê:** Melhor adequação para contratos entre módulos; cota confortável (`5h: 82%`, `7d: 91%`); coberto na assinatura Team.
  > **Alternativas:** `Claude · sonnet-5-5 (high)` (elegível, `5h: 48%`); `Antigravity · gemini-4-neon (high)` (**bloqueado**: janela `gemini:5h` abaixo do piso de 15%).
- **Exemplo 2 — Desempate por Warm Chat (ADR-0021):**
  > **Recomendado:** `Claude · sonnet-5-5 (medium)` · *Sessão quente na mesma spec (≈ 84% cache hit acumulado)*
  > **Por quê:** Empate técnico em elegibilidade e adequação com `Codex · terra (high)`; reaproveita sessão quente ativa (desempate #5). *Não se aplica a revisão independente.*
- **Exemplo 3 — Revisão independente (bloqueia reaproveitamento de sessão):**
  > **Recomendado:** `Codex · gpt-6.2-sol (high)` · *Sessão nova obrigatória*
  > **Por quê:** Revisão independente exige provedor/sessão separada do autor (`Antigravity`), mesmo com cache quente no autor.

---

## 3. Semântica Financeira Honesta e Anti-Dupla-Contagem (`DP-C06`)

### 3.1 As Cinco Grandezas Separadas (Protocolo e UI)

| Grandeza | Unidade | Obrigatoriedade | Rótulo Obrigatório na UI (pt-BR) | O que NUNCA Pode Fazer |
|---|---|---|---|---|
| **1. Tokens observados** | tokens (`in`, `cacheRead`, `cacheWrite`, `out`, `reasoning`) | Primária | `Tokens atribuídos` | Somar eventos acumulados (ex.: `result.usage` do Antigravity) como se fossem deltas |
| **2. Equivalente de referência API** | USD (com `priceSnapshotId` + `checkedAt`) | Secundária comparativa | `Equivalente de referência (tabela API · não é cobrança da assinatura)` | Ser chamado de "gasto real" ou "valor pago"; mudar retroativamente quando o catálogo atualiza |
| **3. Créditos do provedor** | créditos nativos | Quando exposto pelo CLI | `Créditos observados` | Ser convertido arbitrariamente para USD sem taxa oficial publicada |
| **4. Cobrança extra real** | USD | Invariante de proteção | `Cobrança extra fora da assinatura` (`USD 0,00` sob `allow_additional_billing=false`) | Esconder evento `isUsingOverage: true` se algum CLI reportar anomalia |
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

### 4.1 Fontes Oficiais e Manifesto Versionado
Para equilibrar atualização confiável com fragilidade zero contra mudanças arbitrárias de HTML:
- **Fonte primária estruturada (recomendada):** manifesto JSON assinado/versionado publicado no canal oficial do projeto Harness Studio (gerado a partir das páginas oficiais listadas abaixo, com checksum SHA-256 e lista das URLs oficiais de origem).
- **Fontes oficiais de referência auditadas (mesmas de `seed-2026-12-01.ts`):**
  - OpenAI Codex: `https://learn.chatgpt.com/docs/pricing` e `https://developers.openai.com/api/docs/models/gpt-6.2-astra`
  - Google Antigravity: `https://antigravity.google/docs/models`
  - Anthropic Claude: `https://platform.claude.com/docs/en/about-claude/pricing`
- **Sem fallback para blogs/agregadores:** URLs fora da *allowlist* oficial são rejeitadas antes da conexão.

### 4.2 Pipeline de Atualização, Validação e Rollback
1. **Gatilhos:**
   - **Manual sob demanda:** botão *"Verificar catálogo agora"* em Configurações / Insights (`catalog.sync.check`).
   - **Periódico opcional:** padrão proposto **a cada 24 horas** quando o app está aberto e online (`settings.catalog_auto_check_hours = 24`, podendo ser definido como `0` para modo estritamente offline).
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
| Atualizar perfis curados baseline de adequação | **Sim** (com diff visível e rollback) | Mantém recomendações alinhadas a novos lançamentos |
| Alterar cálculos de relatórios/tarefas já encerradas | **Não** | Relatórios permanecem ancorados ao `price_snapshot_id` original |
| Liberar execução ou declarar cobertura de assinatura para modelo novo | **Não** | Exclusivo de `ProviderContext` + `capabilities` (ADR-0024) |
| Alterar `.harness-studio/routing.yaml` do projeto sem aprovação | **Não** | Política do projeto pertence ao usuário |
| Baixar ou atualizar `codex`, `agy` ou `claude` | **Não** | CLIs são gerenciados pelo usuário fora do atualizador |

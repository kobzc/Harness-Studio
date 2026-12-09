# 07 — Pacote de Revisão Independente

- **Escopo:** Entregável #8 do planejamento integrado.
- **Público-alvo:** (1) **Revisor Independente** (ex.: Astra / Opus) para auditar riscos críticos antes de qualquer implementação; (2) **PO** para decidir itens abertos.

---

## 1. Pacote Focado para o Revisor Independente

Solicita-se revisão rigorosa (com ceticismo técnico, não concordância protocolar) sobre **sete superfícies de risco** neste planejamento (`plan/neon-integrated-continuity-2026-12-09`, base `89e46c3`):

### Superfície 1 — Identidade, Autenticação e Fronteiras de `ProviderContext` (`ADR-0028` + `01-arquitetura` §5)
- **Risco:** `authorizeReadOnlyTarget` (`packages/core/src/billing/provider-context.ts:124-125`) hoje exige `accountRef` **e** `workspaceRef` não nulos. Propomos permitir `workspaceScope: 'personal'` (gerando `workspaceRef` HMAC determinístico a partir de `nativeAccountId`) *somente* quando o CLI confirmar explicitamente conta pessoal e `nativeAccountId`.
- **Perguntas ao revisor:**
  1. Essa regra preserva 100% do *fail-closed* de ADR-0024, ou há algum cenário de conta híbrida (pessoal + Team no mesmo e-mail) em que `personal:<nativeAccountId>` poderia colidir com um workspace real?
  2. Para Codex `0.173.0`, usar `account/login/start { type: "chatgpt" }` (abrindo `authUrl` no navegador externo) e `chatgptDeviceCode` respeita integralmente a política da OpenAI para projetos open source (Sign in with ChatGPT vs. App Server auth), ou devemos manter **terminal preparado (`codex login`)** como único canal padrão até verificação formal?
  3. Dado que Antigravity `1.5.23` e Claude `2.1.334` ainda não têm `nativeAccountId` verificado empiricamente em M0, o plano trata corretamente a possibilidade de `E1` descobrir que algum CLI não expõe ID de conta estável?

### Superfície 2 — Efeitos Ambíguos de Ferramenta e Reconciliação (`ADR-0026` + `01-arquitetura` §4)
- **Risco:** um crash ou interrupção abrupta durante uma `tool_call` pode deixar efeito parcial no worktree ou fora dele (ex.: comando terminal que mutou arquivo ou rodou script).
- **Perguntas ao revisor:**
  1. Em v0.2 (`read-only`), há algum caso em que uma ferramenta supostamente de leitura (ex.: comando via MCP ou sandbox parcial) possa produzir efeito colateral não detectado por `tree_state_hash`, exigindo checagem extra?
  2. A máquina de estados `stopping_predecessor → reconciliation_required` fecha todas as brechas antes de permitir qualquer transferência ou retomada?

### Superfície 3 — Single-Writer Fencing e Concorrência (`01-arquitetura` §4 + `02-contratos` §2.2)
- **Risco:** duas tentativas da mesma tarefa ou dois escritores no mesmo worktree (v0.3), ou corrida entre timer de `resetsAt`, retorno de hibernação (`wake_detected`) e cancelamento do usuário.
- **Perguntas ao revisor:**
  1. O uso de `current_fencing_token` monotônico em `tasks` + `BEGIN IMMEDIATE` no SQLite + `worktree_locks.fencing_token` fecha a corrida entre cancelamento e revalidação de fila, e entre eventos tardios de adaptador e uma nova tentativa?
  2. A estratégia de interromper imediatamente o CLI quando confirmada exaustão de janela (em vez de deixar retry/backoff nativo rodando) tem algum caso de falso positivo em rate-limits transitórios de segundos (RPM/TPM vs. janela `5h`/`7d`)? *(Ponto crucial para refinar no `stop-classifier.ts`!)*

### Superfície 4 — Persistência, Retenção, Crash Recovery e `ENOSPC` (`ADR-0025` + `04-armazenamento`)
- **Risco:** perda de evidência ainda necessária, dupla contagem no inventário de disco, corrupção em crash durante arquivamento ou `VACUUM` com pouco espaço livre no Windows.
- **Perguntas ao revisor:**
  1. A equação `sum(project_primary_bytes) + shared_global_bytes + unindexed_bytes == physical_total_dataDir` tem algum ponto cego (ex.: symlinks/junctions no Windows, arquivos esparsos ou `harness.db-wal` crescendo durante a varredura)?
  2. O protocolo de journal em 4 passos (`pending → temp_written → committed → remove original com retry EBUSY`) trata corretamente todos os pontos de queda no NTFS do Windows?
  3. O requisito de `2.2× tamanho(harness.db + wal)` para `VACUUM` explícito é suficiente com margem segura?
  4. **Ordem de migrações (`A2` vs. `B1` vs. `D1`):** observe o alerta em `06-plano-sol` (`A2`) — se `A2` executar antes de `B1`/`D1`, devemos **renumerar** as migrações exatamente na ordem de execução (`004` planos/sessões, `005` armazenamento/retenção, `006` catálogo/preços, `007` continuidade/fila) para que nunca haja lacuna numérica na tabela `schema_migrations`! Recomendamos que o revisor confirme essa renumeração sequencial limpa.

### Superfície 5 — Atribuição Financeira, Subagentes e Snapshots Imutáveis (`ADR-0027` + `03-recomendacao-custos`)
- **Risco:** dupla contagem de tokens em sessões retomadas, subagentes ou múltiplas tentativas, ou regressão histórica ao atualizar tabela de preços.
- **Perguntas ao revisor:**
  1. Migrar para `catalog_snapshots` + `catalog_price_rates` imutáveis (descontinuando mutação via `PricingRepo.upsertRates`) resolve completamente o risco de corrupção histórica?
  2. A distinção das 5 grandezas (`observedTokens`, `apiReferenceEquivalent`, `providerCreditsDelta`, `actualBilledExtraUsd`, `subscriptionAllocationEstimateUsd`) evita qualquer ambiguidade com cobrança real da assinatura?

### Superfície 6 — Escopo de Skills / Ferramentas e `HandoffCapsule v2` (`00-indice` §3 + `02-contratos` §3)
- **Risco:** transformar ferramenta experimental em dependência obrigatória ou inflar o prompt do agente sucessor.
- **Perguntas ao revisor:**
  1. A separação `TaskCheckpoint` (completo no SQLite) + `HandoffCapsule v2` (≤ 2.500 chars) + `hs_artifact_fetch` escopado por `(taskId, checkpointId, artifactId)` via `harness-bridge` resolve bem a tensão entre fidelidade e economia de contexto sem introduzir risco de vazamento entre projetos?

---

## 2. Decisões Abertas para Aprovação do PO (Antes de Iniciar Implementação)

| # | Decisão Aberta | Bloqueante? | Opções | Recomendação do Neon |
|---|---|---|---|---|
| **D-01** | **Defaults numéricos de retenção e orçamentos (DP-C09):** arquivamento automático desligado por padrão; expiração automática desligada; proteção pós-conclusão `14d`; sugestão de arquivar após `14d`; expiração opt-in `90d`; orçamento global `1,5 GB / 3,0 GB`; por projeto `500 MB / 1,0 GB`; segmento NDJSON `25 MB` / teto `100 MB` por tentativa; alerta RAM core `512 MB` | **Sim (para `A4`–`A7`)** | (A) Aprovar defaults propostos; (B) Ajustar valores antes de `A4` | **Opção A** — conservadora, sem limpeza silenciosa e fácil de ajustar depois via `retention_policies` |
| **D-02** | **Ação após revalidação de cota na fila (`resumeAction`) na v0.2:** manter `notify_and_confirm` como padrão único ou já oferecer opt-in `auto_resume_read_only` por projeto? | **Sim (para `B5`)** | (A) `notify_and_confirm` como padrão + `auto_resume_read_only` opt-in explícito só em leitura; (B) Somente `notify_and_confirm` na v0.2 | **Opção A** (seguro por padrão e atende plenamente DP-C02 em tarefas de leitura) |
| **D-03** | **Canal primário de onboarding do Codex (`E2`):** ativar `account/login/start { type: "chatgpt" }` após validação ao vivo ou começar toda v0.2 com terminal preparado (`codex login`) e promover `account/login/start` apenas após revisão ToS/SIWC? | **Sim (para `E2`)** | (A) Começar com terminal preparado para os 3 CLIs na primeira entrega de `E2` e só ligar `account/login/start` após validação ao vivo + auditoria SIWC; (B) Ligar `account/login/start` direto na v0.2 | **Opção A** — menor risco legal/ToS e entrega imediata, homogênea e testável para os 3 provedores |
| **D-04** | **Cadência de atualização automática do catálogo de preços (`D3`):** checagem automática a cada 24h quando online (desativável) vs. somente sob demanda ("Verificar agora")? | Não bloqueante (fácil alternar) | (A) Checagem 24h opcional (ligada, com toggle offline); (B) Somente manual por padrão | **Opção B** como default inicial ultra-conservador (zero tráfego de rede surpresa ao abrir o app) + toggle explícito "Verificar automaticamente a cada 24h" |
| **D-05** | **Sequência física dos números das migrações `004`–`007` conforme ordem de execução:** | **Sim (para `A2`)** | (A) Renumerar na ordem exata de entrega: `004` planos/sessões, `005` armazenamento/retenção, `006` catálogo/preços, `007` continuidade/fila; (B) Criar `004`–`007` juntas em `A2` | **Opção A** — permite entregas pequenas e independentes sem buracos em `schema_migrations` nem tabelas ociosas prematuras |
| **D-06** | **Separação de RPM/TPM transitório vs. esgotamento de janela `5h`/`7d` no `stop-classifier` (`B4`):** | Não bloqueante (detalhe de design) | (A) Só acionar continuidade/fila quando houver confirmação de esgotamento de janela (`5h`/`7d` ou erro explícito de cota de janela), tratando 429 curto de RPM/TPM como erro transitório com backoff limitado; (B) Tratar qualquer 429 como cota esgotada | **Opção A** — evita pausas falsas em picos momentâneos de 10 segundos |

---

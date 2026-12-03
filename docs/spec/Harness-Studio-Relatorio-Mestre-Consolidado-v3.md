# Harness Studio — Relatório Mestre Consolidado (v3 — Base para Plano Executável)

**Data de referência:** 03/12/2026 · **Versão:** 3.0 *(reconcilia a v2 + parecer técnico cruzado verificado em fontes primárias + 6 novas decisões de produto do autor)*  
**Finalidade:** especificação mestra autocontida e livre de contradições para ser entregue ao próximo modelo de fronteira com o objetivo de **montar o plano executável (M0 → v0.1 → v0.2 → v0.3)** e retornar para validação final antes de iniciar a implementação.  
**Restrição vigente:** nenhum código de produto implementado, nenhum pacote instalado, nenhuma credencial lida.

---

## 0. Reconciliação Técnica da Revisão Cruzada (Verificação em Fontes Primárias)

Todos os apontamentos da revisão externa foram verificados diretamente contra a documentação oficial primária antes de serem incorporados:

| Tema Auditado | Verificação Primária | Ajuste Aplicado nesta v3 |
|---|---|---|
| **Antigravity `result.usage` acumulado e `step_update` cache** | **Confirmado em `agy-headless.md` (L291–307).** Em sessões multi-turno (`--input-format stream-json`), `result.usage` é **acumulado** (`30.388 → 30.670`; incremento real do turno 2 = `282`). Além disso, no turno 2 o `step_update` mostra `input_tokens: 278` com `cache_read_tokens: 30.214`, provando que a regra *"input já inclui cache"* **não** vale uniformemente para todos os tipos de evento. | Adaptador calcula **delta por turno** (`result[t] - result[t-1]`) em sessões multi-turno e a M0.2 passa a homologar a aritmética **por tipo de evento** (turno único, multi-turno e sessão retomada). |
| **Cota de 5h inexistente em alguns planos + separação de métricas** | **Confirmado.** Codex Pro (e Claude Ultra em contas verificadas) não possuem janela de 5h; Antigravity Free/Plus tem apenas semanal. | Toda métrica de cota passa a usar **3 estados obrigatórios**: `observado`, `indisponível` *(com última leitura válida, horário e motivo)* e `não se aplica`. `task_tokens`, `observed_account_quota_delta` e `api_equivalent_usd` permanecem estritamente separados. |
| **Preços de cache faltantes (`Astra` e `Haiku 5.5`)** | **Confirmado.** `gpt-6.2-astra` cache read = `USD 0,40/1M` (≤272K; dobra >272K). `claude-haiku-5-5` cache read = `USD 0,01/1M` (≤100K; write 5m `0,125` / 1h `0,20`) e `USD 0,05/1M` (>100K; write 5m `0,625` / 1h `1,00`). | Tabela de preços completada e **versionada** por `(modelo, data_vigencia, faixa_contexto, operacao)` para reprodutibilidade histórica. |
| **Formato de `/usage` no Antigravity e `SDKUsageReport` no Claude** | **Confirmado.** `agy-headless.md` L391 indica que comandos `/usage` são tratados pelo CLI com saída própria (capturar schema exato na M0.2); `SDKUsageReport` é experimental e `rate_limits` pode voltar `null`. | Parser tolerante com fallback de exibição explícito (`última leitura válida + idade + motivo da falha`), nunca exibindo `0%`. |
| **Percentuais de economia (80%–95%, 80%, 100%)** | **Corrigido.** Reduzir em 90% um fechamento que representa 10% da saída total economiza 9% da saída total — não 90%. | Todos os ganhos passam a constar como **hipóteses a medir sobre o custo total da tarefa aceita** (incluindo tentativas descartadas e retrabalho). |
| **OpenAI `app-server` vs. `Sign in with ChatGPT` (SIWC)** | **Confirmado (`developers.openai.com/siwc/quickstart`).** O `app-server` permite apps locais/OSS já construídos e recomenda SIWC; o **SIWC Open-Source DevKit** suporta apps open-source locais sem *client secret* (usando `ext_agent_host_id`), mas via *Responses API* (sem substituir o harness completo do Codex). | Separar formalmente no ADR: **protocolo de execução** (BYO-CLI `codex app-server` sob login próprio do usuário no Codex) vs. **fluxo de distribuição pública** (e uso opcional de SIWC se houver chat direto OpenAI fora do `codex` CLI). |
| **Desempate da Matriz Codex** | **Convergido.** Adotada a proposta do autor refinada pelo revisor (`N2 = Terra high`, `N2+ = Terra xhigh [localizado] / Sol medium [contratos entre módulos]`, `N3/N3+ = Sol high → xhigh/max`, `Excepcional = Astra`), com método de *replay* empírico. | Matriz única consolidada na Seção 3.2. |
| **Worktree single-writer + Cache como último desempate + Rewind com Bash** | **Confirmado (`claude-checkpointing.md` L74–76).** `/rewind` do Claude Code **não** reverte arquivos modificados exclusivamente por comandos Bash (exige Git). | 1 escritor por worktree + múltiplos leitores `readonly`; allowlist de provedores por projeto; ordem rígida de decisão com cache por último; *Auto-Rewind* rebaixado para "parar e registrar impasse + rewind assistido via Git". |
| **Tamanho do instalador Tauri v2 no Windows** | **Verificado (`v2.tauri.app/distribute/windows-installer/`).** Apenas o modo `offlineInstaller` adiciona ~127 MB. O padrão `downloadBootstrapper` adiciona **`0 MB`** (`embedBootstrapper` `~1,8 MB`), e o Windows 11 já traz WebView2 Evergreen nativo. | Adotar `downloadBootstrapper` como padrão e medir **4 indicadores reais**: instalador, download em máquina limpa, RAM da árvore completa de processos e tempo até o primeiro dado útil. |

---

## 1. Visão do Produto e Escopo Consolidado

**Harness Studio** é um **App Desktop Open Source (BYO-CLI / BYO-Subscription)**, moderno, leve e amigável, que atua como plano de controle local para desenvolvedores que operam com até três assinaturas simultâneas (**Google Antigravity**, **OpenAI Codex** e **Anthropic Claude Code / Pro**).

**Princípios inegociáveis:**
1. **Harnesses nativos preservados:** cada modelo permanece dentro do seu CLI/harness oficial não modificado (`codex`, `agy`, `claude`), preservando cache de prompt, sandbox, ferramentas, skills e modos híbridos (`Orchestrator`, `opusplan`).
2. **Comunicação governada entre assinaturas:** os harnesses colaboram via barramento MCP local (`harness-bridge`) e cápsulas de handoff ancoradas em Git, sem copiar históricos inteiros de chat.
3. **Observabilidade honesta:** contabilização exata de tokens por tarefa/execução separada da variação de cota da conta (5h/semanal, quando aplicável) e do custo teórico de API.
4. **Zero cobrança extra automática (`allow_additional_billing=false`):** bloqueio ativo no despacho contra créditos extras, overages, `Fable` no Claude Pro e modos `Fast`/`Ultrafast` não autorizados.
5. **Estratégia *Build in Public*:** produto open-source voltado a gerar networking e tração na bolha dev por meio de entregas enxutas, visualmente claras e reproduzíveis.

---

## 2. Conformidade Legal, Distribuição Open Source e Guarda de Cobrança

| Provedor | Base Contratual Verificada (01/12/2026) | Caminho Seguro para Open Source BYO-CLI | Linhas Vermelhas / Bloqueios no Adaptador |
|---|---|---|---|
| **Google Antigravity** (`antigravity.google/terms` + `/docs/faq` + `/docs/ide/extensions/acp`) | Cláusula 6 (revisão 01/12/2026) **permite explicitamente** rodar o harness não modificado via UI de terceiros (`agy acp`), como subagente/ferramenta de outro harness, headless (`agy -p`) e MCP/hooks/skills. Penalidade desacoplada da conta Google geral. | Acionar `agy` instalado e autenticado pelo usuário. Catalogar disponibilidade de modelos por **plano + versão + modalidade** (clientes `agy acp` próprios recebem apenas modelos Gemini; modelos parceiros 3P ficam restritos a JetBrains, Android Studio, Zed e Xcode). | Proibido extrair OAuth, modificar runtime, usar como *raw model proxy* para loop externo ou fazer pooling. Exigir pré-checagem `AI Credit Overages = Never`. |
| **OpenAI Codex** (`learn.chatgpt.com/docs/app-server` + `developers.openai.com/siwc/quickstart`) | `app-server` permite apps locais/OSS mantendo login nativo do Codex e recomenda avaliar SIWC. O **SIWC Open-Source DevKit** suporta apps open-source locais (sem *client secret*, via `ext_agent_host_id`) na *Responses API*. | **Separação explícita:** (a) protocolo de sessão/execução/aprovação via BYO-CLI `codex app-server` com login sob controle exclusivo do binário `codex`; (b) SIWC DevKit avaliado separadamente caso o projeto ofereça chat direto na *Responses API* fora do `codex` CLI. | Proibido comercializar/hospedar SaaS sobre `app-server` auth; proibido `chatgptAuthTokens`; bloquear `account/rateLimitResetCredit/consume` e `sendAddCreditsNudgeEmail`. Exigir confirmação para velocidade `Fast` (2×–2,5×) e `Ultrafast` (6×–8×). |
| **Anthropic Claude Code** (`code.claude.com/docs/en/legal-and-compliance` + `/model-config`) | Usuário final pode autenticar sua assinatura no **binário `claude` não modificado**. Produtos/serviços que rodem Claude Code devem cumprir condições de binário intacto, zero intermediação de uso/OAuth e *Trademark Guidelines*. | Invocar o binário `claude` instalado e autenticado via `claude auth login` pelo próprio usuário (sem empacotar/modificar o binário, sem usar Agent SDK com OAuth de assinatura e sem "Claude"/"Anthropic" no nome/logo). | Bloquear `fable`/`claude-fable-*` no perfil Pro quando `allow_additional_billing=false` — **inclusive em modelos alternativos e subagentes** — pois em `claude -p` o Fable cobra *usage credits* sem pedir consentimento. Se a cobertura da rota for indeterminada, bloquear despacho automático e explicar o motivo na UI. |

---

## 3. Catálogo Versionado de Modelos e Matriz Unificada N0–N3 (Convergida)

### 3.1. Catálogo de Referência Versionado (`price_table_version: "2026-12-01"`)

Todas as tarifas ficam versionadas no SQLite por `(provider, native_model_id, effective_from, effective_to, context_tier, op_type)` para que relatórios antigos permaneçam reproduzíveis após mudanças de preço. Valores em **USD por 1M de tokens** (referência teórica `api_equivalent_usd`):

| Assinatura | Modelo (`native_model_id` / alias) | Contexto Curto: In / Cache Read / Cache Write / Out (USD/1M) | Contexto Longo | Esforços (`effort`) | Cobertura no Plano Base |
|---|---|---|---|---|---|
| **Claude Pro** (USD 20/mês) | `claude-haiku-5-5` (`haiku`) | `0,10` / **`0,01`** / `0,125` (5m) · `0,20` (1h) / `0,50` *(≤100K)* | `0,50` / **`0,05`** / `0,625` (5m) · `1,00` (1h) / `2,50` *(>100K)* | `low`, `medium`*, `high`, `xhigh`, `max` | ✅ Incluído |
| **Claude Pro** | `claude-sonnet-5-5` (`sonnet`) | `2,00` / `0,10` / `2,50` (5m) · `4,00` (1h) / `10,00` | 1M nativo | `low`, `medium`*, `high`, `xhigh`, `max` | ✅ Incluído *(mudar effort mantém cache)* |
| **Claude Pro** | `claude-opus-5-5` (`opus`, `default`) | `4,00` / `0,20` / `5,00` (5m) · `8,00` (1h) / `20,00` | 1M nativo | `low`, `medium`*, `high`, `xhigh`, `max` | ✅ Incluído *(default Pro; 2× peso vs Sonnet)* |
| **Claude Pro** | `opusplan` | Opus no plano → Sonnet na execução | 1M nativo | Herda sessão | ✅ Incluído *(troca de modo cria novo cache)* |
| **Claude Max/Ultra** | `claude-fable-5-2` (`fable`) | `8,00` / `0,20` / — / `40,00` | 1M nativo | `low`, `medium`*, `high`, `xhigh`, `max` | **⛔ Fora do Pro** *(Usage Credits no Pro)* |
| **Google AI Pro** | `gemini-4-hydrogen` | `1,50` / `0,075` / `1,875` / `7,50` | 1M | `low`, `medium`*, `high`, `xhigh` (`Extra`) | ✅ Incluído (todos os planos) |
| **Google AI Pro** (pago) | `gemini-4-neon` | `3,00` / `0,15` / `3,75` / `15,00` | 512K | `low`, `medium`*, `high`, `xhigh` (`Extra`) | ✅ Incluído *(default Pro pago)* |
| **Google AI Pro** (pago) | `gemini-4-carbon` | `4,00` / `0,20` / `5,00` / `20,00` *(vigência 01/12/2026)* | 1M | `low`, `medium`*, `high` *(sem `xhigh`)* | ✅ Incluído *(cota Gemini)* |
| **Google AI Pro** (pago) | `Orchestrator` | Planner (`Neon`/`Carbon`/`Opus 5.5`) + Executor (`Hydrogen`/`Neon`/`Sonnet 5.5`) | — | Via `/model` | ✅ Incluído *(sem flag `--effort` avulsa)* |
| **ChatGPT Plus/Pro** | `gpt-6-luna` | `0,10` / `0,01` / — / `0,50` *(2,5 / 0,25 / 12,5 créd.)* | >272K dobra in/cache | `none`..`max` *(via `model/list`)* | ✅ Validar no `model/list` |
| **ChatGPT Plus/Pro** | `gpt-6.1-terra` | `1,00` / `0,05` / — / `5,00` *(25 / 1,25 / 125 créd.)* | >272K dobra in/cache | `none`..`max` | ✅ Incluído *(~35–285 msgs/5h no Plus)* |
| **ChatGPT Plus/Pro** | `gpt-6.2-sol` | `2,00` / `0,10` / — / `10,00` *(50 / 2,5 / 250 créd.)* | >272K dobra in/cache | `none`..`max` | ✅ Incluído *(~17–180 msgs/5h no Plus)* |
| **ChatGPT Plus/Pro** | `gpt-6.2-astra` | `8,00` / **`0,40`** / — / `40,00` *(200 / 10 / 1000 créd.)* | >272K dobra in/cache | `none`..`max` | ✅ Incluído *(~6–50 msgs/5h no Plus)* |

### 3.2. Matriz Unificada N0–N3 Convergente *(Ponto de Partida Calibrável por Replay)*

| Classe | Critério de Engenharia | **Codex** *(Convergido)* | **Antigravity** *(Google AI Pro)* | **Claude Code** *(Claude Pro)* |
|---|---|---|---|---|
| **N0** | Resolvível via consulta, diff, lint, teste ou relatório determinístico | Script local (0 LLM) | Script local (0 LLM) | Script local (0 LLM) |
| **N1 / N1+** | Mudança localizada, critério claro, reversão simples, triagem | `gpt-6-luna` ou `gpt-6.1-terra` (`low` / `medium`) | `gemini-4-hydrogen` (`low` / `medium`) | `claude-haiku-5-5` (`low`–`high`) ou `sonnet-5-5` (`low`) |
| **N2** | Bug ou feature delimitada com teste verificável | **`gpt-6.1-terra` `high`** | `gemini-4-hydrogen` `medium` | `claude-sonnet-5-5` `medium` |
| **N2+** | Aprofundamento localizado **vs.** dificuldade em contratos entre módulos | **`gpt-6.1-terra` `xhigh`** *(localizado)* · **`gpt-6.2-sol` `medium`** *(contratos entre módulos)* | `gemini-4-hydrogen` `high` *(ou `neon` `low`)* | `claude-sonnet-5-5` `high` |
| **N3 / N3+** | Arquitetura, migração, concorrência, alto impacto *(reservar orçamento p/ revisão independente)* | **`gpt-6.2-sol` `high`** → **`xhigh` / `max`** *(justificado)* | `gemini-4-neon` `medium` → `high` / `xhigh` | `claude-opus-5-5` `medium` → `high` *(confirmação p/ `xhigh`)* |
| **Excepcional** | Impasse documentado ou custo de erro que justifique uso direto | **`gpt-6.2-astra`** (`high` / `xhigh` / `max`) | `gemini-4-carbon` `high` *(ou `neon` `xhigh`)* | `claude-opus-5-5` `xhigh`/`max` *(**`fable` bloqueado no Pro**; só Max/Ultra)* |
| **Orquestrador Nativo** | Planejamento + execução em um único provedor | `gpt-6.2-sol` (`medium`/`high`) | `Orchestrator` (`Neon` → `Hydrogen`) | `opusplan` (`Opus 5.5` → `Sonnet 5.5`) |

**Protocolo de calibração empírica (para atualizar a matriz com dados reais):** selecionar tarefas reais encerradas (SHA inicial + critérios de aceite), rodar replay comparativo registrando **aceite na 1ª tentativa**, **consumo total até o aceite (incluindo tentativas descartadas)**, **tempo de revisão humana** e **reaberturas por regressão** — aplicando o mesmo protocolo a `Terra → Sol → Astra`, `Hydrogen → Neon` e `Sonnet → Opus`.

---

## 4. Arquitetura Completa v3 (Incluindo os 6 Novos Requisitos de Interface e Controle)

### 4.1. Mapa de Arquitetura e Navegação do App Desktop

```mermaid
flowchart TB
  subgraph UI["Harness Studio Desktop App (Tauri v2 + React/TS - Menu Lateral Multi-Visao)"]
    M1["1. Visao Geral & Radar de Cotas (3 estados + Temperatura de Cache)"]
    M2["2. Prompt Dispatcher & Chat Central Zero-Cota (Insights em tempo real)"]
    M3["3. Explorador de Projeto Agent-Aware (Mudancas, Mapa, Arvore Rust, Diff/MD)"]
    M4["4. Tarefas SDD, Relatorios Deterministicos & Aprovacoes"]
    M5["5. Routing Studio & Orquestrador (Alteracao por Scripts - 0 tokens)"]
    M6["6. Prompt Lab (Brainstorm Read-Only nos 3 CLIs + Bridge Oficial)"]
    M7["7. Cockpit de Sessoes (Streams Estruturados + PTY Nativo Opcional)"]
  end

  subgraph CORE["harness-core (Daemon Local Node/TS - Named Pipe IPC + SQLite WAL)"]
    INS["Insights & Policy Engine (Ordem: Pronta -> Permissao/Allowlist -> Cota -> Adequacao -> Cache)"]
    R_SCR["Routing Script Engine (routing.apply -> routing.yaml + active-routing.md + Policy Delta)"]
    Q_ENG["Chat Concierge Camada 0 (SQLite + Spec + Git - 0 tokens)"]
    REP["Deterministic Report & verify-bundle Engine (SHA-bound, untracked, skipped)"]
    TE["Task Engine + Worktree Single-Writer Lock Manager"]
    MCP["harness-bridge MCP (<= 450 tokens, anti-ciclo, allowlist por projeto)"]
    TEL["Telemetry Normalizer (Deltas por turno + Cotas 3 estados + Precos versionados)"]
    DB[("SQLite WAL + Raw NDJSON + Handoff Capsules")]
  end

  subgraph CLIS["Harnesses Oficiais Nao Modificados (BYO-CLI)"]
    CX["Codex: codex app-server (stdio)"]
    AG["Antigravity: agy acp / agy -p stream-json"]
    CC["Claude Code: claude stream-json + permission-prompt-tool / PTY"]
  end

  UI <-- "JSON-RPC Local" --> CORE
  INS --> DB
  R_SCR --> DB
  R_SCR --> MCP
  Q_ENG --> DB
  REP --> DB
  TE --> INS
  TE --> REP
  TE --> CX
  TE --> AG
  TE --> CC
  CX <-- "MCP" --> MCP
  AG <-- "MCP" --> MCP
  CC <-- "MCP" --> MCP
  CX --> TEL
  AG --> TEL
  CC --> TEL
  TEL --> DB
```

### 4.2. Alteração Dinâmica de Roteamento via UI + Scripts (0 Tokens) com Propagação Automática

Para que o usuário mude a matriz N0–N3, troque o Orquestrador ativo ou restrinja provedores de um projeto **sem pedir nada a nenhum agente e sem gastar cota**:

1. **Edição na UI (*Routing Studio*) → Script `routing.apply` (0 tokens, atômico):**
   - Valida o schema, grava `.harness-studio/routing.yaml` (versionado no projeto) e incrementa `policy_version` no SQLite;
   - Gera `.harness-studio/active-routing.md` (`< 300 tokens`, resumo tabular objetivo da política vigente);
   - Atualiza em memória o estado servido pelo MCP `harness-bridge` (`hs_peers_status`).
2. **Reconhecimento automático no próximo prompt SEM quebrar o Prompt Cache:**
   - **Novas sessões:** `harness-core` resolve o `ModelRef` direto do `routing.yaml` antes de chamar o CLI.
   - **Sessões abertas (ex.: Orquestrador ativo):** **nunca** editar `CLAUDE.md`/`GEMINI.md` raiz no meio da sessão (quebraria o prefixo do cache!). A atualização entra por dois caminhos seguros:
     - *(a) Pull ao vivo via MCP:* toda chamada a `hs_peers_status()` ou `hs_delegate_peer()` já retorna e impõe a `policy_version` nova;
     - *(b) Delta curto anexado ao próximo prompt do usuário / cápsula de handoff:* se `session.last_policy_version < current_policy_version`, o adaptador anexa 2 linhas no fim do próximo prompt (`[Policy Update v5: N2 Codex = gpt-6.1-terra high; Active Orchestrator = claude-opus-5-5 medium; Allowed Providers = codex, claude]`). Como entra no final da conversa, **preserva 100% do prefixo já cacheado**.

### 4.3. Explorador de Arquivos *Agent-Aware* (Mais Amigável que o VS Code) + Interface Moderna

Em vez de clonar a complexidade pesada de uma IDE completa, o Harness Studio resolve o que o VS Code faz mal quando você coordena múltiplos agentes:

- **3 Modos de Visualização do Projeto (1 clique):**
  1. **Mudanças & Tarefas (Default):** lista em destaque os arquivos tocados pelo worktree/tarefa ativa, com selo de qual agente mexeu (`Codex`, `Antigravity`, `Claude`), status Git (`M / A / D / ? untracked`), delta `+ / -` e botão **Diff Lado a Lado**;
  2. **Mapa Inteligente:** agrupa semanticamente por papel (*Specs & Documentação*, *Núcleo/API*, *Interface*, *Testes*, *Configurações*) ocultando ruído (`node_modules`, `dist`, lockfiles, `.git`);
  3. **Árvore Clássica + Busca Fuzzy Ultrarrápida (`Ctrl+P`):** indexação e busca em Rust nativo dentro do Tauri (crate `ignore`), instantânea mesmo em repositórios grandes **sem depender de `rg` instalado no Windows**.
- **Visualizador Rico e Leve:** syntax highlighting rápido (Shiki / CodeMirror 6 — evitando embutir Monaco Editor completo na v0.1), renderização nativa de **Markdown, Mermaid, JSON e Diff lado a lado**, mais botão **"Abrir no VS Code"** (`code -g arquivo:linha`) para edição pesada.
- **Navegação Moderna:** menu lateral colapsável + *Command Palette* (`Ctrl+K`) trocando instantaneamente entre as 7 visões sem perder estado de sessão.

### 4.4. *Smart Prompt Dispatcher* e Orquestrador Configurável das 3 Assinaturas

- **Despacho Guiado por Insights (Humano):** o usuário digita o prompt, referencia `@arquivos`/`@spec` e vê imediatamente (0 tokens, `< 100 ms`) um cartão comparativo dos 3 harnesses: classe sugerida (editável), cotas 5h/7d com horário da última leitura, estado de cache, permissão do projeto, histórico empírico local (quando disponível) e recomendação explicável — decidindo com **1 clique** para qual assinatura/modelo enviar ou delegar ao Orquestrador.
- **Orquestrador Configurável pelo App:** na aba *Routing Studio*, o usuário escolhe qual modelo de qual assinatura atua como **Orquestrador-Chefe** do projeto (com modos `Co-piloto` [propõe delegação para aprovação humana] ou `Semi-autônomo` [executa leituras/revisões dentro do orçamento e pede aprovação humana para escrita/merge]).
- **Ordem rígida de decisão compartilhada (Humano e Orquestrador veem os mesmos insights):**
  1. **Tarefa pronta e dependências satisfeitas**;
  2. **Permissão e governança de dados do projeto** (*allowlist* configurada pelo usuário definindo quais provedores podem receber código daquele repositório + trava **1 único escritor por worktree**, permitindo múltiplos leitores `readonly`);
  3. **Cobertura da assinatura e folga de cota** (`allow_additional_billing=false`, sem `Fable` no Pro, sem overages);
  4. **Adequação do modelo/sessão à classe de risco** (revisão independente **sempre** abre nova sessão, mesmo com cache quente);
  5. **Afinidade de cache como critério final de desempate** (limiares de contexto/TTL calibrados empiricamente após a M0, e estimativas de Codex/Antigravity explicitamente marcadas como `estimated_heuristic`).

### 4.5. Integração dos Chatbots das 3 Assinaturas (*Prompt Lab* — Limite Técnico/Legal Respeitado)

> [!WARNING]
> **O que NÃO é viável de forma confiável ou legítima:** embutir `chatgpt.com`, `claude.ai` e `gemini.google.com` dentro de `<iframe>` ou WebViews com injeção/captura de sessão. Além de `X-Frame-Options`/CSP, Google OAuth bloqueia login em WebViews embarcadas, Cloudflare Turnstile bloqueia wrappers de `claude.ai`/`chatgpt.com` e o scraping/captura de sessões web viola os Termos de Uso dos 3 fornecedores.

**Solução Híbrida 100% Viável, Legítima e Amigável (2 modos complementares na aba *Prompt Lab*):**
1. **Modo Integrado Nativo (*Prompt Refiner via CLIs Oficiais Read-Only* — ⭐ Principal):** conversa interativa dentro do próprio app com **Claude (`claude -p --restricted` / read-only)**, **Antigravity (`agy -p --sandbox` / `agy acp` read-only)** ou **Codex (`codex app-server` read-only)** usando perfis econômicos (`N1` / `Haiku 5.5` / `Hydrogen low` / `Terra low`) — com opção de enxergar a Spec/árvore do projeto sem poder editar nada. Traz botão de 1 clique **"Promover para Prompt/Spec no Dispatcher"**, zero bloqueio Cloudflare/OAuth e tokens contabilizados no Ledger. *(Nota: para OpenAI, existe ainda o caminho opcional do SIWC Open-Source DevKit via Responses API se no futuro desejar chat sem spawn de `codex`.)*
2. **Modo *Official Chat Bridge* (0 risco, 0 cota de CLI):** botão **"Copiar Contexto Sanitizado & Abrir no Chat Oficial"** que prepara um resumo seguro (sem segredos) no clipboard e abre o navegador padrão ou app desktop oficial do ChatGPT/Claude/Gemini escolhido pelo usuário, mais botão **"Colar Prompt Elaborado no Dispatcher"** no retorno.

### 4.6. Chat Central *Zero-Cota* & Relatórios Determinísticos Pós-Tarefa

- **Chat Central (foco na Camada 0 primeiro):** responde instantaneamente (0 tokens) via SQLite + Spec + Git sobre última tarefa, fase atual, erros recentes, cotas e pendências. **"O que falta?"** exibe sempre as pendências registradas na Spec, o **horário da atualização** e a **evidência verificada** que marcou cada item como concluído (impedindo checklists verdes sem teste). Consulta `N1` somente-leitura via acionamento explícito do usuário. A *Camada 1 (micro-IA local externa via Ollama/LM Studio)* fica **adiada** até medirmos quais perguntas recorrentes os comandos/cards determinísticos realmente deixam sem resposta.
- **Relatório Determinístico Pós-Tarefa (`verify-bundle` antecipado + `report.build`):**
  - Roda `verify-bundle` (typecheck, lint, testes escopados) **vinculado ao SHA e ao estado real do worktree efetivamente testado**;
  - Captura automaticamente: arquivos alterados, **arquivos novos não rastreados (`untracked`)**, alterações pré-existentes à tarefa, **testes pulados (`skipped`) ou interrompidos**, símbolos AST modificados e tokens normalizados por agente/modelo;
  - Combina com o resumo do agente (**120 tokens como alvo de concisão**, permitindo espaço adicional sempre que houver limitação, risco ou trade-off relevante para a decisão de merge!).

---

## 5. Telemetria Exata: Tokens, Cotas e Prevenção de Duplicação

1. **Aritmética de Tokens por Tipo de Evento (Regra Anti-Duplicação):**
   - **Codex (`codex app-server`):** `thread/tokenUsage/updated` vinculado a `(threadId, turnId)` com `last` e `total`, mais `credit_equivalent` pela tabela OpenAI × multiplicador de velocidade. Conferir soma de `cachedInputTokens` e `reasoningOutputTokens` na M0.1.
   - **Antigravity (`agy -p stream-json` / `json`):** em sessões multi-turno, `result.usage` é **acumulado** → o adaptador calcula sempre o incremento `delta(t) = result[t] - result[t-1]`. Como `step_update` e `result` mostraram relações diferentes entre `input_tokens` e `cache_read_tokens` na doc oficial, a M0.2 valida a fórmula exata para **turno único, multi-turno e sessão retomada (`--conversation`)** e testa se `agy acp` emite `usage_update`.
   - **Claude Code (`claude -p stream-json --verbose`):** `SDKResultMessage.usage` + **`modelUsage`** (quebrado por modelo/subagente). `input_tokens` exclui cache (`total_in = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`); `output_tokens` inclui thinking.
2. **Cotas da Conta (3 Estados Explícitos: `observado | indisponível | não se aplica`):**
   - **Codex:** `account/rateLimits/read` + push `account/rateLimits/updated` (`Plus`: 5h + semanal; `Pro`: semanal, com 5h = `não se aplica`).
   - **Antigravity:** `agy -p "/usage"` em processo separado (capturar formato real — estruturado vs. texto — na M0.2; TTL ≥ 5 min; buckets Gemini vs. Claude+GPT; Free/Plus com 5h = `não se aplica`).
   - **Claude Code:** `/usage` via `claude auth login` nativo (**proibido `setup-token`**, que omite `user:profile`) tentando `SDKUsageReport` (experimental, TTL ≥ 5–10 min pelo rate limit próprio da Anthropic) + `rate_limit_event` no `stream-json` + coletor passivo `statusLine` em sessões interativas/PTY (`five_hour` e `seven_day`; Ultra com 5h = `não se aplica`). Falhas exibem **última leitura válida + timestamp + motivo**.

---

## 6. Priorização Consolidada das 17 Ideias e Extensões

| Faixa | Itens | Diretriz de Engenharia |
|---|---|---|
| **1. Antecipar (Núcleo + v0.1/v0.2)** | **Script Registry / N0** · **Pré-voo curto (#1)** · **`verify-bundle` vinculado ao SHA (#3)** · **Relatório determinístico (#7)** · **Filtro de saída na borda estilo RTK (#8)** *(preservando erro original + ponteiro p/ log bruto)* · **Precision Mode (#12)** · **Handoff Capsule com SHA, testes pendentes e hipóteses descartadas (#14)** · **Chat Central Camada 0 (#16)** · **Routing Studio 0-tokens** · **Explorador Agent-Aware read-only** · **Smart Prompt Dispatcher** · **Prompt Lab (read-only + bridge)** | Geram valor imediato mesmo com 1 único provedor, reduzem retrabalho sem risco de quebrar Prompt Cache e sustentam a demo pública. |
| **2. Experimentar após Baseline Real** | **Escalonamento de esforço (#2)** · **Roteamento térmico por cache (#5)** · **Multiplexador MCP (#9)** · **Slicer AST/LSP + CodeGraph (#10)** *(ativar quando houver custo de exploração observado, sem corte arbitrário de 30 arquivos)* · **Auditor de contexto (#11)** *(declarando o que o harness injeta de forma opaca)* · **Radar térmico (#13)** · **Mapa do repositório (#15)** · **Compactação em fronteira (#17)** · **Chat Camada 1 (micro-IA local)** | Só viram padrão quando experimento pareado demonstrar redução real no custo total até o aceite (sem queda de qualidade). |
| **3. Adiar Automação** | ***Auto-Rewind* (#4)** · ***Expiring 5h Harvester* (#6)** | Em falhas repetidas, **interromper e registrar impasse automaticamente** (rewind apenas manual/assistido via Git, pois checkpoints do Claude Code não revertem efeitos de Bash). Janela expirando fica apenas como **aviso passivo opcional** (continua consumindo cota semanal e tempo humano de revisão). |

*Extensões descartadas ou restritas:* **Proxy/Auto do Caveman descartados**; **Self Learning apenas em modo proposta** promovida para script/`paths:`/skill sob demanda; **AI Memory apenas para Handoffs e ADRs** ligados ao código; **Hooks apenas para observação** (*fail-open*; gates e bloqueios de escrita/merge/cobrança ficam sempre no componente autorizador do `harness-core`).

---

## 7. Roadmap Convergente (M0 → v0.3) e Métricas Reais de Leveza

| Fase | Entregas Objetivas | Critério de Saída (DoD) |
|---|---|---|
| **M0 — Contratos no Windows (`C:\hs-poc\`)** | Homologação real dos 3 CLIs (`codex` standalone estável, `agy`, `claude`) com captura de fixtures anonimizadas: execução normal, multi-turno, retomada, interrupção, cota ausente, evento repetido, formato real de `/usage`, aritmética de tokens por tipo de evento e teste negativo de bloqueio de cobrança extra sem gerar gasto real. | **Replay offline** das amostras reproduz 100% dos mesmos totais; relatório de capacidades com versão, fonte e limitações por modalidade (`ACP` vs `headless` vs `app-server`). |
| **v0.1 — Cotas, Evidências, Explorador & Chat Zero-Cota** | App Desktop Tauri v2 (`downloadBootstrapper`, menu moderno) + `harness-core` + SQLite WAL: painel de assinaturas com **3 estados** + horário da leitura; **Chat Central Camada 0**; **Explorador Agent-Aware read-only** (Mudanças/Mapa/Árvore Rust + Diff/Markdown); **`verify-bundle` + Relatório Determinístico**; **Routing Studio v0** (edição de política 0-tokens). | Usuário responde *"quanto tenho disponível?"*, *"o que mudou?"*, *"o que foi validado?"* e *"o que falta na Spec?"* sem abrir 3 ferramentas nem gastar tokens. |
| **v0.2 — *Prompt Dispatcher*, *Prompt Lab* & Handoff Multiassinatura *(1º Marco Público Build in Public)*** | **Smart Prompt Dispatcher** com insights em tempo real; **Prompt Lab** (read-only nos 3 CLIs + bridge oficial); **ponte `harness-bridge` MCP** (≤450 tokens, anti-ciclo, allowlist por projeto) + **Handoff Capsule** entre 2+ provedores inicialmente em leitura/revisão; filtro de saída na borda (estilo RTK). | **Demo pública reproduzível:** uma tarefa sai do 1º harness, recebe revisão independente em um 2º sem reconstruir a investigação e sem duplicar tokens no registro, encerrando com relatório conferível contra Git e testes. |
| **v0.3 — Escrita em Worktrees, Orquestrador Multiassinatura & Roteamento Dinâmico** | Execução com escrita em `git worktree` (**1 escritor por worktree**), cartões de aprovação unificados (`codex` server requests, `agy acp`, `claude --permission-prompt-tool`), **Orquestrador configurável** com propagação automática de mudanças de roteamento (0 tokens via MCP + delta append-only), e liberação de afinidade de cache onde o benchmark mostrar ganho real. | Melhora comprovada no consumo total até o aceite (qualidade e tempo de revisão acompanhados) e bloqueio efetivo de rotas sem cobertura contratual/billing. |

**Orçamento mensurável de leveza e desempenho (Windows 11 — Tauri v2):**
- Empacotamento com `downloadBootstrapper` (`0 MB` extra de WebView2; não embutir `offlineInstaller` de ~127 MB);
- Medir e publicar a cada release: **(1)** tamanho do instalador, **(2)** download total em máquina limpa, **(3)** RAM da **árvore completa de processos** (Tauri + WebView2 + `harness-core` + CLIs ativos), e **(4)** tempo até o primeiro dado útil (*cold start*).

---

## 8. Briefing para o Próximo Modelo Montar o Plano Executável

Use este dossiê v3 como especificação congelada para gerar um **Plano de Implementação Incremental**, respeitando rigorosamente a ordem **M0 → v0.1 → v0.2 → v0.3** (sem pular o Gate M0) e entregando:

1. **Estrutura do Monorepo Open Source:** organização limpa separando `packages/core` (`harness-core` daemon TS/Node + SQLite WAL + adaptadores + `harness-bridge` MCP), `packages/scripts` (`verify-bundle`, `report.build`, `routing.apply`, filtro de saída), `apps/desktop` (Tauri v2 + React/TS + busca Rust `ignore`), `apps/cli` (`hs`) e `fixtures/` (amostras anonimizadas da M0 para testes de contrato).
2. **Esquema SQLite e Contratos TypeScript Finais:** tabelas `projects` (com `allowed_providers`), `routing_policies` (versionadas), `price_tables` (versionadas por data/contexto/operação), `tasks`, `worktree_locks` (single-writer), `runs`, `token_ledger` (com delta por turno e `raw_ref`), `quota_snapshots` (3 estados), `verification_runs` (vinculados ao SHA/worktree) e `handoffs`.
3. **Roteiro Executável da POC M0 no Windows (`C:\hs-poc\`):** passo a passo com scripts exatos de coleta, testes positivos/negativos (incluindo aritmética Antigravity multi-turno, bloqueio Fable/Overages/Créditos, `SDKUsageReport`/`statusLine` e `codex app-server`), critérios objetivos de aprovação e plano de contingência por capacidade ausente.
4. **Quebra de Tarefas Executáveis para v0.1, v0.2 e v0.3:** marcos pequenos com arquivos a criar, dependências, critérios de aceite testáveis e benchmarks de leveza/consumo.

---

## 9. Fontes Primárias Verificadas (01–03/12/2026)

- **Google Antigravity:** `antigravity.google/terms` (Cláusula 6, 01/12/2026) · `/docs/faq` · `/docs/models` · `/docs/plans` · `/docs/cli/headless` · `/docs/ide/extensions/acp` · `/docs/cli/commands/usage` · `/docs/cli/commands/effort` · `/docs/learn/context-and-tokens`
- **Anthropic Claude Code:** `code.claude.com/docs/en/legal-and-compliance` · `/model-config` · `/prompt-caching` · `/statusline` · `/costs` · `/checkpointing` · `/headless` · `/cli-reference` · `/agent-sdk/typescript` · `platform.claude.com/docs/en/about-claude/pricing`
- **OpenAI Codex:** `learn.chatgpt.com/docs/app-server` · `/docs/models` · `/docs/pricing` · `developers.openai.com/siwc/quickstart` · `developers.openai.com/api/docs/models/gpt-6.2-astra`
- **Tauri v2:** `v2.tauri.app/distribute/windows-installer/`

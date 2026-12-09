# Harness Studio — Plano de Implementação v3

> **Status:** aprovado pelo PO no Gate visual de 2026-12-07, com os ajustes da §2.1 · **Data:** 2026-12-07 · **Branch base:** `v0.1/mvp` @ `73b5154` · **Branch de trabalho:** `v0.1-r/workspace`
> **Substitui:** a partir da v0.1-R, o [Plano v2](Harness-Studio-Plano-de-Implementacao-v2.md), que fica preservado como histórico. As tarefas 0.x, M0.x e 1.1–1.17 do plano v2 continuam válidas como registro do que foi entregue.
> **Base:** [Diagnóstico v0.1](../diagnostico/v0.1-diagnostico-funcional.md) · [Visão e Requisitos v4](../spec/Harness-Studio-Visao-e-Requisitos-v4.md) · [Arquitetura do Workspace v4](../spec/Harness-Studio-Arquitetura-Workspace-v4.md) · ADR-0014 a 0023.

> **Extensões solicitadas em 2026-12-09:** [Decisões consolidadas do PO](Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md): continuidade entre harnesses, registro de plano/etapas, contexto mínimo suficiente, gestão de armazenamento/memória/retenção, recomendação de modelos, custos/catálogo atualizáveis e login guiado. O [brief de continuidade](Continuidade-por-Cota-brief-2026-12-09.md) detalha seus invariantes. A [política de recursos e retenção](Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) registra o inventário original, proteção de referências e gestão por projeto/tarefa. Registradas para planejamento integrado por Neon xhigh; não alteram os critérios vigentes da Fase R nem habilitam despacho real. [Handoff atual](../handoff/NEXT_SESSION_HANDOFF.md).

## 0. Regras que continuam valendo

1. **SDD + TDD:** cada tarefa começa com testes que falham e termina com evidência (saída dos testes, capturas, medições).
2. **Commits separados** por tarefa, mensagens convencionais, sem merge em `main`, sem tag e sem publicação sem autorização do PO.
3. **Preservar:** contratos de `@hs/protocol`, os 444 testes Vitest e 35 Rust existentes, fixtures da M0, banco e migrations, guard de cobrança, atestados e remoção de chaves de API.
4. **Ressalvas do Gate M0** (modelo efetivo, leituras sem turno comprovadas, cobertura indeterminada = falha fechada) e **Gates de escrita autônoma** (v0.3) continuam obrigatórios.
5. **Nenhuma tarefa abre turno de modelo** em testes automatizados. Leituras reais de CLI só sob `HS_E2E_REAL_CLI=1`.
6. **Tamanhos:** **P** ≤ 3 h · **M** 3–8 h · **G** 8–16 h de trabalho de agente, mais revisão. Estimativa exploratória.

## 1. Estratégia de migração

A reformulação **não reescreve** o app. Ela troca a casca (navegação, layout e tema) e corrige a cadeia funcional, reaproveitando os componentes.

| Componente atual | Destino na v4 | Esforço |
|---|---|---|
| `App.tsx` (`switch` de `activeView`) | `WorkspaceShell` (ADR-0014) | Reescrever |
| `store/ui.ts` (`activeView`) | Store de layout por fatias | Reescrever, mantendo `theme`, `locale` e `active_project_id` |
| `ExplorerView` → `ChangesMode`, `MapMode`, `TreeMode`, Quick Open | Barra lateral do Explorer | Mover + tokens |
| `FileViewer` (CodeMirror somente leitura) | Aba `file` editável (ADR-0017) | Adaptar |
| `DiffViewer` (`@codemirror/merge`) | Aba `diff` | Tokens |
| `MarkdownView`, `MermaidBlock` | Aba `report` | Tokens + tema Mermaid |
| `QuotaCard`, `formatQuota` (3 estados) | Radar (barra lateral, aba e barra de status) | Tokens; a lógica de estados é mantida |
| `MatrixEditor` (lógica de validação) | Routing Studio, matriz papel × classe | Estender para o schema v2 |
| `AnswerCard`, Chat L0 | Dispatcher, modo Zero-Cota | Tokens |
| `CommandPalette` (`cmdk`) | Paleta global da barra superior | Novos comandos |
| `SettingsModal` | Atividade Configurações | Mover; itens futuros rotulados |
| `OverviewView` | Removida; o conteúdo vai para a barra de status e o Radar | Remover depois de migrar `perf.mark` |

**Codemod de cores:** um script (em `scripts/`, não versionado no app) mapeia `slate-950 → ground`, `slate-900 → surface`, `slate-800 → line`, `slate-100 → fg`, `slate-400 → muted`… e gera um relatório. Cada arquivo alterado é revisado à mão. O teste de guarda (ADR-0015) entra **antes** do codemod, com a lista de exceções esvaziada ao final.

**Ordem:** primeiro a fundação (tokens e layout), depois a casca com os componentes atuais movidos, depois as correções funcionais e, por fim, os recursos novos de UI. O app continua compilando e passando nos testes a cada commit.

## 2. Fase R — v0.1-R (correção e reformulação)

**Objetivo:** entregar o workspace aprovado pelo PO com projetos, Explorer, editor, tema e Radar funcionando de verdade no app empacotado. O Dispatcher ganha os 3 modos, com envio real só no Zero-Cota, e o Agent Dock ganha a estrutura. O envio nos modos Direto e Orquestrador fica rotulado "chega na v0.2".

**Pré-requisito:** cumprido. Direção Midnight aprovada (com Midnight Violet, Neon Abyss e Ice), registrada em `DESIGN.md` e na ADR-0015.

| Task | Título | Tam. | Depende de | Testes de aceite (resumo) |
|---|---|---|---|---|
| **R.0** | Tokens semânticos, 3 temas × 2 modos (Ice `#F3F3F3`), tipografia empacotada, CodeMirror/Mermaid, teste de guarda | M | aprovação visual | Guarda de classes cruas; contraste AA dos pares; tema aplicado antes do paint; troca sem recriar o editor |
| **R.1** | Motor de layout: store por fatias, divisores, persistência por projeto, reparentamento do Dispatcher | G | R.0 | Limites; persistência; o Dispatcher mantém a mesma instância ao mover (teste de componente); troca de projeto isola o layout |
| **R.2** | Barra superior + ciclo de projetos (plugins `dialog` e `opener`, `projects.add` na UI, migration 002, recentes, erros tipados, sem Git) | M | R.1 | Integração: espaços e acentos, sem permissão, já cadastrado, sem Git; E2E do fluxo (R.12) |
| **R.3** | Explorer na barra lateral + editor com abas (mover `ChangesMode`, `MapMode`, `TreeMode`; abas tipadas; busca; ir para linha) | G | R.1, R.2 | Abas não reiniciam ao trocar; teto de 8 montadas; filtro com acento |
| **R.4** | Contrato de edição manual `fs_write_file` + sujo, `Ctrl+S`, conflito e watcher | M | R.3 | Rust: travessia, *junction*, ADS, nomes reservados, 2 MiB, atomicidade, `E_CONFLICT`; UI: confirmação ao fechar sujo |
| **R.5** | Radar: raiz de composição do `QuotaScheduler` em `main.ts` com leitores reais; `quota.refresh` falha alto; validação real sem turno | M | — (paralela) | Integração com a raiz real e leitores de fixture; `E_SCHEDULER_UNAVAILABLE`; guarda contra abrir turno; validação manual com `HS_E2E_REAL_CLI=1` |
| **R.6** | Dispatcher: compositor com 3 modos, seletor de harness, modelo e esforço; `dispatch.options` e `dispatch.preview` (0 tokens) | G | R.1, R.8 (função `decideRoute`) | Trocar de modo ou alvo não dispara envio; opções com disponibilidade e motivo; `preview` p95 < 100 ms; Zero-Cota preservado |
| **R.7** | Agent Dock (estrutura): painéis, divisores, recolher, maximizar, reordenar e lista de sessões; estado vazio honesto | M | R.1 | Persistência; 4ª sessão substitui a mais antiga visível (com sessões de fixture); fechar ≠ interromper |
| **R.8** | Routing Studio v1: schema v2 + migração v1→v2, matriz papel × classe, orçamento, revisão, invariantes com cadeado, simulador (`decideRoute`), histórico | G | R.1 | Migração idempotente com backup; invariantes não afrouxáveis; o simulador e o motor usam a mesma função |
| **R.9** | Radar na UI: barra lateral, aba detalhada e barra de status; nunca 0% sem dado | P | R.5, R.1 | Os 3 estados; "sem leitura" ≠ 0% |
| **R.10** | Barra de status e persistência global (prefs, rascunhos, abas) | P | R.1 | Reinício restaura tudo |
| **R.11** | Auditoria de UI: inventário de controles, rótulos "Indisponível nesta fase", `perf.mark` uma vez só, "Abrir no VS Code" | M | R.2–R.10 | Planilha de auditoria; `first-useful-data` emitido uma vez após a 1ª cota observada |
| **R.12** | E2E empacotado (`tauri-driver`) com os cenários do Gate | G | R.2–R.11 | Suíte verde no binário de release com `HS_DATA_DIR` temporário |
| **R.14** | Fundação de i18n (pt-BR, en, es): catálogos tipados, `t/plural/fmt`, seletor em Configurações, teste de paridade, guarda de texto literal, Zero-Cota nos 3 idiomas | M | R.1 | Paridade 100%; troca imediata e persistida; as 4 perguntas do Gate nos 3 idiomas |
| **R.15** | Contratos para as próximas fases: `insights.*` com estado por métrica (ADR-0023), `SessionWarmth` e `sessions.resumeCandidates` (ADR-0021), `sessions.*` (ADR-0018); UI com "Indisponível nesta fase" | M | R.1, R.5 | Schemas Zod com testes; nenhuma métrica simulada no app |
| **R.13** | Revisão visual independente (1280×720, 1440×900, 1920×1080; claro e escuro) + nova medição de leveza + relatório + **Gate v0.1-R** | M | R.12 | Relatório de QA-02 com Snap, F11, mouse, teclado e estados de erro. RAM privada ≤ meta aprovada e tempo real até a primeira cota observada |

### 2.1 Ajustes do Gate visual e ordem de execução

Prioridade definida pelo PO (2026-12-07), aplicada à ordem das tarefas:

1. Inicialização confiável do core → R.5 (raiz de composição) e diagnóstico D-02/D-05.
2. Cadastro e abertura real de projetos → R.2.
3. Explorer funcional → R.3.
4. Leitura real das cotas dos 3 provedores sem turno → R.5 + R.9.
5. Persistência de configurações, temas, idioma e layout → R.0, R.10, R.14.
6. Editor e Dispatcher encaixável → R.1, R.4, R.6.
7. Chat Zero-Cota funcional → R.6 (modo Zero-Cota) + R.14.
8. Integração dos componentes do workspace → R.1, R.7, R.11.
9. Contratos de Insights, Warm Chats e sessões → R.15.

Recursos que dependem da v0.2/v0.3 (envio Direto/Orquestrador, sessões reais, temperatura de cache, custo e economia) ficam visíveis e rotulados "Indisponível nesta fase · vX.Y", sem simular funcionamento.

O fechamento visual da Fase R separa três incrementos com evidência no pacote: barra superior unificada (WS-01), preferência e flyout de layout (WS-11) e as três posições do Dispatcher (WS-05/06). A unificação depende da comprovação dos comportamentos nativos no Windows 11. A direção aprovada está em [DESIGN.md](../../DESIGN.md).

### 2.2 Rastreabilidade (requisito → tarefa)

| Requisitos | Tarefa |
|---|---|
| DS-01..08 | R.0 |
| WS-03..07, WS-09, WS-10 | R.1, R.7, R.10 |
| WS-01, WS-02, WS-08, PJ-* | R.2, R.10 |
| ED-* | R.3, R.4 |
| QR-01..04 | R.5 |
| QR-05..09 | R.9 (UI), R.15 (contratos) |
| QR-10, WC-01, WC-03, WC-08 | R.15 |
| DP-* | R.6 |
| RT-* | R.8 |
| I18N-* | R.14 (+ cada tarefa de UI usa os catálogos) |
| UX-*, QA-* | R.11, R.12, R.13 |
| WC-02, WC-04, WC-05 | T2.3 (v0.2) |
| WC-06 | T3.6 (v0.3) |
| WC-07 | todas (teste de guarda) |

**Caminho crítico:** R.0 → R.1 → R.3 → R.4 → R.11 → R.12 → R.13. R.5 pode correr em paralelo desde o início, e R.8 em paralelo com R.2 e R.3.

**Estimativa:** 2 P + 9 M + 5 G (com R.14 e R.15) ≈ 65–140 h de trabalho de agente, mais a revisão do PO. Em ritmo de sessões diárias, isso dá de **3 a 5 semanas**.

**Gate v0.1-R** (os critérios de aceite completos estão na matriz da Visão v4 §3):
- O PO abre uma pasta pela interface, navega, edita e salva.
- O tema claro e o escuro funcionam em todas as visões.
- O Radar mostra cota real de pelo menos um provedor, ou erro explícito.
- O Dispatcher encaixa e restaura sem perder estado.
- O E2E empacotado e a revisão visual passam.

## 3. v0.2 atualizada — sessões reais, despacho e Orquestrador copiloto

O plano v2 continua a base. Mudanças:

| Task v2 | O que muda na v3 |
|---|---|
| T2.1 Gemini Dock | Sem mudança de escopo; o item de Configurações deixa de ser rótulo "indisponível" |
| T2.2 Contexto sanitizado + inbox | Sem mudança; a inbox aparece na barra lateral do Dispatcher |
| **T2.3** Motor de runs + "Sessões" | Passa a criar **`sessions`** (ADR-0018, migration 003) e emitir `session.event` normalizado; a visão "Sessões" vira a **atividade Sessões + Agent Dock ao vivo** |
| T2.4–T2.6 Adaptadores | Mapear cada protocolo para os 10 tipos de evento; `model.effective` obrigatório quando o harness informa |
| T2.7 Pré-voo e filtro | Sem mudança |
| **T2.8** Smart Dispatcher | Vira **envio real do modo Direto** (`dispatch.send`), sem troca silenciosa e com `E_TARGET_UNAVAILABLE` |
| T2.9 Prompt Lab | Sem mudança; a atividade sai do rótulo "indisponível" |
| **T2.10** `harness-bridge` MCP | Inclui `hs_delegate_peer` chamando `decideRoute()` (ADR-0019) |
| **T2.10b (nova)** | **Orquestrador copiloto somente leitura:** plano de delegação visível, só delegações de leitura, análise e revisão, cada uma aprovada individualmente pelo usuário. *Antecipa da v0.3 a parte de leitura da T3.4. Proposta, a confirmar pelo PO.* (G) |
| T2.11 Demo + Gate v0.2 | O Gate inclui o E2E empacotado com sessões de fixture e uma sessão real somente leitura autorizada |

## 4. v0.3 atualizada — escrita, semi-autônomo e PTY

| Task v2 | O que muda na v3 |
|---|---|
| T3.1 Worktrees + lock | Sem mudança; aplica `writes.*` do schema v2 |
| T3.2 Aprovações unificadas | O cartão de aprovação vive no painel da sessão (Agent Dock) e na atividade Sessões |
| T3.3 Propagação de política | Sem mudança; usa `policy_version` do schema v2 |
| **T3.4** Orquestrador | Restante da T3.4: delegações com escrita (sempre com aprovação) e modo `semi_autonomous` dentro do orçamento |
| T3.5 Impasse + rewind | Sem mudança |
| T3.6 Radar de cache | **Mantida e detalhada na ADR-0021 (Warm Chats).** Calibração empírica, desempate por cache ativável por projeto e simulador do Routing Studio. Sem keep-alive. Antecipações: contratos na R.15 e superfícies na v0.2 (T2.3) |
| **T3.7** Cockpit + PTY | Vira a aba **Terminal** do painel inferior (xterm.js + `portable-pty`); o Cockpit como visão separada deixa de existir |
| T3.8 Release + benchmark | Sem mudança |

## 5. Dependências externas

| Dependência | Onde | Risco |
|---|---|---|
| `tauri-plugin-dialog`, `tauri-plugin-opener` (oficiais) | R.2, R.11 | Baixo; revisar capabilities |
| `tauri-driver` + `msedgedriver` compatível com o WebView2 instalado | R.12 | Médio: versões precisam casar; o pipeline fixa a versão |
| CLIs reais autenticados (Codex, Claude, Antigravity) | R.5 (validação manual) | Médio: leituras sem turno dependem do comportamento atual dos CLIs; nunca atualizar CLIs sem autorização |
| `@fontsource-variable` Space Grotesk, Inter Tight, JetBrains Mono (OFL) | R.0 | Baixo: WOFF2 locais no bundle, sem CDN |

## 6. Riscos

| # | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| 1 | Codemod de 556 classes introduz regressões visuais | Alta | Médio | Teste de guarda + revisão visual por visão + commits pequenos |
| 2 | Reparentamento do Dispatcher quebra foco ou rolagem em casos raros | Média | Médio | Já validado no protótipo; teste de componente + E2E |
| 3 | Leituras reais de cota mudam de formato numa versão nova dos CLIs | Média | Alto | Estados "erro com motivo" e "última leitura válida"; fixtures por versão; sem atualizar CLIs no meio da fase |
| 4 | `fs_write_file` abre falha de segurança | Baixa | Alto | Mesma validação de leitura + testes de ataque + revisão de segurança dedicada |
| 5 | E2E no Windows instável | Média | Médio | `HS_DATA_DIR` isolado, esperas explícitas, *retries* só em infraestrutura, nunca em asserções |
| 6 | Escopo da Fase R cresce com pedidos visuais | Alta | Médio | Gate com matriz fechada; novos pedidos vão para o backlog com fase |
| 7 | Barra de título própria quebra o Snap Layouts | — | — | Manter a barra nativa até comprovar os comportamentos de WS-01 no pacote (ADR-0014) |
| 8 | RAM sobe com abas montadas e Agent Dock | Média | Médio | Teto de 8 abas, 3 painéis, `import()` sob demanda, nova medição no Gate |
| 9 | Migração `routing.yaml` v1→v2 perde intenção do usuário | Baixa | Médio | Backup `routing.v1.bak.yaml`, migração idempotente, diff mostrado antes de aplicar |

### 6.1 Evidência de acoplamento (Archify Code Analysis, 2026-12-07)

Análise estática TypeScript de 147 arquivos de `apps/` e `packages/`. Ficaram de fora skills, protótipo, bundles e testes; a configuração está em `docs/architecture/code-analysis.config.json`. O relatório fica em `docs/architecture/code-analysis/analysis/repo.analysis.html`.

- **0 ciclos de import** e **0 violações** das 3 regras de camada (`protocol` não depende de nada; a UI não importa `core` nem `cli`; o `core` não importa clientes). A reformulação pode trocar a UI sem tocar no core.
- **`packages/protocol/src` é o núcleo compartilhado** (82% dos módulos dependem dele). As mudanças de contrato da Fase R (`dispatch.*`, `sessions.*`, routing v2) precisam ser aditivas e versionadas.
- **Pontos quentes que a Fase R toca:**
  - `DesktopShell` em `App.tsx` (complexidade 28) e `ExplorerView.tsx` (56, 546 linhas): substituídos pela R.1 e pela R.3.
  - `startServer` em `rpc/server.ts` (394 linhas): a raiz de composição da R.5 deve entrar em `main.ts`, não aqui.
  - `checkCoverage` no guard (44): não alterar na Fase R.
- **Importações profundas** (`core/src/git`, `proc`, `db` e `apps/desktop/src/lib` sem arquivo de entrada) são sinal informativo, não defeito. Não fazem parte do escopo da Fase R.

## 7. Próximos passos depois da aprovação

1. O PO escolhe a direção visual (A, B, C ou combinação) e aprova ou ajusta esta arquitetura e as ADRs 0014–0020.
2. Gravar `PRODUCT.md` e `DESIGN.md` com a direção escolhida e mudar as ADRs aprovadas para "Aprovada".
3. Abrir a branch `v0.1-r/workspace` a partir de `v0.1/mvp` e executar a Fase R em ordem, com SDD/TDD e commits por tarefa.

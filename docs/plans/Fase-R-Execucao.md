# Fase R — Plano de execução (v0.1-R)

> **Status:** em execução · **Data:** 2026-12-07 · **Branch:** `v0.1-r/workspace` (base `v0.1/mvp` @ `73b5154`)
> **Spec (autoridade):** [Visão e Requisitos v4](../spec/Harness-Studio-Visao-e-Requisitos-v4.md) · [Arquitetura do Workspace v4](../spec/Harness-Studio-Arquitetura-Workspace-v4.md) · ADR-0014 a 0023 · [DESIGN.md](../../DESIGN.md)
> **Plano de origem:** [Plano v3 §2](Harness-Studio-Plano-de-Implementacao-v3.md) (R.0–R.15). Este arquivo detalha a execução na ordem de prioridade do PO.
> **Referência visual navegável:** `prototypes/workspace-studio` (React, mesma stack). Ela é **referência**, não código a importar: os dados simulados do protótipo nunca entram no app.

## Global Constraints

Valem para todas as tarefas e para toda revisão.

1. **Sem turnos de modelo.** Nenhum teste, script ou código de inicialização pode abrir turno de modelo (`claude -p`, `codex exec`, `agy chat`, prompts, etc.). Leituras de cota usam apenas comandos de leitura sem turno (já existentes nos leitores da M0). Testes com CLI real só sob `HS_E2E_REAL_CLI=1`. Nada de keep-alive, pré-aquecimento ou ping de cache (ADR-0021 §5).
2. **Guard de cobrança e segurança preservados:** `allow_additional_billing=false` por padrão; remoção de variáveis `*_API_KEY` do ambiente do core continua; atestados continuam; nada de enfraquecer validação de caminho.
3. **Nenhum dado simulado no app.** Métrica sem fonte = estado `unavailable` com motivo e fase ("Indisponível nesta fase · v0.2"). Ausência de dado nunca é exibida como 0 ou 0%.
4. **Contratos existentes preservados:** schemas de `@hs/protocol` só ganham campos opcionais ou métodos novos; migrations novas são aditivas (`002_*`), nunca editam `001`.
5. **i18n (ADR-0022):** todo texto de UI novo vem do catálogo (`en`, `pt-BR`, `es`). Não traduzir código, identificadores, nomes de modelos/harnesses, comandos, caminhos nem mensagens de agentes/CLIs. Erros do core trafegam como código + parâmetros.
6. **Tokens (ADR-0015):** componentes novos ou migrados usam só tokens semânticos (`bg-surface`, `text-muted`, `border-line`, `var(--accent)`…). Nenhuma classe de paleta crua do Tailwind (`slate-*`, `indigo-*`, `zinc-*`, `gray-*`, `neutral-*`, `emerald-*`…) em `apps/desktop/src` fora da lista de exceções do teste de guarda.
7. **Temas:** `midnight` (padrão), `violet`, `neon`, cada um com modo `dark` ou `light` (Ice `#F3F3F3`), mais `system` para o modo. Valores exatos em `DESIGN.md` e em `prototypes/workspace-studio/src/styles.css`.
8. **Tipografia:** Space Grotesk (marca, títulos, abas, rótulos de destaque), Inter Tight (UI), JetBrains Mono (editor, código, métricas), via `@fontsource-variable/*` empacotado. Sem CDN.
9. **Limiares (ADR-0023 §6):** contexto 60/80/90%; cota 40/20% de disponibilidade. Um único módulo compartilhado (`@hs/protocol`), não números soltos.
10. **TDD:** cada tarefa começa por testes que falham. Commits convencionais por tarefa, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem merge, tag, push ou publicação.
11. **Arquivos do usuário intocáveis:** não adicionar ao Git, remover nem sobrescrever `.agent/`, `.agents/`, `.claude/`, `.codex/`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `skills-lock.json`. Nunca usar `git add -A` ou `git add .`; adicionar arquivos pelo caminho.
12. **Verificação mínima por tarefa:** `pnpm typecheck` verde; os testes do(s) pacote(s) tocado(s) verdes (`npx vitest run <pasta>`); `cargo test` e `cargo clippy -- -D warnings` em `apps/desktop/src-tauri` quando Rust for tocado. Linha de base: 439/444 com 5 testes que só estouram o timeout de 5 s sob carga (`scripts-registry/runner.test.ts` ×4, `verify/rpc.test.ts` ×1).
13. **Variável de dados:** o diretório de dados é `HARNESS_STUDIO_DATA_DIR` (pipe: `HARNESS_STUDIO_PIPE`). Documentos que dizem `HS_DATA_DIR` estão errados; o código é a referência.
14. **Recursos de fases futuras** ficam visíveis e rotulados "Indisponível nesta fase · v0.2/v0.3", desabilitados, nunca simulados.

---

### Task 1: Raiz de composição do core e inicialização confiável

**Origem:** R.5 (parte core), diagnóstico D-04/D-05; prioridade PO 1 e 4.

**Objetivo:** o core sobe de forma previsível, com o `QuotaScheduler` real ligado aos 3 leitores, e falhas aparecem com motivo.

**Arquivos:**
- `packages/core/src/main.ts`, novo `packages/core/src/composition.ts` (+ `composition.test.ts`).
- `packages/core/src/rpc/methods.ts` (`quota.refresh`), `packages/core/src/rpc/server.ts` (parar o scheduler no `close`, se for dono).
- `packages/core/vitest.config.ts` (`testTimeout` para os testes de spawn lentos no Windows).
- `apps/desktop/src-tauri/src/core_supervisor.rs`.

**Requisitos:**
1. `createCoreComposition(options)` em `composition.ts`: abre o banco (`openDatabase(paths.dbPath)` + `initializeCoreDatabase`), cria os repos e um `QuotaScheduler` com `readers: { codex: new CodexQuotaReader(...), claude: new ClaudeQuotaReader({ inboxDir: paths.inboxDir }), antigravity: new AntigravityQuotaReader() }`, `rawDir: paths.rawDir`, `onError` registrando o erro em log (sem derrubar o core). Aceita leitores injetados (para testes e para o E2E com fixtures) e um `pollIntervalMs`.
2. `runCoreMain` usa a composição, passa `{ db, repos, quotaScheduler }` a `startServer`, chama `scheduler.start()` depois que o servidor está pronto e `scheduler.stop()` no desligamento (SIGINT/SIGTERM e `close`). A primeira leitura (`refresh`) acontece em segundo plano após o `ready`, sem atrasar o evento `ready`.
3. `quota.refresh` sem scheduler responde erro RPC com `data.code = "E_SCHEDULER_UNAVAILABLE"` (hoje devolve silenciosamente a lista persistida). `quota.list` continua lendo o repositório.
4. **Guarda contra turno:** teste que injeta leitores espiões e um `spawn` espião e falha se qualquer comando contiver argumentos de turno (`-p`, `--print`, `exec`, `chat`, `prompt`). Os leitores reais só podem ser exercitados com `HS_E2E_REAL_CLI=1`.
5. Supervisor Rust:
   - **Timeout de prontidão** de 20 s: se o `ready` não chegar, mata o processo e emite `crashed` com `detail = "ready_timeout"`, entrando no backoff já existente.
   - **stderr do core** gravado (com teto de 1 MiB, rotação simples) em `<dataDir>/logs/core-stderr.log`; as últimas 20 linhas vão no `detail` de `crashed`.
   - **Novo comando** `core_restart` (registrado em `lib.rs`) que zera o contador de tentativas e reprova o Node (permite instalar o Node e tentar de novo sem reiniciar o app).
   - Testes Rust para o timeout (com um script que nunca imprime `ready`) e para o caminho do log.
6. Os 5 testes com timeout da linha de base passam com um `testTimeout` explícito (30 s) apenas nos arquivos de spawn, não globalmente.

**Testes de aceite:**
- `composition.test.ts`: com leitores de fixture, `quota.refresh` via RPC devolve janelas `observed` dos 3 provedores e emite `quota.updated`; `stop()` é chamado no `close`.
- Sem scheduler, `quota.refresh` → `E_SCHEDULER_UNAVAILABLE`.
- Guarda contra turno verde.
- `cargo test` cobre o timeout e o log de stderr.
- Suíte inteira de `packages/core` verde sem timeouts.

**Fora de escopo:** UI de cota (Task 8); empacotar o Node.

---

### Task 2: Ciclo de projetos no core e plugins nativos

**Origem:** R.2 (backend); D-02, D-06; prioridade PO 2.

**Arquivos:**
- `packages/core/src/db/migrations/002_projects_recent.sql` (+ `.ts` no padrão de `001_init.ts`), `db/migrate.ts`, `db/repos/projects.ts`, `projects/service.ts`, `rpc/methods.ts`, `packages/protocol/src/rpc.ts`.
- `apps/desktop/src-tauri/Cargo.toml`, `src/lib.rs`, `capabilities/default.json`, `apps/desktop/package.json`.
- Novo `apps/desktop/src/lib/native.ts` (+ teste).

**Requisitos:**
1. Migration 002: coluna `last_opened_at TEXT NULL` em `projects` (aditiva, idempotente).
2. RPC:
   - `projects.add { rootPath }` também marca `last_opened_at`. Erros tipados em `data.code`: `E_PATH_NOT_FOUND`, `E_NOT_A_DIRECTORY`, `E_PERMISSION_DENIED`, `E_ALREADY_REGISTERED` (devolve também o projeto existente em `data.project`), com `data.path`.
   - `projects.open { id }`: atualiza `last_opened_at` e define o projeto ativo (reaproveita `setActive`).
   - `projects.recent { limit? }`: até 10 projetos por `last_opened_at` desc.
   - `projects.remove { id }`: remove só o cadastro, nunca toca os arquivos.
   - Uma pasta sem Git é aceita; `git.status` nesse projeto responde `E_NOT_A_GIT_REPO`, não uma exceção genérica.
3. Plugins Tauri v2 `tauri-plugin-dialog` e `tauri-plugin-opener` (Rust + JS `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`), com permissões mínimas em `capabilities/default.json`: `dialog:allow-open` e `opener:allow-open-url` restrita aos esquemas `vscode:` e `https:`, mais `opener:allow-reveal-item-in-dir`.
4. `lib/native.ts`: `pickProject()` solicita o seletor e o cadastro no shell. Testes de componente usam transporte injetável (`setNativeTransport`). A carga de release reserva a escolha de pasta ao seletor nativo.
5. `openProjectFile(rootPath, relPath, action)` valida no Rust o destino para abrir no VS Code ou revelar no gerenciador de arquivos. [ADR-0016](../adr/0016-ciclo-de-vida-de-projetos.md)

**Testes de aceite:**
- Core: caminho com espaço e acento (`Área de Trabalho/projeto ç`), caminho inexistente, arquivo em vez de pasta, já cadastrado, pasta sem Git, `projects.recent` ordenado, migration 002 idempotente sobre um banco 001 existente.
- Desktop: `native.ts` com transporte falso; o gancho do E2E.
- `cargo clippy -D warnings` verde com os plugins.

**Fora de escopo:** a tela de abertura (Task 6).

---

### Task 3: Tokens semânticos, temas, tipografia e guarda de classes cruas

**Origem:** R.0; D-01; prioridade PO 5.

**Arquivos:**
- Novos `apps/desktop/src/styles/tokens.css` e `styles/themes.css`, `apps/desktop/src/index.css`, `apps/desktop/index.html` (script de pré-pintura), `apps/desktop/src/main.tsx` (fontes).
- Novo `apps/desktop/src/theme/` (`theme.ts`: tipos, aplicação, `useTheme`; `codemirror.ts`: tema do CodeMirror por variáveis CSS; `mermaid.ts`: `themeVariables` a partir dos tokens).
- Todos os `.tsx` de `apps/desktop/src` com classes de paleta crua (codemod revisado à mão).
- Novo teste `apps/desktop/src/theme/no-raw-palette.test.ts`.
- `packages/core/src/rpc/methods.ts` (validação da chave `theme_name`).

**Requisitos:**
1. Portar os tokens do protótipo (`prototypes/workspace-studio/src/styles.css`, blocos `.hs-app`, `[data-direction]`, `[data-theme]`) para atributos do `<html>`: `data-theme-name="midnight|violet|neon"` e `data-theme="dark|light"`. Mapear para Tailwind 4 via `@theme inline` (`--color-ground`, `--color-surface`, `--color-surface-2`, `--color-panel`, `--color-line`, `--color-fg`, `--color-muted`, `--color-subtle`, `--color-accent`, `--color-accent-2`, saúde `ok/warn/crit/info`, harnesses `codex/antigravity/claude`), sintaxe (`--syn-*`), cursor, seleção e linha ativa do editor.
2. Ice claro: fundo principal `#F3F3F3`, nada `#FFFFFF`; acentos por tema. Contraste AA para `fg`, `muted` e `subtle` nos 6 pares (verificado em teste com uma função de contraste WCAG sobre os valores do CSS).
3. Script inline de pré-pintura no `index.html` que lê `localStorage['hs.theme']` (`{name, mode}`) e aplica os atributos antes do React; `mode = system` segue `prefers-color-scheme` e reage a mudanças.
4. Persistência: `settings.theme` (já existe: `dark|light|system`) + nova chave `theme_name` (`midnight|violet|neon`, validada no core). O `localStorage` é só o espelho para a pré-pintura; a fonte é o core.
5. Fontes `@fontsource-variable/space-grotesk`, `inter-tight` e `jetbrains-mono` importadas em `main.tsx`; utilitários `font-head`, `font-ui`, `font-code`.
6. CodeMirror: tema único baseado em variáveis CSS (troca de tema não recria o editor); remover `@codemirror/theme-one-dark`. Mermaid: inicializado com variáveis do tema atual e re-renderizado na troca.
7. Codemod das classes cruas em todos os componentes existentes, revisado à mão. Teste de guarda percorre `apps/desktop/src/**/*.tsx` e falha com classes de paleta crua; lista de exceções vazia ao final da tarefa.
8. Movimento: transições 220 ms `cubic-bezier(0.16, 1, 0.3, 1)`; `prefers-reduced-motion` zera.

**Testes de aceite:**
- Guarda de classes cruas verde com exceções vazias.
- Teste de contraste AA dos 6 pares.
- Teste do `applyTheme` (atributos no `<html>`, espelho no `localStorage`, `system` seguindo a mídia).
- Teste de componente: trocar o tema não desmonta a instância do CodeMirror.
- `settings.set theme_name` aceita os 3 valores e rejeita outros.

**Fora de escopo:** a casca nova (Task 5); a tela de Configurações (Task 10).

---

### Task 4: Fundação de i18n (pt-BR, en, es)

**Origem:** R.14, ADR-0022; prioridade PO 5 e 7.

**Arquivos:**
- Novos `apps/desktop/src/i18n/` (`index.ts` com `t`, `plural`, `fmt`, `useT`, `setLocale`, `detectLocale`; `locales/en.ts`, `locales/pt-BR.ts`, `locales/es.ts`; `parity.test.ts`; `no-literal-text.test.ts`).
- Remover `apps/desktop/src/lib/i18n.ts` depois de migrar todos os usos (os ~205 `t(` atuais).
- `apps/desktop/src/store/ui.ts` (locale), `packages/core/src/chat-l0/intents.ts`, `chat-l0/answer.ts`, `rpc/methods.ts` (`chat.ask` aceita `locale?`), `packages/protocol/src/rpc.ts`.

**Requisitos:**
1. `en.ts` define `Messages` (objeto aninhado ou chaves pontuadas; `as const`). `pt-BR.ts` e `es.ts` são tipados como `Messages`: chave faltando é erro de compilação.
2. Interpolação `{name}`; plural via `Intl.PluralRules` com chaves `one`/`other` (e `zero` opcional); `fmt.number`, `fmt.percent`, `fmt.date`, `fmt.time`, `fmt.relative` com `Intl`, cache de formatadores por idioma.
3. Fallback em tempo de execução para `en`, com `console.warn` só em desenvolvimento.
4. `useT()` reage à troca de idioma sem recarregar. `document.documentElement.lang` acompanha.
5. Locale persistido em `settings.locale` (`pt-BR|en|es`, validado no core). Primeira abertura sem configuração: `navigator.language` `pt*` → pt-BR, `es*` → es, outro → en.
6. Teste de paridade: mesmas chaves e mesmos placeholders nos 3 catálogos.
7. Guarda de texto literal: falha com texto visível em PT/ES fora dos catálogos em `apps/desktop/src/**/*.tsx` (JSX text, `title`, `placeholder`, `aria-label`), com lista de exceções explícita (marcas, nomes técnicos).
8. Chat Zero-Cota no core: reconhecimento de intenção com tabela de sinônimos por idioma (pt-BR, en, es) na mesma função pura; `chat.ask` recebe `locale` e devolve rótulos e chips no idioma (o conteúdo de dados — arquivos, commits — não é traduzido). Corrigir o pt-BR fixo em `answer.ts`.
9. Espanhol: tradução completa, marcada no relatório como pendente de revisão humana antes do Gate de release.

**Testes de aceite:**
- Paridade verde; guarda de texto literal verde.
- `plural`/`fmt` para os 3 idiomas (ex.: `1 sessão`/`2 sessões`, `1 sesión`/`2 sesiones`, `1,5` × `1.5`).
- Core: as 4 perguntas do Gate Zero-Cota ("quanto tenho disponível", "o que mudou", "o que falta", "último erro" e equivalentes en/es) classificadas corretamente nos 3 idiomas.
- Teste de componente: trocar o idioma atualiza o texto sem remontar a árvore.

**Fora de escopo:** a tela de Configurações (Task 10), que só ganha o seletor.

---

### Task 5: Casca do workspace e motor de layout

**Origem:** R.1 + R.10 (parte); ADR-0014, Arquitetura v4 §3–§10; prioridade PO 6 e 8.

**Arquivos:**
- Novo `apps/desktop/src/workspace/` (`WorkspaceShell.tsx`, `TopBar.tsx`, `Brand.tsx`, `ActivityBar.tsx`, `SideBar.tsx`, `EditorArea.tsx`, `TabStrip.tsx`, `AgentDockRegion.tsx`, `StatusBar.tsx`, `Splitter.tsx`, `DispatcherHost.tsx`).
- Novo `apps/desktop/src/store/layout.ts` (store por fatias), `store/ui.ts` (reduzido a preferências globais).
- `apps/desktop/src/App.tsx` (passa a montar `WorkspaceShell`), `components/CommandPalette.tsx` (comandos novos).
- Remover `views/overview/` (o conteúdo vai para a barra de status e para a Task 8) e `components/Sidebar.tsx` antiga.

**Requisitos:**
1. Hierarquia do PO: **topo** = marca + 3 círculos de cota (marcadores reservados; a lógica vem na Task 8) + busca/paleta alinhada à direita + controles mínimos (alternar barra lateral, Dock); **centro** = barra de atividades, barra lateral, área de editor com abas, Agent Dock; **rodapé** = projeto (seletor), Git, estado do core, modo do Dispatcher, sessões ativas, informação do editor, Zero-Cota. Nada repetido entre topo e rodapé.
2. Marca: ícone HS; ao passar o mouse/foco, revela "Harness Studio" com H e S na cor do logo (gradiente do tema), 360 ms (ver `.hs-brand*` no protótipo).
3. Atividades: Explorer, Sessões, Routing, Insights, Configurações (cada uma abre sua barra lateral ou aba). Atividades sem implementação nesta fase mostram estado "Indisponível nesta fase · vX.Y".
4. Abas tipadas `{ id, kind: 'dispatcher'|'file'|'diff'|'report'|'insights'|'routing'|'settings', title, ... }`, teto de 8 abas montadas (as demais desmontam preservando o estado serializável), troca de abas sem reiniciar o conteúdo.
5. **Dispatcher encaixável:** uma única instância renderizada via portal num alvo que pode ser a aba `dispatcher` ou o painel do Agent Dock; mover não remonta (rascunho, rolagem e modo preservados).
6. Layout por projeto (larguras, visibilidade, abas abertas, posição do Dispatcher) persistido em `settings` sob `layout:<projectId>` com debounce de 500 ms; preferências globais em chaves próprias. Trocar de projeto isola o layout.
7. Divisores com limites (barra lateral 180–480 px, Dock 280–720 px), teclado (setas) e duplo clique para restaurar.
8. Atalhos: `Ctrl+P`/`Ctrl+K` paleta, `Ctrl+B` barra lateral, `Ctrl+J` Dock, `Ctrl+W` fechar aba.
9. Tudo com tokens (Task 3) e textos do catálogo (Task 4).

**Testes de aceite:**
- Teste de componente: o Dispatcher mantém a mesma instância (mesmo nó/estado) ao mover entre aba e Dock.
- Persistência: recarregar o store restaura o layout; trocar de projeto troca o layout.
- Limites dos divisores; atalhos.
- Nada de `activeView` restante; teste de fumaça do `WorkspaceShell` com transporte falso do core.

**Fora de escopo:** conteúdo do Explorer (Task 7), do Dispatcher (Task 9), indicadores (Task 8).

---

### Task 6: Abertura de projetos na interface

**Origem:** R.2 (UI), WS-01/WS-02/WS-08; prioridade PO 2.

**Arquivos:** novo `apps/desktop/src/workspace/Welcome.tsx`, `workspace/ProjectSwitcher.tsx`, `workspace/StatusBar.tsx`, `CommandPalette.tsx`, novo `apps/desktop/src/lib/projects.ts` (hooks React Query), catálogos.

**Requisitos:**
1. Sem projeto ativo: tela de boas-vindas no centro com "Abrir pasta…" (diálogo nativo da Task 2) e a lista de recentes (`projects.recent`).
2. Abrir pasta → `projects.add` → `projects.open` → Explorer carregado. `E_ALREADY_REGISTERED` abre o projeto existente sem erro. Outros erros aparecem como aviso traduzido (código → texto) com o caminho e a mensagem do sistema como detalhe.
3. Seletor de projeto no rodapé (popover para cima): recentes, "Abrir pasta…", "Remover dos recentes" (só cadastro).
4. Comando na paleta: "Abrir pasta…", "Trocar de projeto…".
5. O projeto ativo persiste (`active_project_id`) e é reaberto no próximo início.

**Testes de aceite:** testes de componente com transportes falsos (core + native): abrir pasta nova, pasta já cadastrada, pasta inválida (aviso traduzido nos 3 idiomas), cancelar o diálogo (nada acontece), trocar de projeto, reabrir o ativo no início.

---

### Task 7: Explorer funcional e editor com salvamento

**Origem:** R.3 + R.4, ADR-0017; prioridade PO 3 e 6.

**Arquivos:**
- `apps/desktop/src/views/explorer/*` movidos para a barra lateral (`ChangesMode`, `MapMode`, `TreeMode`, busca rápida) e aba `file` (`FileViewer` → editor editável), aba `diff` (`DiffViewer`).
- `apps/desktop/src-tauri/src/fs/write.rs` (novo), `fs/mod.rs`, `commands.rs`, `lib.rs`; `apps/desktop/src/lib/fs.ts`.

**Requisitos:**
1. Explorer na barra lateral com os modos Alterações, Mapa e Árvore; clique abre o arquivo numa aba `file`; busca rápida (`Ctrl+P` no contexto de arquivos) com filtro tolerante a acento.
2. Explorer vazio corrigido (D-03): a lista vem de `fs_list_files` do projeto ativo, com estado de carregamento, vazio e erro distintos; o watcher (`fs://changed`) atualiza a árvore.
3. **`fs_write_file { rootPath, relPath, content, expectedHash }`** em Rust: mesma validação de caminho de `read.rs` (relativo, sem `..`, sem prefixo de unidade, alvo canônico dentro da raiz — bloqueia *junction*/symlink), rejeita nomes reservados do Windows (`CON`, `NUL`, `COM1`…) e ADS (`:` no nome), limite de 2 MiB, escrita atômica (arquivo temporário no mesmo diretório + rename), `E_CONFLICT` quando o hash atual do disco difere de `expectedHash` (SHA-256 do conteúdo lido). `fs_read_file` passa a devolver o `hash`.
4. Validar no Rust que `rootPath` de `fs_*` é a raiz de um projeto cadastrado (o comando pergunta ao core via `projects.list` com cache, ou a UI passa o `projectId` e o Rust resolve) — escolher a opção mais simples e documentar no relatório.
5. Editor: CodeMirror editável com o tema da Task 3, indicador de sujo na aba, `Ctrl+S` salva, conflito mostra opções "Recarregar do disco" / "Sobrescrever" / "Cancelar"; fechar aba suja pede confirmação; arquivo binário ou acima do limite abre somente leitura com aviso.
6. “Abrir no VS Code” e “Revelar na pasta” via `openProjectFile`, com a ação correspondente.

**Testes de aceite:**
- Rust: travessia (`..`), absoluto, *junction* para fora da raiz, nome reservado, ADS, 2 MiB + 1, atomicidade (falha no meio não corrompe), `E_CONFLICT`.
- Componente: abrir, editar, sujo, salvar, conflito, fechar sujo; abas não reiniciam ao trocar.

---

### Task 8: Indicadores de cota e contexto na interface

**Origem:** R.9, QR-05..10, ADR-0023; prioridade PO 4.

**Arquivos:** novo `packages/protocol/src/thresholds.ts` (exportado no índice); novos `apps/desktop/src/indicators/` (`QuotaOrb.tsx`, `QuotaOrbs.tsx`, `PaneQuotaOrb.tsx`, `ContextRing.tsx`, `QuotaCard.tsx`, `placement.ts` com `selectQuotaPlacement`, `useQuota.ts`); reaproveitar a lógica de estados de `views/overview/formatQuota.ts` antes de removê-la.

**Requisitos:**
1. `thresholds.ts`: `CONTEXT_THRESHOLDS = { attention: 0.6, near: 0.8, critical: 0.9 }`, `QUOTA_THRESHOLDS = { attention: 0.4, critical: 0.2 }` (disponibilidade), funções `contextLevel(fraction)` e `quotaLevel(remainingFraction)`; usados pela UI e pelo core.
2. Círculo de cota: núcleo na cor do harness, arco com a cota de 5 h na cor de saúde; < 20% pulsa (respeita reduced-motion); `unavailable`/sem leitura = trilha tracejada e núcleo vazado com o motivo no tooltip, **nunca 0%**; `not_applicable` explicado. Tooltip com janelas (5 h, semanal), `resetsAt` relativo (`fmt.relative`), fonte e hora da leitura. Modo compacto ou com percentual (preferência global).
3. `selectQuotaPlacement(layout)`: função pura que devolve, por harness, `top` ou `pane:<id>`. Lar = topo ao lado da marca; com painel do harness visível no Agent Dock, o topo mostra marcador vazado ("cota exibida no Agent Dock") e o cabeçalho do painel mostra o círculo; ao esconder/fechar volta para o topo. Sem perda de informação ao recolher.
4. Anel de contexto: níveis 60/80/90; janela vem de `capabilities` por modelo (e telemetria quando existir); sem janela conhecida → "janela desconhecida"; sem sessão → "sem leitura".
5. Dados reais: `quota.list` no início, `quota.updated` por notificação, botão "Atualizar" chama `quota.refresh`; `E_SCHEDULER_UNAVAILABLE` vira estado de erro explícito. Clique no círculo abre a aba Insights (Task 10).

**Testes de aceite:** `selectQuotaPlacement` (tabela de casos); os 3 estados do círculo (observed com 3 níveis, unavailable, not_applicable); "sem leitura" ≠ 0%; limiares exatos nas bordas (0.6, 0.8, 0.9; 0.4, 0.2); atualização por notificação.

---

### Task 9: Dispatcher com 3 modos, Zero-Cota funcional e estrutura do Agent Dock

**Origem:** R.6 (subconjunto) + R.7 (estrutura), ADR-0016/0018/0021; prioridade PO 6, 7 e 8.

**Arquivos:** `apps/desktop/src/views/dispatcher/*` (reaproveitar `ChatCentral`, `AnswerCard`, `QuickChips`), novo `views/dispatcher/Composer.tsx`, `ModeSwitch.tsx`, `TargetPicker.tsx`, `ResumePicker.tsx`; novo `apps/desktop/src/workspace/agent-dock/` (`AgentDock.tsx`, `DockPane.tsx`).

**Requisitos:**
1. Compositor com modos **Zero-Cota** (padrão), **Direto** e **Orquestrador**. Trocar de modo ou alvo nunca envia nada.
2. Zero-Cota: envio real via `chat.ask { projectId, text, locale }`; chips sugeridos no idioma; respostas com `AnswerCard`; histórico da conversa preservado ao mover o Dispatcher.
3. Direto: seletor de harness, modelo e esforço a partir de `capabilities.list` (com disponibilidade e motivo); seletor "Nova sessão (padrão) ▸ Retomar…" exibido e desabilitado com "Indisponível nesta fase · v0.2" (ADR-0021); botão de envio desabilitado com o mesmo rótulo.
4. Orquestrador: visão do plano e "visível ao coordenador" como estado vazio rotulado v0.2; envio desabilitado.
5. Agent Dock: região com painéis, divisores, recolher, maximizar e reordenar; sem sessões reais, estado vazio honesto ("As sessões dos agentes chegam na v0.2"); o Dispatcher pode ser encaixado nele (Task 5). Cada painel de sessão (quando houver) tem cabeçalho com `PaneQuotaOrb` e `ContextRing` (Task 8) — nesta fase, só o painel do Dispatcher existe.
6. Atalho `Ctrl+Enter` envia no Zero-Cota.

**Testes de aceite:** trocar modo/alvo não chama `chat.ask`; Zero-Cota envia com `locale` e mostra a resposta; Direto/Orquestrador com envio desabilitado e rótulo; Dock vazio honesto; histórico preservado ao mover.

---

### Task 10: Contratos de Insights, Warm Chats e sessões; telas Insights, Sessões e Configurações

**Origem:** R.15, R.10, R.11 (parte); ADR-0018/0021/0023; prioridade PO 5 e 9.

**Arquivos:**
- `packages/protocol/src/insights.ts`, `sessions.ts` (novos), `rpc.ts`, `index.ts`; `packages/core/src/insights/` (novo), `rpc/methods.ts`.
- `apps/desktop/src/views/insights/` (novo), `views/sessions/`, `views/settings/` (novo, substitui `components/SettingsModal.tsx`).

**Requisitos:**
1. Schemas Zod:
   - `MetricState = { state: 'available', value, source, at } | { state: 'insufficient', source, have, need } | { state: 'unavailable', reason, phase? }`;
   - `SessionWarmth` exatamente como a ADR-0021 §1 (`state`, `source`, `ttlRemainingSec`, `hitRatio`, `cacheReadTokens`, `cacheWriteTokens`, `lastActivityAt`, `resumable` + motivo, `unsuitable?`);
   - `SessionSummary` (ADR-0018) com `warmth`.
2. RPC (somente leitura, locais): `insights.summary`, `insights.spendByDay`, `insights.lastTask`, `insights.routingComparison`, `insights.cache`, `insights.operations`, `insights.models`, `perf.snapshot`, `sessions.list`, `sessions.resumeCandidates { provider }`. Nesta fase: métricas de cota vêm do repositório (`available` quando houver leitura); custo, roteamento, cache e sessões respondem `unavailable` com `phase: '0.2'` (ou `insufficient` quando houver fonte e amostra pequena). `sessions.*` devolvem listas vazias. Nenhum número inventado.
3. Insights (aba): cartões com os 3 estados, selo "estimada"/"demonstrada" e nota de metodologia (ADR-0023 §3–4); série do Claude com `color-mix` ~66%; quota real.
4. Sessões (barra lateral): agrupamento por temperatura com estado vazio rotulado v0.2.
5. Configurações (aba): tema (catálogo com amostras), modo (escuro/claro/sistema), idioma (pt-BR/en/es, aplicação imediata), exibição do círculo de cota (compacto/percentual), Gemini Dock (o que já existe), guard de cobrança (somente leitura, explicado), itens futuros rotulados. Tudo persistido no core.
6. `perf.mark first-useful-data` emitido **uma vez por processo**, depois da primeira cota `observed` exibida (não com lista vazia — D-05).

**Testes de aceite:** schemas com casos válidos/inválidos; RPCs devolvem `unavailable` com fase; teste "sem dado simulado" (nenhum valor numérico em métrica sem fonte); configurações persistem e reaplicam ao reiniciar o store; `first-useful-data` emitido uma vez e só após cota observada.

---

### Task 11: Integração, Routing em aba, auditoria de controles

**Origem:** R.11; prioridade PO 8.

**Arquivos:** `apps/desktop/src/views/routing/*` (aba), `views/tasks/*`, `views/promptlab/*`, novo `docs/qa/v0.1-r-auditoria-controles.md`.

**Requisitos:**
1. Routing Studio atual movido para uma aba, com tokens e catálogo; a lógica de validação do `MatrixEditor` preservada. Schema v2 e simulador (R.8) ficam rotulados "Indisponível nesta fase" onde aparecerem.
2. Tarefas/Relatório (`views/tasks`) acessíveis por comando/aba, com tokens.
3. Prompt Lab e Gemini Dock: rótulos honestos; nenhum controle falso clicável (D-07).
4. Auditoria: inventário de todos os controles visíveis (arquivo em `docs/qa/`), cada um marcado "funciona", "rotulado vX.Y" ou "removido"; nenhum controle sem efeito sem rótulo.
5. Varredura final: guarda de classes cruas e de texto literal verdes; paridade de i18n verde; `pnpm typecheck`, `pnpm test`, `pnpm lint` (`biome ci .`) verdes.

**Testes de aceite:** suíte completa verde; auditoria sem item "sem efeito"; teste de fumaça do shell com todas as atividades e abas abrindo sem erro nos 3 idiomas e nos 6 temas.

---

## Depois das tarefas (controlador)

- Revisão final do branch inteiro (modelo mais capaz).
- Build do instalador NSIS (`pnpm --filter desktop tauri build`) e QA no app empacotado com `HARNESS_STUDIO_DATA_DIR` e `HARNESS_STUDIO_PIPE` temporários, sem sobrescrever a instalação do usuário.
- Relatório do Gate v0.1-R com caminho do instalador, instruções de teste e o que fica rotulado para v0.2/v0.3.
- R.8 (Routing Studio v1), R.12 (suíte `tauri-driver`) e R.13 (revisão visual independente com medição de leveza) — ver as rulings no ledger.

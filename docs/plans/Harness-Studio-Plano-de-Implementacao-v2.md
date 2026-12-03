# Harness Studio — Plano de Implementação v2 (M0 → v0.1 → v0.2 → v0.3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Data:** 03/12/2026 · **Substitui:** `Harness-Studio-Plano-de-Implementacao-v1.md`  
**Goal:** construir o Harness Studio, um app desktop open source (Windows 11 primeiro) que coordena **Codex**, **Antigravity** e **Claude Code** pelos CLIs oficiais do próprio usuário. O foco principal é uma interface leve e moderna para despachar comandos com base em insights, economizar cotas, responder dúvidas recorrentes sem gastar tokens de agentes, medir o consumo com honestidade, verificar entregas deterministicamente e impedir qualquer cobrança extra automática.

**Architecture:** um app Tauri v2 (React/TS na WebView2 e Rust para busca de arquivos, controle de janelas e supervisão) conversa por JSON-RPC, sobre named pipe autenticado por token, com o daemon `harness-core` em Node/TS. O daemon é dono do SQLite WAL, dos adaptadores de CLI, dos scripts determinísticos e do MCP `harness-bridge`. Os CLIs oficiais rodam sem modificação, como processos filhos. Para brainstorm e estruturação de prompts sem gastar cota de agentes, o **Gemini Dock** (v0.2) abre o **Gemini Web (`gemini.google.com/app`)** no navegador padrão já logado do usuário (cota isolada do Antigravity), encaixa as duas janelas lado a lado no Windows 11 com compensação DWM e colapsa o layout interno do app — voltando automaticamente à tela cheia (e minimizando o Gemini, configurável) assim que o usuário envia o prompt no Dispatcher. ChatGPT web e Claude web/Desktop ficam fora do dock porque compartilham a mesma cota dos respectivos CLIs.

**Tech Stack:** Tauri 2 · Rust (`ignore`, `nucleo-matcher`, `notify`, `windows`, `winreg`, `regex`) · React 19 + TypeScript 5 + Vite · Tailwind CSS 4 + shadcn/ui + cmdk · TanStack Query + Zustand · CodeMirror 6 (+ `@codemirror/merge`) · react-markdown + mermaid (lazy) · Node ≥ 24.14 com `node:sqlite` · zod · `yaml` · `ulid` · `@modelcontextprotocol/sdk` · SDK TypeScript oficial do ACP · Vitest + Testing Library · Biome · pnpm workspaces · GitHub Actions (`windows-latest`).

**Spec:** `C:\Users\PrgLu\Projetos\Harness Studio\Relatórios de planejamento\Harness-Studio-Relatorio-Mestre-Consolidado-v3.md` (cópia congelada; no repositório fica em `docs/spec/`). Os roteiros da M0 se apoiam em `Harness-Studio-Parecer-Tecnico-M0.md` §5, na mesma pasta. **Precedência:** este plano v2 prevalece sobre a spec v3 e sobre o plano v1 nos pontos da **Parte A** e **Parte B** (verificados ao vivo em 03/12/2026). Em todo o resto, vale a spec v3.

---

## Como executar este plano (em um novo chat com o projeto aberto)

1. Antes da primeira tarefa, leia este plano inteiro, a spec v3 e o §5 do Parecer M0.
2. A ordem é obrigatória: **Fase 0 → M0 → Gate M0 → v0.1 → Gate v0.1 → v0.2 → Gate v0.2 → v0.3**. Em cada gate, **pare** e apresente as evidências ao usuário antes de avançar.
3. Fase 0, M0 e v0.1 estão detalhadas em nível de passo (TDD). v0.2 e v0.3 estão em nível de tarefa (arquivos, interfaces e testes de aceite). Ao abrir v0.2 ou v0.3, expanda as tarefas em passos TDD **com base nas fixtures reais da M0** e salve a expansão em `docs/plans/`.
4. **Peça confirmação ao usuário no chat antes de:** instalar software (`Rust`, `pnpm`, `codex`, `agy`, `claude`); fazer qualquer login; rodar qualquer comando que gere turno de modelo (ele consome cota); editar arquivos fora do repositório e de `C:\hs-poc\` (por exemplo `~/.claude/settings.json`); publicar qualquer coisa (`git push`, release, post).
5. Faça um commit por tarefa, em Conventional Commits e em inglês. Código e identificadores em inglês, documentação em `pt-BR` e textos da UI em `pt-BR` e `en`.
6. Notação: `"T1.5"` = Task 1.5; `"M0.2"` = Task M0.2.
7. Tamanhos (estimativa exploratória, a refazer após o Gate M0): **P** ≤ 3 h · **M** 3–8 h · **G** 8–16 h.

## Global Constraints

- **Plataforma:** Windows 11 x64 primeiro. Caminhos com espaços e acentos (ex.: `Relatórios de planejamento`) precisam funcionar em todo o app.
- **Locais:** repositório em `C:\Users\PrgLu\Projetos\harness-studio\` (sem espaços). Sandbox e evidências da M0 em `C:\hs-poc\` (`sandbox\`, `evidence\<aaaa-mm-dd>\`). Dados do app em `%LOCALAPPDATA%\HarnessStudio\`.
- **Licença:** Apache-2.0 (reversível pelo autor até o primeiro push público).
- **Binários oficiais não modificados** (`codex`, `agy`, `claude`), instalados e autenticados pelo próprio usuário. O Harness **nunca** lê, guarda ou transporta credenciais, tokens OAuth, `auth.json`, keyring ou cookies.
- **Proibido:** `chatgptAuthTokens`; `claude setup-token`; Agent SDK com OAuth de assinatura; proxies de tráfego; SDK Python do Antigravity com a assinatura; Caveman proxy/Auto.
- **`allow_additional_billing=false` por padrão:**
  - bloquear `fable`/`claude-fable-*` no Claude Pro, inclusive em subagentes e modelos alternativos;
  - `Fast` (2×–2,5×) e `Ultrafast` (6×–8×) no Codex só com confirmação explícita;
  - Antigravity só roda com o atestado `AI Credit Overages = Never`;
  - os métodos Codex `account/rateLimitResetCredit/consume` e `account/sendAddCreditsNudgeEmail` nunca saem do adaptador;
  - cobertura indeterminada bloqueia o despacho automático, exibindo o motivo na UI.
- **Ambiente dos processos filhos por allowlist + denylist:** estas variáveis **nunca** são repassadas: `*_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_GENAI_USE_VERTEXAI`.
- **Cotas em 3 estados:** `observed | unavailable | not_applicable` (UI: `Observado | Indisponível | Não se aplica`).
  - `unavailable` exibe última leitura válida, horário e motivo; ausência de dado **nunca** vira `0%`.
  - `not_applicable` só vem da tabela de planos documentada.
- **Grandezas separadas:** `task_tokens`, `observed_account_quota_delta`, `api_equivalent_usd` e `credit_equivalent` nunca são somados nem convertidos entre si. Preço de API não é gasto da assinatura.
- **Preços versionados** por `(provider, native_model_id, effective_from, effective_to, context_tier, op_type)`, com seed `price_table_version: "2026-12-01"` (spec §3.1).
- **O ledger guarda o delta por turno**, nunca o acumulado. A regra aritmética é dado versionado por `(provider, cli_version, event_type)` e travado por fixture.
- **Hooks só observam** (*fail-open*). Gates e bloqueios de escrita, merge e cobrança ficam no `harness-core`.
- **Ordem de decisão:** tarefa pronta → permissão/allowlist (+ 1 escritor por worktree) → cobertura e cota → adequação à classe → afinidade de cache (apenas como último desempate). Revisão independente sempre abre uma sessão nova.
- **Política em sessão aberta:** nunca editar `CLAUDE.md`, `GEMINI.md` ou `AGENTS.md` com sessão aberta. Mudança de política entra por pull via MCP + delta de ≤ 2 linhas anexado ao fim do próximo prompt.
- **Orçamentos:**
  - `active-routing.md` < 300 tokens (≤ 1.200 caracteres);
  - descrições das ferramentas do `harness-bridge` ≤ 450 tokens (≤ 1.800 caracteres);
  - resumo do agente com alvo de 120 tokens (alvo, nunca corte);
  - Precision Mode ≤ 80 tokens (≤ 320 caracteres), injetado só no 1º turno;
  - pré-voo ≤ 1.200 tokens (≤ 4.800 caracteres).
- **Processos:** `spawn` com vetor de argumentos e sem shell; timeout com `taskkill /PID <pid> /T /F`; stdout limitado.
- **Distribuição:** Tauri com `webviewInstallMode = downloadBootstrapper` (nunca `offlineInstaller`). Toda release mede tamanho do instalador, download em máquina limpa, RAM da árvore completa de processos e tempo até o primeiro dado útil.
- **Marcas:** nome e ícone não usam "Claude", "Anthropic", "OpenAI", "ChatGPT", "Codex", "Gemini" nem "Google". Nomes de fornecedores só de forma descritiva, sem logotipos.
- **Gemini Web (`gemini.google.com`):** nunca embutido em iframe ou WebView. O app nunca lê DOM/cookies de outra janela e nunca injeta teclas nela.
- **Dados não confiáveis:** saída de modelo, memória, clipboard importado e handoffs nunca são executados automaticamente e nunca mudam o estado de uma tarefa sozinhos.

## Review Focus

1. **Fonte de cota falhando ou mudando de formato** (CLI ausente, deslogado, schema de `/usage` alterado): cartão mostra "Indisponível" com última leitura válida, idade e motivo — nunca `0%`; app não quebra. Testes: T1.5 `schema drift → unavailable` e T1.7 `formatQuota never 0%`.
2. **Caminhos com espaços, acentos e CRLF:** explorador, busca, Git e verify-bundle funcionam. Testes: M0.2 `cwd with spaces and accents`, T1.8 `accented path`, T1.9 `accented filename`, T1.13 `cwd with spaces`.
3. **Chaves de API no ambiente do usuário** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`): removidas antes de spawnar CLIs. Testes: M0.2 `buildChildEnv strips keys` e teste de aceite T2.5.
4. **Segredos saindo do app** (clipboard para o Gemini Dock, cápsulas de handoff, fixtures): redigidos, `.env*` excluído, prévia com contagens. Testes: T2.2 `sanitizer` e M0.6 `fixtures hygiene`.
5. **Crash do core/CLI no meio do turno ou notificação repetida:** nenhum token duplicado no ledger, nenhuma escrita dupla, run marcada como `interrupted`. Testes: M0.7 `repeated notification idempotent` e T2.3 `dedup on restart`.
6. **Layout e ciclo de janela do Gemini Dock no Windows 11:** compensação de bordas DWM, `SW_RESTORE` prévio, proporção adaptativa, *Docked Compact Mode* no React e volta automática à tela cheia minimizando o Gemini (ou modo escolhido em Configs). Testes: T2.1.

---

## Parte A — Correções Verificadas Incorporadas (03/12/2026)

| # | Origem | Fato verificado | Decisão neste plano v2 |
|---|---|---|---|
| A1 | Spec v3 §4.5 vs. Plano v1 | Anthropic e OpenAI (desde 12/2026) compartilham cota entre chat web e CLI. No Google AI Pro, relatos consistentes no fórum oficial indicam que o **Gemini Web (`gemini.google.com`) tem pool separado do Antigravity** (sem SLA formal). | **Decisão do autor:** descartar ChatGPT/Claude do Chat Dock e remover `hs-companion` do Claude Desktop (antiga T2.11). Manter apenas o **Gemini Dock** (Parte B, v0.2), com aviso transparente de status de cota. |
| A2 | Plano v1 A2 *(corrigido ao vivo em 03/12/2026)* | Diferente do afirmado no plano v1, **`--restricted` EXISTE oficialmente** em `code.claude.com/docs/en/cli-reference.md` L128 (`v2.1.248+`): remove `WebFetch`/comandos, confina ferramentas de arquivo ao workspace, recusa `bypassPermissions` e ignora `.claude/settings.json`. Porém **não remove `Edit`/`Write` sozinho**. | Read-only blindado no Claude Code = **`--restricted --permission-mode plan --tools "Read,Grep,Glob"`** (em `v2.1.248+`, confirmado na M0.5 `C-P0` via `claude --help`), com fallback `--permission-mode plan --tools "Read,Grep,Glob"` para versões anteriores. Passar `--settings` explicitamente se alguma config precisar coexistir com `--restricted`. |
| A3 | Spec v3 §4.5 | Prompt Lab interno usa a mesma infraestrutura do Dispatcher em modo somente leitura. | Prompt Lab = sessão do Dispatcher com `permissionProfile: 'read-only'` + botão "Promover", complementado pelo **Gemini Dock** (Parte B). |
| A4 | Spec v3 §4.2 | O MCP apenas informa; quem impõe políticas é quem despacha. | A imposição fica no `harness-core`, na fronteira de despacho e de delegação (`hs_delegate_peer`). |
| A5 | Spec v3 §7 v0.1 | A v0.1 não executa agentes. | Na v0.1 o selo de agente aparece como `"—"`. Atribuição começa na v0.2. O relatório da v0.1 opera com Git + `verify-bundle`. |
| A6 | Spec v3 §2 | `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/`GEMINI_API_KEY` no ambiente fazem o CLI cobrar via API sem aviso. | Ambiente dos processos filhos por allowlist + denylist explícita (M0.2). |
| A7 | Spec v3 §5.2 | Com ChatGPT↔Codex compartilhados desde 12/2026, o uso do chat contamina o delta de cota da conta. | `observed_account_quota_delta` do Codex entra como `weak` por padrão, com `concurrency: 'suspected'`. |
| A8 | Windows / Node | Desde o hardening da CVE-2024-27980, Node recusa `.cmd`/`.bat` sem shell; CLIs npm são shims `.cmd`. | `resolveCommand`: shim npm → `node <entry.js>`; outro `.cmd` → `cmd.exe /d /s /c`, com validação estrita de charset nos args (M0.2). |
| A9 | Named pipe | DACL padrão do Windows dá leitura a *Everyone*. | Handshake `core.hello` com token aleatório de 32 bytes em `%LOCALAPPDATA%\HarnessStudio\core.token`. |
| A10 | Leveza | O core exige runtime Node. | v0.1 exige Node ≥ 24.14 (público dev); RAM do Node entra na métrica da árvore; v0.3 avalia Node SEA. |
| A11 | Aritmética de tokens | `agy-headless.md` mostra `result.usage` acumulado e divergência de cache em `step_update`. | Regras aritméticas como **dados** por `(provider, cli_version, event_type)`, travadas pelas fixtures da M0 (M0.7). Versão desconhecida → `unverified`. |
| A12 | `not_applicable` | Campo ausente ≠ não se aplica. | `not_applicable` só via tabela de planos documentada; campo ausente → `unavailable/field_missing`. |
| A13 | Precision Mode (#12) | Injetar no meio da sessão quebraria o cache. | Injetado apenas no **1º turno** de cada sessão, como prefixo estável ≤ 80 tokens. |
| A14 | "Abrir no VS Code" | `code` é shim `.cmd`. | Usar URL `vscode://file/<caminho>:<linha>` via `tauri-plugin-opener`, sem spawn. |
| A15 | Coletor `statusLine` | Exige editar `~/.claude/settings.json`. | Na M0, apenas no settings de projeto do sandbox. No produto, opt-in com backup e encadeamento da statusline existente. |
| A16 | Matriz Codex `N1` | Spec v3 §3.2 prevê `gpt-6-luna` ou `gpt-6.1-terra` em `N1`; plano v1 fixou só `terra`. | `routing.yaml` padrão usa `gpt-6.1-terra low` e permite trocar para `gpt-6-luna` assim que confirmado no `model/list` da M0.3. |

---

## Parte B — Brainstorm fora da Cota de Agentes: **Gemini Dock** (ADR-012)

### B.1 Por que somente Gemini — e por que via Janela Encaixada no Windows

1. **Economia real de cota:** no Claude e no ChatGPT, o chatbot web compartilha exatamente a mesma franquia que o Claude Code e o Codex — conversar no chatbot não economiza cota frente ao uso direto do harness. No **Google AI Pro**, o **Gemini Web (`gemini.google.com/app`)** mantém um pool separado do Antigravity, permitindo debater ideias, refinar requisitos e estruturar prompts sem tocar nas cotas de código dos 3 harnesses.
2. **Limites técnicos/legais respeitados:** `gemini.google.com` não oferece MCP local, não possui API ligada à assinatura consumidora e ignora `?prompt=` na URL. Iframes são bloqueados (`X-Frame-Options`/CSP), WebViews embarcadas falham no login OAuth do Google e armazenariam cookies dentro do app (violando ADR-005), e `SetParent` entre processos não é suportado pela Microsoft.
3. **Solução — *Gemini Dock* com Auto-Layout Windows 11:** o Harness Studio abre o **seu navegador padrão Chromium já logado** (aqui Edge, sem barra de endereço: `msedge.exe --app=https://gemini.google.com/app`, ou o PWA do Gemini se instalado), **resolve automaticamente o layout das duas janelas no Windows 11** sem frestas nem elementos espremidos, adapta o próprio layout interno do Harness Studio, e **volta automaticamente para tela cheia minimizando o Gemini** assim que você envia o prompt no Dispatcher.

```
Modo DOCKED (encolhe sidebar do Harness para rail de 56 px e empilha o Dispatcher):
┌─┬────────── Harness Studio (58% / 52%) ──────────┬──── Gemini · Edge (seu perfil, logado) 42% / 48% ───┐
│🏠│ Dispatcher › Elaborar no Gemini               │                                                     │
│💬│ Contexto: §3 da Spec · src/auth/login.ts      │   gemini.google.com/app                             │
│📁│ 2 segredos redigidos · 3.180 caracteres       │   (janela limpa --app, sua sessão já logada)        │
│✓ │ [Copiar contexto → Gemini] [Trazer Ctrl+Alt+H]│                                                     │
│⇄ │ [↔ Reencaixar]  [⤢ Tela Cheia]                │                                                     │
│🧪│ ───────────────────────────────────────────── │                                                     │
│⚡│ Rascunho importado → [Despachar Prompt ▶]     │  ⓘ Cota separada do Antigravity (observado, sem SLA)│
└─┴────────────────────────────────────────────────┴─────────────────────────────────────────────────────┘
        └─ Ao clicar em [Despachar Prompt ▶]: minimiza Gemini (configurável) + restaura Harness Tela Cheia!
```

### B.2 Máquina de Estados de Janela e Layout (`IDLE ↔ DOCKED`)

```mermaid
flowchart LR
  IDLE["IDLE: Harness normal/maximizado"] -- "Clique: Elaborar no Gemini" --> SAVE["1. Salva geometria anterior (was_maximized, normal_rect)"]
  SAVE --> LAUNCH["2. Reusa HWND estacionado (SW_RESTORE) ou abre --app=gemini.google.com/app"]
  LAUNCH --> SNAP["3. Diff de HWNDs (exe + titulo Gemini, nunca PID) -> SetWindowPos com rcWork + DWM insets"]
  SNAP --> DOCKED["DOCKED: Harness Compact Mode (sidebar 56px) + Gemini ao lado"]
  DOCKED -- "Copiar contexto -> clipboard sanitizado + SetForegroundWindow(Gemini)" --> YOU(("Voce cola Ctrl+V, conversa, copia prompt"))
  YOU -- "Ctrl+Alt+H ou Trazer resposta" --> DRAFT["Rascunho no Dispatcher (nunca envia sozinho)"]
  DRAFT -- "Clique: Despachar Prompt (ou Tela Cheia)" --> RESTORE["4. Aplica on_undock no Gemini (padrao: SW_MINIMIZE) + restaura/maximiza Harness"]
  RESTORE --> IDLE
```

1. **Detecção do alvo Gemini:**
   - Verifica se há PWA do Gemini instalado (`Get-StartApps`, título/AppID contendo `Gemini`), senão usa o navegador padrão Chromium via `ProgId` em `HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice` (`msedge.exe`, `chrome.exe`, `brave.exe`, `vivaldi.exe`, `chromium.exe`) com `--app=https://gemini.google.com/app` (e `--profile-directory=<perfil>` opcional). Em navegadores não Chromium (ex.: Firefox), abre via `tauri-plugin-opener`.
2. **Descoberta segura da janela (quirk do Edge/Chrome):**
   - Quando Edge/Chrome já está aberto, o processo `--app=` apenas avisa o processo principal e encerra o próprio PID imediatamente. Por isso, **nunca** casar janela pelo PID spawnado: o Rust tira um snapshot dos HWNDs de topo antes do launch, aguarda (polling 150 ms, timeout 5 s) um novo HWND pertencente ao executável esperado com título `(?i)gemini`, ou reutiliza o HWND já guardado do Gemini Dock.
3. **Encaixe pixel-perfect no Windows 11:**
   - Consulta `MonitorFromWindow(hs_hwnd, MONITOR_DEFAULTTONEAREST)` + `GetMonitorInfoW` → usa **`rcWork`** (respeita barra de tarefas, múltiplos monitores e escala DPI 100%/125%/150%/175%);
   - Executa `ShowWindow(hwnd, SW_RESTORE)` em ambas as janelas antes de `SetWindowPos` caso estejam maximizadas;
   - Calcula as bordas invisíveis do Windows 11 por janela via `GetWindowRect - DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)` e compensa os insets para eliminar a fresta transparente de ~14 px entre as janelas;
   - **Proporção adaptativa:** `auto` aplica `58% / 42%` quando a largura lógica do monitor for ≥ 1600 px e `52% / 48%` quando < 1600 px (presets editáveis em Configs: `auto`, `58_42`, `50_50`, `65_35`).
4. **Layout interno responsivo do Harness Studio (*Docked Compact Mode*):**
   - O Rust emite `dock://state { docked: true, logicalWidth, geminiFound }` → o React colapsa automaticamente a sidebar esquerda para rail de ícones (`56 px`) e empilha o Dispatcher verticalmente (editor + contexto sanitizado + insights) para que todos os elementos fiquem legíveis e confortáveis.
5. **Volta automática para Tela Cheia e política configurável de saída:**
   - Ao clicar em **Despachar Prompt** (se `settings.gemini_dock.auto_fullscreen_on_dispatch === true`, padrão) ou no botão **Tela Cheia**:
     - Aplica `settings.gemini_dock.on_undock` na janela do Gemini:
       - **`minimize` (padrão):** `ShowWindow(gemini_hwnd, SW_MINIMIZE)` — libera foco total e mantém a conversa viva para reabrir em < 50 ms na próxima vez;
       - **`keep_behind`:** não minimiza o Gemini, apenas traz o Harness Studio maximizado por cima;
       - **`leave_open`:** apenas restaura/maximiza o Harness Studio sem alterar o estado do Gemini.
     - Restaura o Harness Studio para `SW_SHOWMAXIMIZED` (se `was_maximized` ou preferência `maximize_on_restore: true`) ou para `normal_rect`;
     - Emite `dock://state { docked: false }` → React reexpande sidebar e layout completo.
   - Se o usuário arrastar ou fechar o Gemini manualmente, o app não briga com o usuário (sem loop agressivo): verifica `IsWindow(gemini_hwnd)` nas ações e exibe botão **Reencaixar**.

### B.3 Alternativas rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| `<iframe>` ou WebView Tauri com sessão Gemini | `X-Frame-Options`/CSP; Google recusa OAuth em WebView embutida; cookies no perfil do app violariam ADR-005 |
| `SetParent` entre processos no Windows | Sem suporte Microsoft; bugs de foco, teclado, DPI e GPU no Chromium |
| Automação de UI, injeção de teclas, leitura de DOM ou cookies | Violação de termos ("acesso automatizado") e manipulação de credenciais |
| ChatGPT / Claude Web no Chat Dock e MCP no Claude Desktop | Compartilham a mesma cota dos respectivos CLIs (zero ganho de cota frente a usar o harness direto) |
| Pré-preencher prompt via `?prompt=` na URL | Ignorado nativamente pela SPA do Gemini e exporia código em histórico/logs |

---

## Parte C — Stack, topologia e estrutura do repositório

### C.1 Stack

| Camada | Escolha | Motivo |
|---|---|---|
| Shell desktop | Tauri 2 (Rust stable), instalador NSIS, `downloadBootstrapper` | Leveza (spec §7; 0 MB extra no Windows 11) |
| UI | React 19 + TypeScript 5 (`strict`) + Vite | Ecossistema e contribuições open-source |
| Estilo | Tailwind CSS 4 + shadcn/ui (Radix) + lucide-react | Moderno, sem runtime CSS-in-JS |
| Estado | TanStack Query (dados do core) + Zustand (estado de UI + Dock) | Cache e invalidação por notificação |
| Paleta | `cmdk` (`Ctrl+K`) | Spec §4.3 |
| Código e diff | CodeMirror 6 (somente leitura) + `@codemirror/merge` | Sem Monaco na v0.1 (spec §4.3) |
| Markdown | `react-markdown` + `remark-gfm` + `rehype-sanitize`; `mermaid` via `import()` (`securityLevel: 'strict'`) | Leve e seguro |
| Busca de arquivos | Rust `ignore` + `nucleo-matcher` + `notify` (debouncer) | Spec §4.3; sem depender de `rg` |
| Janelas e registro | crates `windows` (Win32 + DWM) e `winreg` | Gemini Dock + auto-layout |
| Plugins Tauri | `opener`, `clipboard-manager`, `global-shortcut`, `single-instance`, `window-state`, `dialog`, `log` | Oficiais |
| Core | Node ≥ 24.14, ESM, TS empacotado com `tsup` em `dist/main.mjs` | Spec §4.1 |
| Banco | `node:sqlite` (`DatabaseSync`) em modo WAL, `--disable-warning=ExperimentalWarning` | Sem addon nativo; isolado em `db/sqlite.ts` |
| Validação / YAML / IDs | zod 4 · `yaml` · `ulid` | — |
| MCP / ACP | `@modelcontextprotocol/sdk` · SDK TS oficial do ACP (confirmar pacote npm na M0) | Oficiais |
| Testes & Qualidade | Vitest + Testing Library + jsdom · `cargo test` · Biome · `cargo clippy -D warnings` | — |
| Monorepo / CI | pnpm workspaces · GitHub Actions `windows-latest` | — |

Fixar versões estáveis mais recentes no bootstrap (sem betas) e travar no lockfile.

### C.2 Topologia de processos

```mermaid
flowchart TB
  subgraph APP["Harness Studio.exe (Tauri v2)"]
    UI["WebView2: React (7 visoes + Docked Compact Mode)"]
    RS["Rust: supervisor do core · proxy do pipe · busca de arquivos · Gemini Dock Win32/DWM · atalhos"]
    UI <-- "invoke / events" --> RS
  end
  RS <-- "JSON-RPC NDJSON · named pipe + token" --> CORE
  HSCLI["hs (CLI)"] <-- "named pipe + token" --> CORE
  subgraph CORE["harness-core (node dist/main.mjs)"]
    DB[("SQLite WAL + raw NDJSON")]
    ADP["Adaptadores: codex app-server · agy acp/headless · claude stream-json"]
    SCR["Script Registry: verify-bundle · report.build · routing.apply · output-filter · sanitize"]
    BR["harness-bridge MCP (stdio, por sessao)"]
  end
  ADP --> CX["codex app-server"]
  ADP --> AG["agy acp | agy -p"]
  ADP --> CC["claude -p stream-json"]
  CX -. MCP .-> BR
  AG -. MCP .-> BR
  CC -. MCP .-> BR
  RS -- "encaixa lado a lado / minimiza no despacho" --> GEM["Gemini PWA / Edge --app=gemini.google.com/app"]
```

### C.3 Estrutura do repositório

```
harness-studio/
├─ package.json · pnpm-workspace.yaml · tsconfig.base.json · biome.json · vitest.config.ts
├─ LICENSE · README.md · .gitattributes · .gitignore · .github/workflows/{ci,release}.yml
├─ docs/{spec/, plans/, adr/, m0/, releases/}
├─ packages/
│  ├─ protocol/   src/{ids,model,usage,quota,events,capability,routing,rpc,index}.ts   ← tipos + zod (sem runtime de Node)
│  ├─ core/       src/{main.ts, config/, db/, proc/, raw/, rpc/, billing/, pricing/, telemetry/,
│  │                   git/, spec/, project/, tasks/, routing/, chat-l0/, scripts-registry/,
│  │                   adapters/{codex,antigravity,claude}/, runs/, insights/, drafts/,
│  │                   bridge/, worktrees/, orchestrator/}
│  └─ scripts/    src/{verify-bundle/, report-build/, routing-apply/, output-filter/, sanitize-context/,
│                      preflight/, cli.ts}  schemas/
├─ apps/
│  ├─ desktop/    src/{main.tsx, App.tsx, lib/, store/, components/, views/{overview,dispatcher,explorer,
│  │              tasks,routing,promptlab,sessions}/}  src-tauri/src/{lib.rs, core_supervisor.rs, pipe_client.rs,
│  │              commands.rs, fs/{index,search,read,watch}.rs, gemini_dock/{target,layout,windows,state}.rs}
│  └─ cli/        src/{hs.ts, client.ts}
├─ tools/{m0/, bench/, demo/}
└─ fixtures/<provider>/<cli-version>/<scenario>/{stream.ndjson, meta.json, expected.json}
```

**Dados locais** (`%LOCALAPPDATA%\HarnessStudio\`): `harness.db`, `core.token`, `raw\<aaaa-mm-dd>\<run-id>.ndjson`, `inbox\<pid>.ndjson`, `logs\`.  
**Arquivos por projeto** (`<repo>\.harness-studio\`): `project.yaml`, `verify.yaml`, `routing.yaml`, `active-routing.md`, `out\` (este último no `.gitignore`).

### C.4 ADRs (gravadas em `docs/adr/` na M0.8)

| ADR | Decisão |
|---|---|
| 001 Processos | Tauri v2 + daemon Node/TS + CLI `hs`; JSON-RPC por named pipe autenticado por token |
| 002 Codex | `codex app-server` stdio, com bindings gerados por versão (`generate-ts`) e versionados no repositório. SIWC fica fora até haver chat direto via Responses API |
| 003 Antigravity | ACP para sessões interativas, de leitura e com aprovação; headless `stream-json` para medição e N1. SDK Python descartado |
| 004 Claude Code | `claude -p --output-format stream-json --input-format stream-json --verbose`. Read-only = `--restricted --permission-mode plan --tools "Read,Grep,Glob"` (`v2.1.248+`, com fallback sem `--restricted` em versões anteriores) |
| 005 Autenticação | Login nativo de cada binário; o Harness nunca lê credenciais nem cookies |
| 006 Cobrança | Guard central + métodos proibidos + atestados manuais + ambiente sem chaves de API |
| 007 Hooks | Só observação, via inbox NDJSON; gates no core |
| 008 Telemetria | Delta por turno; regras aritméticas como dados validados por fixture; 3 estados de cota; preços versionados |
| 009 Persistência | `node:sqlite` WAL + raw NDJSON redigido |
| 010 Scripts | Script Registry com manifesto; runner sem shell; `read_only` verificado por hash e quarentena |
| 011 Distribuição | Open source BYO-CLI; `downloadBootstrapper`; marcas só descritivas; Apache-2.0 |
| 012 Gemini Dock | Encaixe Windows 11 com compensação DWM + Docked Compact Mode + auto-tela cheia e minimização configurável (somente Gemini; ChatGPT/Claude excluídos por compartilharem cota) |
| 013 UI | React + Tailwind + shadcn + CodeMirror 6; busca em Rust (`ignore` + `nucleo-matcher`) |

---

## Parte D — Contratos

### D.1 Tipos centrais (`packages/protocol`)

```ts
export const PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export type RuntimeId = 'codex-appserver' | 'agy-headless' | 'agy-acp' | 'claude-streamjson';
export type PlanId = 'codex:plus' | 'codex:pro' | 'antigravity:free' | 'antigravity:plus' | 'antigravity:pro'
  | 'antigravity:ultra' | 'claude:pro' | 'claude:max' | 'claude:ultra' | 'unknown';
export const TASK_CLASSES = ['N0', 'N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;

export interface ModelRef { providerId: ProviderId; runtimeId: RuntimeId; nativeModelId: string;
  effort: string | null; speed: 'standard' | 'fast' | 'ultrafast'; displayName?: string }

/** SEMPRE o delta de UM turno. input = NÃO cacheado; reasoning ⊂ output (informativo, nunca somado). */
export interface TokenUsage { input: number; cacheRead: number; cacheWrite: number; output: number; reasoning: number | null }

export type QuotaState = 'observed' | 'unavailable' | 'not_applicable';
export interface QuotaSnapshotValue { usedPct: number | null; remainingFraction: number | null; resetsAt: string | null; readAt: string | null }
export interface QuotaWindow extends QuotaSnapshotValue { providerId: ProviderId; plan: PlanId; bucket: string;
  window: string /* '5h' | '7d' | '<n>m' */; state: QuotaState; reason: string | null; source: string;
  lastValid: QuotaSnapshotValue | null; rawRef: string | null }

export interface HarnessEvent<P = unknown> { eventId: string; ts: string; projectId: string | null; taskId: string | null;
  runId: string | null; turnId: string | null; providerId: ProviderId | null;
  origin: 'native' | 'hook' | 'orchestrator' | 'trigger' | 'script' | 'user'; type: string;
  causationId: string | null; depth: number; payload: P; rawRef: string | null }

export type CapabilityKey = 'sessionResume' | 'modelSelection' | 'reasoningEffort' | 'interactiveApprovals' | 'nativeHooks'
  | 'diffEvents' | 'turnTokenUsage' | 'quotaRead' | 'quotaPush' | 'creditBalanceRead' | 'interrupt' | 'structuredOutput'
  | 'thirdPartyModels' | 'sandbox' | 'readOnlyMode' | 'restrictedFlag' | 'mcpAttach' | 'officialChatSharesQuota';
export interface Capability { state: 'supported' | 'unsupported' | 'unknown' | 'temporarily_unavailable';
  source: 'probe' | 'docs' | 'manual'; probedAt: string; cliVersion: string; evidenceRef?: string; note?: string }

export interface GeminiDockSettings {
  onUndock: 'minimize' | 'keep_behind' | 'leave_open';        // padrão: 'minimize'
  autoFullscreenOnDispatch: boolean;                          // padrão: true
  splitPreset: 'auto' | '58_42' | '50_50' | '65_35';          // padrão: 'auto'
  preferredBrowserProfile: string | null;
}
```

### D.2 Esquema SQLite (`packages/core/src/db/migrations/001_init.sql`)

```sql
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE settings (setting_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE attestations (provider TEXT NOT NULL, name TEXT NOT NULL, value INTEGER NOT NULL, attested_at TEXT NOT NULL,
  PRIMARY KEY (provider, name));
CREATE TABLE projects (id TEXT PRIMARY KEY, root_path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  allowed_providers_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
CREATE TABLE routing_policies (project_id TEXT NOT NULL REFERENCES projects(id), policy_version INTEGER NOT NULL,
  yaml TEXT NOT NULL, yaml_sha256 TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (project_id, policy_version));
CREATE TABLE price_tables (provider TEXT NOT NULL, native_model_id TEXT NOT NULL, effective_from TEXT NOT NULL,
  effective_to TEXT, context_tier TEXT NOT NULL,      -- all | le_100k | gt_100k | le_272k | gt_272k
  tier_max_tokens INTEGER, op_type TEXT NOT NULL,     -- input | cache_read | cache_write | cache_write_5m | cache_write_1h | output
  unit TEXT NOT NULL CHECK (unit IN ('usd_per_mtok','credits_per_mtok')), price REAL NOT NULL,
  price_table_version TEXT NOT NULL, source_url TEXT NOT NULL,
  PRIMARY KEY (provider, native_model_id, effective_from, context_tier, op_type, unit));
CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL, class TEXT,
  status TEXT NOT NULL, spec_ref TEXT, base_sha TEXT NOT NULL, baseline_changes_json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE task_transitions (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), from_status TEXT,
  to_status TEXT NOT NULL, evidence_ref TEXT, actor TEXT NOT NULL CHECK (actor IN ('user','core')), at TEXT NOT NULL);
CREATE TABLE worktree_locks (worktree_path TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
  writer_run_id TEXT NOT NULL, pid INTEGER NOT NULL, acquired_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL, ttl_s INTEGER NOT NULL);
CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), task_id TEXT REFERENCES tasks(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('dispatch','prompt_lab','review','orchestrator','probe','quota_read')),
  provider TEXT NOT NULL, runtime_id TEXT NOT NULL, cli_version TEXT NOT NULL, model_ref_json TEXT NOT NULL,
  permission_profile TEXT NOT NULL CHECK (permission_profile IN ('read-only','workspace-write')),
  worktree_path TEXT, native_session_ref TEXT, policy_version INTEGER, status TEXT NOT NULL,
  started_at TEXT NOT NULL, ended_at TEXT);
CREATE TABLE token_ledger (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), turn_id TEXT NOT NULL,
  native_model_id TEXT NOT NULL, is_subagent INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER, arithmetic TEXT NOT NULL, source_event TEXT NOT NULL, raw_ref TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE, recorded_at TEXT NOT NULL);
CREATE TABLE quota_snapshots (id TEXT PRIMARY KEY, provider TEXT NOT NULL, plan TEXT NOT NULL, bucket TEXT NOT NULL,
  quota_window TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('observed','unavailable','not_applicable')),
  used_pct REAL, remaining_fraction REAL, resets_at TEXT, read_at TEXT NOT NULL, reason TEXT, source TEXT NOT NULL, raw_ref TEXT,
  CHECK (state = 'observed' OR (used_pct IS NULL AND remaining_fraction IS NULL)),
  CHECK (state <> 'unavailable' OR reason IS NOT NULL));
CREATE INDEX quota_latest ON quota_snapshots (provider, bucket, quota_window, read_at DESC);
CREATE TABLE verification_runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT REFERENCES tasks(id), worktree_path TEXT NOT NULL, head_sha TEXT NOT NULL, tree_state_hash TEXT NOT NULL,
  tree_state_hash_after TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('passed','failed','stale','error')),
  result_json TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL);
CREATE TABLE handoffs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), from_run_id TEXT NOT NULL REFERENCES runs(id),
  to_run_id TEXT REFERENCES runs(id), base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, capsule_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE events (event_id TEXT PRIMARY KEY, ts TEXT NOT NULL, project_id TEXT, task_id TEXT, run_id TEXT, turn_id TEXT,
  provider TEXT, origin TEXT NOT NULL, type TEXT NOT NULL, causation_id TEXT, depth INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL, raw_ref TEXT);
CREATE TABLE capabilities (provider TEXT NOT NULL, runtime_id TEXT NOT NULL, cli_version TEXT NOT NULL, name TEXT NOT NULL,
  state TEXT NOT NULL, source TEXT NOT NULL, probed_at TEXT NOT NULL, evidence_ref TEXT, note TEXT,
  PRIMARY KEY (provider, runtime_id, cli_version, name));
CREATE TABLE drafts (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id),
  origin TEXT NOT NULL CHECK (origin IN ('gemini_dock','prompt_lab','user')), provider TEXT,
  title TEXT, body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('new','promoted','discarded')), created_at TEXT NOT NULL);
CREATE TABLE script_runs (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, script_version TEXT NOT NULL, project_id TEXT,
  task_id TEXT, args_json TEXT NOT NULL, status TEXT NOT NULL, quarantined INTEGER NOT NULL DEFAULT 0,
  wall_ms INTEGER NOT NULL, raw_ref TEXT, started_at TEXT NOT NULL);
```

### D.3 API JSON-RPC do core (NDJSON, JSON-RPC 2.0)

| Método | Params → Resultado | Fase |
|---|---|---|
| `core.hello` | `{token, client, protocolVersion: 1}` → `{coreVersion, schemaVersion}` (1ª mensagem obrigatória) | v0.1 |
| `core.ping` | `{}` → `{ok: true}` | v0.1 |
| `settings.get` / `settings.set` | `{key}` → `unknown` / `{key, value}` → `{}` (inclui `gemini_dock`) | v0.1 |
| `projects.add` / `.list` / `.setActive` | `{rootPath}` → `Project` / `{}` → `Project[]` / `{id}` → `{}` | v0.1 |
| `quota.list` / `quota.refresh` | `{provider?}` → `QuotaWindow[]` | v0.1 |
| `capabilities.list` | `{}` → `CapabilityRow[]` | v0.1 |
| `attestations.list` / `.set` | `{}` / `{provider, name, value}` | v0.1 |
| `git.status` / `git.fileVersions` / `git.worktrees` | `{projectId, worktreePath?}` → `FileChange[]` / `{projectId, path}` → `{head, working}` | v0.1 |
| `spec.status` | `{projectId}` → `SpecItemStatus[]` | v0.1 |
| `tasks.create` / `.list` | `{projectId, title, specRef?, class?}` → `Task` | v0.1 |
| `scripts.list` / `scripts.run` | `{}` / `{id, args}` → `ScriptRunResult` | v0.1 |
| `verify.run` | `{projectId, worktreePath?, taskId?}` → `VerifyResult` (notificação `verify.progress`) | v0.1 |
| `report.build` | `{projectId, taskId?, base?, summary?}` → `{markdown, json}` | v0.1 |
| `routing.get` / `routing.apply` | `{projectId}` / `{projectId, policy}` → `{policyVersion, activeRoutingMd}` | v0.1 |
| `chat.ask` | `{projectId, text}` → `ChatAnswer` | v0.1 |
| `perf.mark` | `{name: 'first-useful-data', ms}` → `{}` | v0.1 |
| `drafts.import` / `.list` / `.promote` / `.discard`, `geminidock.sanitize` | Parte B | v0.2 |
| `dispatch.preview` / `dispatch.send`, `runs.list` / `.get` / `.interrupt`, `handoff.create` / `.read`, `promptlab.open` | T2.x | v0.2 |
| `approvals.resolve`, `worktrees.*`, `orchestrator.*` | T3.x | v0.3 |

Notificações: `quota.updated`, `verify.progress`, `policy.updated`, `run.event`, `draft.created`, `core.status`.

### D.4 Comandos Tauri (Rust → frontend)

`core_call(method, params)` · evento `core://notification {method, params}` · evento `core://status {state: 'starting'|'ready'|'node_missing'|'crashed', detail}` · `fs_index_project(root)` · `fs_list(root)` · `fs_search(root, query, limit)` · `fs_read_text(root, relPath, maxBytes)` · evento `fs://changed {root, paths}` · **v0.2 (Gemini Dock):** `gemini_target_detect()` · `gemini_dock_open(preset?)` · `gemini_dock_redock(preset?)` · `gemini_dock_undock(action?)` · `gemini_dock_focus()` · evento `dock://state { docked: bool, logicalWidth: u32, geminiFound: bool }`.

### D.5 Arquivos de projeto

```yaml
# .harness-studio/project.yaml
version: 1
spec: [docs/SPEC.md]            # arquivos Markdown com itens "- [ ]" / "- [x]"
map_groups:                     # opcional; sobrescreve os padrões do Mapa Inteligente
  specs: ["**/*.md", "docs/**", ".harness-studio/**"]
```

```yaml
# .harness-studio/verify.yaml
version: 1
fail_fast: false
steps:
  - { id: typecheck, run: ["pnpm", "-s", "tsc", "--noEmit"], timeout_s: 300 }
  - { id: unit, run: ["pnpm", "-s", "vitest", "run", "--reporter=junit", "--outputFile=.harness-studio/out/unit.xml"],
      junit: .harness-studio/out/unit.xml, timeout_s: 600 }
acceptance:
  AC-3: { step: unit, test: "login returns 401" }   # evidência de um item da Spec
```

```yaml
# .harness-studio/routing.yaml — padrão = spec §3.2 (policy_version fica no SQLite e no active-routing.md)
version: 1
allowed_providers: [codex, antigravity, claude]
plans: { codex: "codex:plus", antigravity: "antigravity:pro", claude: "claude:pro" }
preference: [codex, claude, antigravity]
orchestrator: { provider: claude, model: claude-opus-5-5, effort: medium, mode: copilot }   # copilot | semi_autonomous
classes:
  # N1.codex: usar gpt-6-luna (se confirmado no model/list da M0.3) ou gpt-6.1-terra low
  N1:  { codex: {model: gpt-6.1-terra, effort: low},  antigravity: {model: gemini-4-hydrogen, effort: low},    claude: {model: claude-haiku-5-5, effort: medium} }
  N2:  { codex: {model: gpt-6.1-terra, effort: high}, antigravity: {model: gemini-4-hydrogen, effort: medium}, claude: {model: claude-sonnet-5-5, effort: medium} }
  N2+:
    codex: { localized: {model: gpt-6.1-terra, effort: xhigh}, cross_module: {model: gpt-6.2-sol, effort: medium} }
    antigravity: {model: gemini-4-hydrogen, effort: high}
    claude: {model: claude-sonnet-5-5, effort: high}
  N3:  { codex: {model: gpt-6.2-sol, effort: high}, antigravity: {model: gemini-4-neon, effort: medium}, claude: {model: claude-opus-5-5, effort: medium} }
  N3+: { codex: {model: gpt-6.2-sol, effort: xhigh, requires_justification: true}, antigravity: {model: gemini-4-neon, effort: high}, claude: {model: claude-opus-5-5, effort: high} }
  EXC: { codex: {model: gpt-6.2-astra, effort: high}, antigravity: {model: gemini-4-carbon, effort: high}, claude: {model: claude-opus-5-5, effort: xhigh, requires_confirmation: true} }
# N1+ é opcional (sem valor, herda N1). N0 = Script Registry (sem LLM).
```

### D.6 Formato das fixtures

`fixtures/<provider>/<cli-version>/<scenario>/stream.ndjson` contém uma linha por mensagem: `{"t": <ms desde o início>, "dir": "in"|"out"|"err", "line": "<texto anonimizado>"}`. O `meta.json` traz `{provider, cliVersion, runtimeId, scenario, recordedAt, argv (redigido), notes}`. O `expected.json` traz `{turns?: [{turnId, input, cacheRead, cacheWrite, output, reasoning}], totals: {...}, oracle: "<campo do provedor usado como verdade>"}`. **O oráculo é sempre o total acumulado que o próprio provedor reporta, nunca a saída do normalizador.**

---

## Parte E — Tarefas

### Fase 0

### Task 0.1: Repositório, monorepo e CI (P)

**Files:**
- Create: `C:\Users\PrgLu\Projetos\harness-studio\{package.json, pnpm-workspace.yaml, tsconfig.base.json, biome.json, vitest.config.ts, .gitignore, .gitattributes, LICENSE, README.md}`
- Create: `.github/workflows/ci.yml`; `docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md` (cópia); `docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md` (cópia deste arquivo)
- Create: `packages/protocol/{package.json, tsconfig.json, src/ids.ts, src/index.ts}` · Test: `packages/protocol/src/ids.test.ts`

**Interfaces:** Produces: `@hs/protocol` exporta `PROVIDER_IDS`, `ProviderId`, `TASK_CLASSES`, `PlanId`, `RuntimeId`.

- [ ] **Step 1: Pré-requisitos (pedir autorização ao usuário).** Rust via `winget install Rustlang.Rustup` + Build Tools do VS 2022 ("Desenvolvimento para desktop com C++"); pnpm via `corepack enable pnpm` (fallback `npm i -g pnpm`). Node v24.14.0 já instalado. Verificar: `rustc --version`, `cargo --version`, `pnpm --version`.
- [ ] **Step 2:** `git init -b main` em `C:\Users\PrgLu\Projetos\harness-studio\`. Criar os arquivos de raiz:
  - `.gitattributes`: `* text=auto eol=lf` e `*.ps1 text eol=crlf`;
  - `tsconfig.base.json`: `strict`, `module/moduleResolution: NodeNext`, `target: ES2023`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`;
  - `vitest.config.ts` com `test.projects: ['packages/*', 'apps/*', 'tools/*']`.
- [ ] **Step 3: Teste que falha.**

```ts
import { PROVIDER_IDS, TASK_CLASSES } from './ids';
test('provider and class catalogs', () => {
  expect(PROVIDER_IDS).toEqual(['codex', 'antigravity', 'claude']);
  expect(TASK_CLASSES).toEqual(['N0', 'N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC']);
});
```

- [ ] **Step 4:** `pnpm vitest run packages/protocol/src/ids.test.ts` → FAIL.
- [ ] **Step 5:** Implementar `ids.ts` conforme D.1.
- [ ] **Step 6:** `pnpm vitest run` → PASS; `pnpm biome ci .` → sem erros.
- [ ] **Step 7:** `ci.yml` (`windows-latest`): setup-node 24, `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm biome ci .`, `pnpm -r typecheck`, `pnpm vitest run`, e a partir da T1.6 também `cargo test` e `cargo clippy -- -D warnings` em `apps/desktop/src-tauri`.
- [ ] **Step 8:** Commit `chore: bootstrap monorepo, protocol package and CI`.

---

### M0 — Contratos no Windows (`C:\hs-poc\`)

### Task M0.1: Contratos de protocolo (P)

**Files:** Create `packages/protocol/src/{model,usage,quota,events,capability,routing,rpc,settings}.ts` · Test `packages/protocol/src/{quota,usage,routing}.test.ts`

**Interfaces:** Produces: todos os tipos de D.1 (incluindo `GeminiDockSettingsSchema` com defaults `{onUndock:'minimize', autoFullscreenOnDispatch:true, splitPreset:'auto', preferredBrowserProfile:null}`) e os schemas zod `ModelRefSchema`, `TokenUsageSchema`, `QuotaWindowSchema`, `HarnessEventSchema`, `CapabilitySchema`, `RoutingPolicySchema` (D.5), além de `totalIn(u: TokenUsage): number` e `RpcMethods` (linhas v0.1 de D.3).

- [ ] **Step 1: Testes que falham.**

```ts
const base = { providerId: 'codex', plan: 'codex:plus', bucket: 'codex', window: '5h', source: 'test',
  resetsAt: null, readAt: '2026-12-03T14:00:00Z', lastValid: null, rawRef: null, remainingFraction: null };
test('unavailable never carries a number and needs a reason', () => {
  expect(() => QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: 0, reason: 'x' })).toThrow();
  expect(() => QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: null, reason: '' })).toThrow();
  expect(QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: null, reason: 'cli_not_found' }).state).toBe('unavailable');
});
test('not_applicable has no numbers', () => {
  expect(() => QuotaWindowSchema.parse({ ...base, state: 'not_applicable', usedPct: 10, reason: null })).toThrow();
});
test('token usage: non-negative, reasoning subset of output', () => {
  expect(() => TokenUsageSchema.parse({ input: -1, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: null })).toThrow();
  expect(() => TokenUsageSchema.parse({ input: 1, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 6 })).toThrow();
  expect(totalIn({ input: 10, cacheRead: 2000, cacheWrite: 500, output: 1, reasoning: null })).toBe(2510);
});
test('routing: default policy (D.5) parses; unknown provider rejected', () => {
  const p = RoutingPolicySchema.parse(yaml.parse(DEFAULT_POLICY_YAML));
  expect(p.classes['N2+'].codex).toHaveProperty('cross_module');
  expect(() => RoutingPolicySchema.parse({ ...p, allowed_providers: ['codex', 'x'] })).toThrow();
});
```

- [ ] **Step 2:** `pnpm vitest run packages/protocol` → FAIL.
- [ ] **Step 3:** Implementar tipos e schemas com `superRefine`. `DEFAULT_POLICY_YAML` em `packages/protocol/src/routing.default.yaml` (texto de D.5).
- [ ] **Step 4:** Rodar → PASS.
- [ ] **Step 5:** Commit `feat(protocol): core contracts and zod schemas`.

### Task M0.2: Runner de processos seguro, peer JSONL e gravador NDJSON (M)

**Files:**
- Create `packages/core/src/proc/{resolve-command.ts, env.ts, run.ts, kill-tree.ts, jsonl-peer.ts}`
- Create `packages/core/src/raw/{redact.ts, ndjson-recorder.ts}`
- Test: um `*.test.ts` ao lado de cada arquivo

**Interfaces (Produces):**
- `resolveCommand(name: string, env: Record<string,string>): Promise<ResolvedCommand>`, com `ResolvedCommand = { file: string; prefixArgs: string[]; via: 'exe' | 'node-shim' | 'cmd' }`.
- `buildChildEnv(base: NodeJS.ProcessEnv, extra?: Record<string,string>): Record<string,string>`. Allowlist: `PATH, PATHEXT, SystemRoot, SYSTEMROOT, ComSpec, TEMP, TMP, USERPROFILE, HOMEDRIVE, HOMEPATH, APPDATA, LOCALAPPDATA, ProgramData, ProgramFiles, ProgramFiles(x86), CommonProgramFiles, NUMBER_OF_PROCESSORS, PROCESSOR_ARCHITECTURE, OS, LANG, LC_ALL, TERM, NO_COLOR, FORCE_COLOR`. A denylist de Global Constraints vale **inclusive para `extra`**.
- `spawnSafe(cmd: ResolvedCommand, args: string[], opts: { cwd: string; env: Record<string,string>; timeoutMs?: number; maxStdoutBytes?: number; stdin?: 'pipe' | 'ignore' }): SafeChild`.
- `killTree(pid: number): Promise<void>`: `taskkill /PID <pid> /T /F` no win32.
- `class JsonlPeer` com correlação por id, server requests, `omitJsonrpc` e `onError`.
- `redact(line: string): string` + `class NdjsonRecorder` + `readRecording(file)`.

- [ ] **Step 1: Testes que falham:**
  - `resolve-command`: shim npm `foo.cmd` → `via:'node-shim'`; `bar.cmd` genérico → `via:'cmd'`; `baz.exe` → `via:'exe'`;
  - `run: unsafe arg for cmd`: `'a&b'` lança `UnsafeArgumentError` (charset permitido: `^[A-Za-z0-9_\-.\/:=@,+\\ ]*$`);
  - `run: timeout kills tree`: neto dormindo 60 s morre em ≤ 2 s com `timeoutMs: 500`;
  - `run: stdout cap`: 10 KB com `maxStdoutBytes: 1024` → `truncated: true`;
  - `run: cwd with spaces and accents`: `<tmp>/Relatórios de planejamento/ação` devolvido íntegro (UTF-8);
  - `buildChildEnv strips keys`: remove `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_BASE_URL` tanto do `base` quanto do `extra`;
  - `jsonl`: respostas fora de ordem, server request, linha malformada sem exceção, `omitJsonrpc`;
  - `redact`: mascara `sk-ant-api03-…`, `sk-proj-…`, `ghp_…`, `AKIA…`, `AIza…`, `Bearer eyJ…`, `"access_token":"…"` e e-mails.
- [ ] **Step 2:** `pnpm vitest run packages/core/src/proc packages/core/src/raw` → FAIL.
- [ ] **Step 3:** Implementar (`node-shim` via regex `"%dp0%\\([^"]+\.(?:js|mjs|cjs))"`; `via:'cmd'` via `ComSpec` com `['/d', '/s', '/c', file, ...args]`; leitura com `readline` UTF-8).
- [ ] **Step 4:** Rodar → PASS.
- [ ] **Step 5:** Commit `feat(core): safe process runner, jsonl peer and redacting recorder`.

### Task M0.3: Probes Codex (`codex app-server`) (M)

**Files:** Create `tools/m0/{package.json, README.md}`, `tools/m0/src/{common.ts, make-sandbox.ts, codex-probe.ts}`, `packages/core/src/billing/forbidden.ts`, `packages/core/src/adapters/codex/generated/<versão>/` · Test `packages/core/src/billing/forbidden.test.ts`.

**Interfaces:** `FORBIDDEN_CODEX_METHODS = ['account/rateLimitResetCredit/consume', 'account/sendAddCreditsNudgeEmail'] as const`, `guardedPeer(peer, forbidden)` (lança `ForbiddenMethodError` antes de escrever), `evidenceDir(date)` → `C:\hs-poc\evidence\<date>`.

- [ ] **Step 1: Teste que falha (N3).** Verificar que `guardedPeer` bloqueia ambos os métodos sem chamar `write`.
- [ ] **Step 2:** FAIL → implementar `forbidden.ts` → PASS.
- [ ] **Step 3:** `make-sandbox.ts` cria `C:\hs-poc\sandbox` determinístico (TS mínimo com `src/contracts/order.ts`, `src/{billing,shipping,catalog}/index.ts` e testes `node:test` em `.ts` no Node 24 + `git init` + commit inicial).
- [ ] **Step 4: (usuário)** Instalar Codex CLI standalone estável e rodar `codex login`. Registrar `codex --version` em `evidence\<data>\E0.md`.
- [ ] **Step 5:** `codex app-server generate-ts --out packages/core/src/adapters/codex/generated/<versão>` e `generate-json-schema`. Commitar bindings.
- [ ] **Step 6:** Implementar `codex-probe.ts` (`--confirm-quota` obrigatório em cenários com turno): P1–P8, N1–N4 (Parecer §5 M0.1) + **P9** (notificação repetida), **P10** (2 turnos comparando `last` × delta de `total`), **P11** (`CODEX_HOME=<tmp vazio>`), **P12** (`model/list` com esforços, velocidades e verificação de `gpt-6-luna`).
- [ ] **Step 7:** Executar com confirmação do usuário; registrar em `docs/m0/codex-results.md`.
- [ ] **Step 8:** Commit `feat(m0): codex app-server probes, sandbox generator and forbidden-method guard`.

### Task M0.4: Probes Antigravity (headless + ACP) (M)

**Files:** Create `tools/m0/src/{agy-probe.ts, acp-client.ts}`.

- [ ] **Step 1: (usuário)** Instalar `agy` oficial e fazer um único login interativo. Conferir **AI Credit Overages = Never** e registrar atestado em `E0.md`. **Se estiver em `Always`, parar M0.4.**
- [ ] **Step 2:** Implementar `agy-probe.ts`: P1–P8, N1–N4 (Parecer §5 M0.2) + **P9** (2 turnos via `--input-format stream-json`, registrando `result.usage` e `step_update.usage`), **P10** (`--conversation <id>`), **P11** (`agy acp` `session/new` listando modelos oferecidos), **P12** (MCP em ACP e headless), **P13** (`/usage` ×3 salvando JSON bruto).
- [ ] **Step 3:** Executar com o usuário e registrar em `docs/m0/antigravity-results.md`.
- [ ] **Step 4:** Commit `feat(m0): antigravity headless and ACP probes`.

### Task M0.5: Probes Claude Code (`claude -p` stream-json) (M)

**Files:** Create `tools/m0/src/claude-probe.ts`, `tools/m0/assets/{statusline-collector.mjs, permission-mcp-stub.mjs}`.

**Interfaces:** `statusline-collector.mjs` lê JSON do stdin, faz append de `{t, payload}` em `%LOCALAPPDATA%\HarnessStudio\inbox\statusline-<pid>.ndjson`, imprime linha curta, sai em < 300 ms e é fail-open.

- [ ] **Step 1: (usuário)** Instalar `claude` oficial (instalador nativo) e rodar `claude auth login` (**nunca `setup-token`**). Conferir em `claude.ai` que usage credits/extra usage está desligado e registrar atestado em `E0.md`.
- [ ] **Step 2: C-P0.** Capturar `claude --version` e `claude --help` e confirmar as flags `--restricted` (`v2.1.248+`), `--output-format`, `--input-format`, `--verbose`, `--permission-mode`, `--tools`, `--disallowedTools`, `--model`, `--effort`, `--resume`, `--permission-prompt-tool`, `--mcp-config`, `--settings`, `--append-system-prompt`. Registrar `restrictedFlag: supported | unsupported`.
- [ ] **Step 3: Implementar os cenários** (todos em `C:\hs-poc\sandbox`, modelo `haiku`):

| Id | Comando / ação | Registrar |
|---|---|---|
| C-P1 | `-p "Liste os arquivos .ts; não altere nada" --output-format stream-json --verbose --restricted --permission-mode plan --tools "Read,Grep,Glob" --model haiku` *(sem `--restricted` se ausente em C-P0)* | `system/init` (modelo, ferramentas, `permissionMode`), `result.usage`, `modelUsage`, `total_cost_usd` (informativo) |
| C-P2 | Multi-turno com `--input-format stream-json`, 2 mensagens | Se `result.usage` é por turno ou acumulado |
| C-P3 | `--resume <session_id>` + 1 turno | Aritmética após retomada |
| C-P4 | Interrupção via control request ou kill | Status final; encerra em < 5 s |
| C-P5 | `rate_limit_event` no stream | Campos `five_hour` / `seven_day` / `overageEnabled` |
| C-P6 | `-p "/usage" --output-format json` *(e `stream-json --verbose`)* | Se responde sem turno e se traz `usage_report` (`SDKUsageReport`) |
| C-P7 | `.claude/settings.json` **do sandbox** com `statusLine` → `node <collector>`; usuário abre `claude` interativo e envia 1 msg | `rate_limits.five_hour` / `seven_day` e `prompt_cache` no inbox |
| C-P8 | `--permission-prompt-tool mcp__hs__permission_prompt --mcp-config <stub>` pedindo edição; stub nega | Arquivo inalterado; formato da requisição |
| C-N1 | `CLAUDE_CONFIG_DIR=<tmp vazio>` | Erro de autenticação tipado |
| C-N2 | `--model inexistente` | Erro tipado, sem fallback silencioso |

- [ ] **Step 4:** Executar com o usuário e registrar em `docs/m0/claude-results.md`.
- [ ] **Step 5:** Commit `feat(m0): claude code stream-json probes and statusline collector`.

### Task M0.6: Anonimizador e promoção de fixtures (P)

**Files:** Create `tools/m0/src/{anonymize.ts, promote-fixture.ts}` · Test `tools/m0/src/anonymize.test.ts`, `packages/core/test/fixtures-hygiene.test.ts`.

- [ ] **Step 1: Testes que falham:** estabilidade de placeholders por UUID; e-mail e `C:\Users\<user>` mascarados; `fixtures-hygiene` varre `fixtures/**` sem achar e-mails, `sk-`, `ghp_`, `AKIA`, `AIza` nem `os.userInfo().username`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Promover por provedor: 1 turno único, 1 multi-turno, 1 retomada, 1 interrupção e 1 leitura de cota bruta. Preencher `expected.json` à mão com o usuário (oráculo = total do provedor).
- [ ] **Step 4:** Commit `feat(m0): fixture anonymizer and anonymized M0 fixtures`.

### Task M0.7: Normalizadores de tokens + regras aritméticas + replay (M)

**Files:** Create `packages/core/src/telemetry/{arithmetic-rules.ts, replay.ts}`, `packages/core/src/telemetry/normalize/{codex,antigravity,claude}.ts` · Test: `*.test.ts` + `packages/core/test/contract/replay.test.ts`.

**Algoritmos:**
- **Codex:** delta do turno = `total` da última atualização do turno menos `total` do turno anterior na thread (idempotente em notificações repetidas).
- **Antigravity:** ledger usa **só eventos `result`** (`step_update` apenas para exibição ao vivo). Com `cumulative`, delta = `result[t] - result[t-1]` na mesma `conversation`.
- **Claude:** ledger usa `result` com uma entrada por modelo em `modelUsage`; `isSubagent = (model !== init.model)`.

- [ ] **Step 1: Testes sintéticos que falham:** `codex` idempotente em notificação repetida; `antigravity` acumulado `30388 → 30670` gerando delta `282`; `step_update` nunca entra no ledger; `claude` exclui cache do `input` e marca `isSubagent`; versão desconhecida → `arithmetic: 'unverified'`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** `replay.test.ts` percorre `fixtures/**` validando `Σ deltas == expected.totals` (igualdade exata).
- [ ] **Step 4:** `pnpm vitest run packages/core/test/contract` → PASS em 100% das fixtures.
- [ ] **Step 5:** Commit `feat(core): token normalizers with fixture-verified arithmetic rules`.

### Task M0.8: Relatório de capacidades, ADRs e **Gate M0** (P)

**Files:** Create `docs/m0/capabilities-<data>.md`, `docs/adr/0001-…md` a `0013-…md` (C.4), `packages/core/src/capabilities/seed.ts`.

**Interfaces:** `CAPABILITY_SEED` inclui `officialChatSharesQuota`: `claude = supported`, `codex = supported` (desde 12/2026), `antigravity = unknown` *(nota: fórum indica pool separado para `gemini.google.com`, sem garantia contratual)*.

- [ ] **Step 1:** Montar a matriz provedor × modalidade × `CapabilityKey` com evidências.
- [ ] **Step 2:** Preencher checklist do Gate e **parar para aprovação do usuário**:

| Critério | Limiar |
|---|---|
| Replay offline das fixtures | 100% dos totais idênticos |
| Codex `tokenUsage` com `turnId` | ≥ 95% dos turnos |
| Leituras de cota (Codex `resetsAt`; agy `/usage` sem criar conversa) | 100% / 3 de 3, schema estável |
| Claude: read-only (`--restricted` + `plan` + `--tools`, ou fallback) e multi-turno | funcionam, ou contingência registrada |
| Interrupção < 5 s e retomada sem escrita dupla | 5 de 5 por caminho usado |
| Testes negativos (N*, C-N*, guard de métodos, env sem chaves) | 100% |
| Atestados (`Overages=Never`, `usage credits off`) | registrados com data |
| ADRs 001–013 | aprovadas pelo usuário |

**Contingências:**
- Sem cota do Claude sem turno → fonte passiva (`rate_limit_event` + `statusLine` opt-in) e estado `unavailable` até 1ª leitura.
- Sem `--restricted` → `--permission-mode plan --tools "Read,Grep,Glob"` (e sem `--tools` → `--disallowedTools "Edit,Write,Bash,NotebookEdit,WebFetch"`).
- ACP sem `usage_update` → usar headless nas runs medidas.
- `/usage` do agy instável → entrada manual.
- Sem ACP utilizável → headless com revisão pós-diff.

- [ ] **Step 3:** Commit `docs(m0): capability report, ADRs and gate checklist`.

---

### v0.1 — Cotas, Evidências, Explorador e Chat Zero-Cota

### Task 1.1: Camada de banco (`node:sqlite`) + migrations + repositórios (M)

**Files:** Create `packages/core/src/db/{sqlite.ts, migrate.ts, migrations/001_init.sql}` e `packages/core/src/db/repos/{projects,quota,pricing,verification,tasks,settings,events,capabilities,drafts,scripts}.ts` · Test `packages/core/src/db/*.test.ts`.

- [ ] **Step 1: Testes que falham:** migração idempotente; `journal_mode=wal`; `unavailable` com `used_pct=0` ou sem `reason` viola `CHECK`; `dedup_key` duplicada lança erro; `lastValid` devolve última linha `observed`; DB em caminho com espaços e acentos funciona.
- [ ] **Step 2:** FAIL → implementar (DDL de D.2) → PASS.
- [ ] **Step 3:** Commit `feat(core): sqlite WAL schema v1 and repositories`.

### Task 1.2: Tabelas de preço versionadas + equivalentes (P)

**Files:** Create `packages/core/src/pricing/{seed-2026-12-01.ts, compute.ts}` · Test `compute.test.ts`.

- [ ] **Step 1: Testes que falham:** Haiku cacheRead `0.01` (≤100K) e `0.05` (>100K); Astra input `16.0` (>272K) e cacheRead `0.40` (≤272K); Sol créditos `250` (`standard`) e `[500, 625]` (`fast`); modelo sem preço devolve `usd: null` + `missing`.
- [ ] **Step 2:** FAIL → implementar seed completo da spec §3.1 + `compute.ts` → PASS.
- [ ] **Step 3:** Commit `feat(core): versioned price tables and api/credit equivalents`.

### Task 1.3: Guard de cobrança (P)

**Files:** Create `packages/core/src/billing/{guard.ts, plans.ts, attestations.ts, claude-agents-scan.ts}` · Test `guard.test.ts`, `claude-agents-scan.test.ts`.

**Interfaces:** `checkCoverage` (plano + cobertura, usado no `routing.apply`), `checkDispatch` (`checkCoverage` + atestados válidos por 30 dias + confirmações), `PLAN_COVERAGE` (incluindo `notApplicableWindows`: `codex:pro`, `antigravity:free|plus`, `claude:ultra` → `['5h']`), `scanClaudeAgentModels(projectRoot)` lendo `.claude/agents/*.md`.

- [ ] **Step 1: Testes que falham:** `fable` / subagente `fable` em `claude:pro` → `fable_on_pro`; `fable` em `claude:max` → ok; `speed: 'fast'` sem confirmação → `speed_requires_confirmation`; modelo desconhecido → `coverage_unknown`; Antigravity sem atestado ou expirado (31 dias) → `overages_not_attested`; `checkCoverage` sem atestado em modelo coberto → ok; scan encontra `model: fable`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Commit `feat(core): central billing guard and plan coverage table`.

### Task 1.4: Servidor JSON-RPC no named pipe + CLI `hs` (M)

**Files:** Create `packages/core/src/{main.ts, config/paths.ts, rpc/server.ts, rpc/auth.ts, rpc/methods.ts, projects/service.ts}`, `apps/cli/src/{hs.ts, client.ts}` · Test `server.test.ts`, `projects/service.test.ts`, `hs.test.ts`.

**Interfaces:** `startServer` em `\\.\pipe\harness-studio-<username>` com token de 32 bytes; `settings.get/set` (com defaults de `gemini_dock`); `projects.add/list/setActive` (valida Git); `hs status | quota | projects add | verify | report | routing apply` (`--json`).

- [ ] **Step 1: Testes que falham:** mensagem pré-`hello` ou token errado → `-32001`; `ping` ok; método inexistente `-32601`; params inválidos `-32602`; `broadcast` para 2 clientes; `projects.add` fora de Git → `NOT_A_GIT_REPO`, idempotente, aceita acentos/espaços; `hs status --json`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Commit `feat(core): named-pipe JSON-RPC server with token handshake and hs CLI`.

### Task 1.5: Leitores de cota em 3 estados (M)

**Files:** Create `packages/core/src/telemetry/quota/{reader.ts, codex.ts, antigravity.ts, claude.ts, normalize.ts, scheduler.ts}`, `packages/core/src/telemetry/inbox.ts` · Test: um `*.test.ts` por arquivo (fixtures M0).

- [ ] **Step 1: Testes que falham:** Codex Plus → 2 janelas `observed`; Codex Pro → `5h` `not_applicable`; Codex Plus sem `secondary` → `7d` `unavailable/field_missing`; `schema drift → unavailable` com `rawRef`; falha com `lastValid` mantém `usedPct: null` + `lastValid`; TTL de 5 min no Antigravity evita 2ª chamada (fake timers); push Codex emite `quota.updated`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Commit `feat(core): three-state quota readers for codex, antigravity and claude`.

### Task 1.6: Shell desktop (Tauri v2) + supervisor do core + navegação + configs (G)

**Files:** Create `apps/desktop/` (`src-tauri/src/{lib.rs, core_supervisor.rs, pipe_client.rs, commands.rs}`, `tauri.conf.json`, `src/{main.tsx, App.tsx, lib/{core,i18n}.ts, store/ui.ts, components/{Sidebar,CommandPalette,StatusBanner,SettingsModal}.tsx}`, `src/views/{overview,dispatcher,explorer,tasks,routing,promptlab,sessions}/index.tsx`) · Test: componentes, i18n e Rust.

**Detalhes:**
- Supervisor exige Node ≥ 24.14, inicia `node --disable-warning=ExperimentalWarning <resource_dir>/core/main.mjs`, reinicia com backoff `[1s, 2s, 4s]` e mata o core ao sair;
- `tauri.conf.json`: `nsis` + `downloadBootstrapper`;
- Sidebar colapsável (também colapsável programaticamente para rail de `56 px` no *Docked Compact Mode* da v0.2!), 7 visões + `Ctrl+K` + seletor de projeto + modal **Configurações** (tema, idioma e seção **Gemini Dock**: `on_undock` [`Minimizar (padrão)` / `Deixar atrás` / `Manter aberta`], `auto_fullscreen_on_dispatch`, `split_preset`).

- [ ] **Step 1: Testes que falham:** `parse_node_version` + `LineFramer` em Rust; sidebar com 7 itens; `Ctrl+K` troca visão; fallback `pt-BR → en`; `StatusBanner` `node_missing`; `SettingsModal` salva `gemini_dock.onUndock`.
- [ ] **Step 2:** `cargo test` + `pnpm vitest run apps/desktop` → FAIL → implementar → PASS.
- [ ] **Step 3 (manual):** `pnpm --filter desktop tauri dev` → status `ready` e `hs status` respondendo.
- [ ] **Step 4:** Commit `feat(desktop): tauri shell, core supervisor, pipe proxy, navigation and settings`.

### Task 1.7: Visão Geral & Radar de Cotas (M)

**Files:** Create `apps/desktop/src/views/overview/{OverviewView.tsx, QuotaCard.tsx, AttestationCard.tsx, formatQuota.ts}` · Test `formatQuota.test.ts`, `QuotaCard.test.tsx`.

- [ ] **Step 1: Testes que falham:** `formatQuota` (`62% usado`, `Indisponível` com última leitura/idade/motivo, nunca `0%` em `unavailable` ou `not_applicable`, `tone: 'crit'` ≥ 90%).
- [ ] **Step 2:** FAIL → implementar cards por provedor/janela + `AttestationCard` → PASS.
- [ ] **Step 3:** Commit `feat(desktop): overview with three-state quota radar and attestations`.

### Task 1.8: Índice, busca e leitura de arquivos em Rust (M)

**Files:** Create `apps/desktop/src-tauri/src/fs/{index.rs, search.rs, read.rs, watch.rs}` (testes em cada módulo).

- [ ] **Step 1: Testes que falham:** `.gitignore` e `node_modules` excluídos; `"rdm"` ranqueia `README.md`; `../fora.txt` → `PathEscapes`; `accented path` (`Relatórios de planejamento/ação.md`) achado por `"acao"` e lido; NUL → `binary: true`; 3 MiB → `truncated: true`.
- [ ] **Step 2:** FAIL → implementar (`ignore::WalkBuilder`, `nucleo-matcher`, debounce 300 ms) → PASS.
- [ ] **Step 3:** Commit `feat(desktop): rust file index, fuzzy search and scoped reader`.

### Task 1.9: Serviço Git no core (M)

**Files:** Create `packages/core/src/git/{git.ts, status.ts, diff.ts, worktrees.ts, tree-hash.ts}` · Test `*.test.ts`.

- [ ] **Step 1: Testes que falham:** modified/added/deleted/renamed/untracked; `accented filename` (`docs/ação.md`); binário → `added: null`; `treeStateHash` sensível a untracked e estável sem mudanças.
- [ ] **Step 2:** FAIL → implementar via `spawnSafe` + `resolveCommand('git')` → PASS. Ligar RPCs `git.*`.
- [ ] **Step 3:** Commit `feat(core): git status, diff, worktrees and tree-state hash`.

### Task 1.10: Explorador Agent-Aware, só leitura (G)

**Files:** Create `apps/desktop/src/views/explorer/{ExplorerView.tsx, ChangesMode.tsx, MapMode.tsx, TreeMode.tsx, groupByRole.ts, FileViewer.tsx, DiffViewer.tsx, MarkdownView.tsx, MermaidBlock.tsx, openInVsCode.ts}` · Test `*.test.ts(x)`.

- [ ] **Step 1: Testes que falham:** `groupByRole` (specs/tests/config/interface/core/other); `MarkdownView` sanitiza `<script>`; fence `mermaid` chama `MermaidBlock`; `ChangesMode` mostra badge `?` para untracked; `openInVsCode` codifica caminho com espaços/acentos em `vscode://file/...`.
- [ ] **Step 2:** FAIL → implementar (CodeMirror 6 read-only + `MergeView` + `Ctrl+P`) → PASS.
- [ ] **Step 3:** Commit `feat(desktop): agent-aware explorer with changes, map and tree modes`.

### Task 1.11: Configuração de projeto, parser da Spec e tarefas mínimas (M)

**Files:** Create `packages/core/src/project/config.ts`, `packages/core/src/spec/{parse.ts, status.ts}`, `packages/core/src/tasks/service.ts` · Test `*.test.ts`.

- [ ] **Step 1: Testes que falham:** `[ ]`/`[x]` com id e linha; `[x]` sem evidência → `done_unverified`; run `passed` no mesmo `treeStateHash` → `done_verified`; hash antigo → `verified_stale`; `createTask` grava `baseline_changes_json`.
- [ ] **Step 2:** FAIL → implementar e ligar RPCs `spec.status`, `tasks.create/list` → PASS.
- [ ] **Step 3:** Commit `feat(core): project config, spec parser with evidence status and tasks`.

### Task 1.12: Script Registry + runner (P)

**Files:** Create `packages/core/src/scripts-registry/{manifest.ts, registry.ts, runner.ts}`, `packages/scripts/src/cli.ts` · Test `runner.test.ts`.

- [ ] **Step 1: Testes que falham:** args inválidos bloqueiam execução; saída fora do schema → `error`; script `readOnly` que escreve → `quarantined` e bloqueado na 2ª chamada; timeout mata árvore e grava `wall_ms`.
- [ ] **Step 2:** FAIL → implementar (scripts embutidos v0.1: `verify.bundle`, `report.build`, `routing.apply`, `git.diff-summary`, `spec.status`) → PASS.
- [ ] **Step 3:** Commit `feat(core): script registry with schema-validated, read-only-verified runner`.

### Task 1.13: `verify-bundle` vinculado a SHA e estado da árvore (M)

**Files:** Create `packages/scripts/src/verify-bundle/{index.ts, config.ts, junit.ts}` · Test `index.test.ts`, `junit.test.ts`.

- [ ] **Step 1: Testes que falham:** todos passam → `passed` com `headSha`; falha continua se `fail_fast=false`; edição durante execução → `stale`; JUnit lista `<skipped/>`; timeout mata árvore; sem `verify.yaml` → `VERIFY_CONFIG_MISSING`; `cwd with spaces` funciona.
- [ ] **Step 2:** FAIL → implementar, registrar e ligar `verify.run` → PASS.
- [ ] **Step 3:** Commit `feat(scripts): SHA-bound verify-bundle with junit skipped detection`.

### Task 1.14: `report.build` + visão "Tarefas & Relatórios" (G)

**Files:** Create `packages/scripts/src/report-build/{index.ts, render-md.ts, symbols.ts}`, `packages/scripts/test/golden/report-*.md`, `apps/desktop/src/views/tasks/{TasksView.tsx, TaskDetail.tsx, SpecStatusList.tsx, ReportView.tsx}` · Test `*.test.ts(x)`.

- [ ] **Step 1: Testes que falham:** golden Markdown; untracked em seção própria; baseline separado das alterações da tarefa; verificação em hash antigo marcada `stale`; resumo de 200 tokens marcado "acima do alvo de 120 tokens" e **nunca truncado**; `extractSymbols` (rotulado heurístico regex); `SpecStatusList` mostra "marcado sem evidência"; `TasksView` renderiza progresso do `verify.run`.
- [ ] **Step 2:** FAIL → implementar, registrar e ligar `report.build` → PASS.
- [ ] **Step 3:** Commit `feat(scripts): deterministic post-task report and tasks view`.

### Task 1.15: Routing Studio v0 + `routing.apply` (M)

**Files:** Create `packages/scripts/src/routing-apply/{index.ts, render-active.ts}`, `packages/core/src/routing/service.ts`, `apps/desktop/src/views/routing/{RoutingView.tsx, MatrixEditor.tsx}` · Test `*.test.ts(x)`.

- [ ] **Step 1: Testes que falham:** YAML inválido não grava nada; `fable` em `claude:pro` → `fable_on_pro`; `active-routing.md` ≤ 1.200 chars com `v1`; duas aplicações concorrentes geram versões 1 e 2; nenhum `.tmp` sobra; `MatrixEditor` destaca célula inválida.
- [ ] **Step 2:** FAIL → implementar (catálogo T1.2 + `gpt-6-luna` se habilitado; botão "Aplicar (0 tokens)") → PASS.
- [ ] **Step 3:** Commit `feat: routing studio v0 with atomic zero-token routing.apply`.

### Task 1.16: Chat Central, Camada 0 (M)

**Files:** Create `packages/core/src/chat-l0/{intents.ts, answer.ts}`, `apps/desktop/src/views/dispatcher/{ChatCentral.tsx, AnswerCard.tsx, QuickChips.tsx}` · Test `intents.test.ts`, `answer.test.ts`.

- [ ] **Step 1: Testes que falham:** `"quanto tenho disponível?"` → `quota`; `"o que mudou?"` → `changes`; `"o que foi validado?"` → `validated`; `"o que falta na Spec?"` → `pending`; toda resposta traz `asOf` + `sources`; `validated` avisa se HEAD difere da última run; `unknown` devolve chips **sem chamar LLM**.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Commit `feat: zero-quota chat central layer 0`.

### Task 1.17: Release v0.1 + métricas de leveza + **Gate v0.1** (P)

**Files:** Create `tools/bench/measure.ps1`, `.github/workflows/release.yml`, `docs/releases/v0.1.md`, `docs/qa/v0.1-checklist.md`.

- [ ] **Step 1:** `pnpm --filter desktop tauri build` → NSIS. Rodar `measure.ps1` 3× (`installer_bytes`, `clean_download_bytes`, `ram_tree_mb` após 60 s ocioso, `cold_start_ms` até `first-useful-data`) e registrar mediana em `docs/releases/v0.1.md`.
- [ ] **Step 2 (QA manual):** responder "quanto tenho disponível?", "o que mudou?", "o que foi validado?" e "o que falta na Spec?" num projeto real sem abrir os 3 CLIs e sem gastar tokens.
- [ ] **Step 3:** **Parar para o Gate v0.1.** Tag `v0.1.0` só com confirmação.

---

### v0.2 — Dispatcher, Prompt Lab, Gemini Dock e Handoff (1º marco público)

> Expanda cada tarefa em passos TDD antes de executá-la com base nas fixtures reais da M0 (ver "Como executar", item 3).

**T2.1 Gemini Dock: Auto-Layout Windows 11 + Docked Compact Mode + Auto-Tela Cheia (M)**
- **Files:** `apps/desktop/src-tauri/src/gemini_dock/{target.rs, layout.rs, windows.rs, state.rs}`, `apps/desktop/src/views/promptlab/GeminiDockPanel.tsx`, `apps/desktop/src/components/DockBar.tsx`.
- **Interfaces:**
  - `detect_gemini_target(reg: &dyn RegistryReader, apps: &dyn StartAppsSource) -> GeminiTarget` (`DesktopPwa{app_id} | BrowserAppWindow{browser_exe, profile_dir} | BrowserTab`, URL `https://gemini.google.com/app`);
  - `adaptive_ratio(work_logical_w: u32, preset: SplitPreset) -> f32` (`auto` → `0.58` se ≥ 1600 px, `0.52` se < 1600 px);
  - `split_layout(work: Rect, ratio_left: f32) -> (Rect, Rect)` e `compensate_dwm_frame(r: Rect, insets: Insets) -> Rect` (funções puras);
  - `find_gemini_window(en: &dyn WindowEnumerator, exe_names, exclude: &HashSet<isize>, timeout) -> Option<isize>` (título `(?i)gemini`, nunca por PID do launcher);
  - `DockState { docked: bool, saved_was_maximized: bool, saved_normal_rect: Option<Rect>, gemini_hwnd: Option<isize> }`;
  - Comandos Tauri de D.4: `gemini_dock_open` (salva geometria → `SW_RESTORE` em ambos → posiciona com `rcWork` + insets DWM → emite `dock://state { docked: true }`), `gemini_dock_undock(action)` (executa `minimize` [`SW_MINIMIZE`, padrão], `keep_behind` ou `leave_open` no Gemini + restaura/maximiza Harness Studio + emite `dock://state { docked: false }`), `gemini_dock_redock` e `gemini_dock_focus`.
- **UI (Docked Compact Mode):** ao receber `dock://state { docked: true }`, a sidebar colapsa para rail de `56 px`, o Dispatcher empilha verticalmente e exibe a `DockBar` com `[Copiar contexto → Gemini]`, `[Trazer resposta (Ctrl+Alt+H)]`, `[↔ Reencaixar]`, `[⤢ Tela Cheia]` e o aviso de cota *"separada do Antigravity (observado, sem garantia contratual)"*.
- **Testes de aceite:**
  - `adaptive_ratio(1920, Auto) == 0.58`, `adaptive_ratio(1280, Auto) == 0.52`;
  - `split_layout` + `compensate_dwm_frame` com insets `(7, 0, 7, 7)` produz bordas visíveis exatamente encostadas sem fresta;
  - `ProgId` `MSEdgeHTM` → `BrowserAppWindow(msedge.exe)`; `FirefoxURL` → `BrowserTab`;
  - `find_gemini_window` ignora janelas no `exclude` e reutiliza HWND estacionado quando `IsWindow == true`;
  - `undock` com `on_undock: 'minimize'` chama `SW_MINIMIZE` no Gemini e restaura `was_maximized` no Harness; com `'leave_open'` não altera o Gemini;
  - React em `docked: true` renderiza sidebar de `56 px` e `DockBar`.
- **QA manual:** Edge `--app=https://gemini.google.com/app` encaixa sem fresta no Windows 11; ao clicar em "Despachar", Gemini minimiza e Harness volta para tela cheia; ao clicar em "Elaborar no Gemini" novamente, o mesmo Gemini reabre sem criar aba duplicada.

**T2.2 Contexto sanitizado + inbox de rascunhos + atalho global `Ctrl+Alt+H` (M)**
- **Files:** `packages/scripts/src/sanitize-context/index.ts`, `packages/core/src/drafts/service.ts`, `apps/desktop/src/views/promptlab/ContextComposer.tsx`, registro do atalho em `lib.rs`.
- **Interfaces:** `sanitizeContext` exclui `.env*`, `*.{pem,key,pfx,p12}`, `id_rsa*`, `*secret*`, `credentials*` e arquivos gitignored; redige segredos e mascara `C:\Users\<nome>`; `drafts.import({origin: 'gemini_dock', text})` limita a 200 KB e grava status `new`. `Ctrl+Alt+H` lê o clipboard uma vez e cria rascunho no Dispatcher (nunca envia sozinho).
- **Testes de aceite:** `.env` excluído; `sk-ant-…` redigido e contado; > 200 KB → `too_large`; rascunho nunca dispara run.

**T2.3 Motor de runs + raw store + ledger + visão "Sessões" (M)**
- **Files:** `packages/core/src/runs/{engine.ts, ledger-writer.ts, raw-store.ts}`, `apps/desktop/src/views/sessions/{SessionsView.tsx, EventStream.tsx, LedgerTable.tsx}` (virtualizado com `@tanstack/react-virtual`).
- **Interfaces:** `startRun`, `recordTurnUsage` com `dedup_key = sha256(provider|native_session|turn_id|native_model_id|arithmetic)` e `ON CONFLICT DO NOTHING`, eventos `run.event`.
- **Testes de aceite:** `dedup on restart`; processo morto → `interrupted`; Codex marca `concurrency: 'suspected'`; 10.000 eventos renderizam < 200 nós no DOM.

**T2.4 Adaptador Codex (`codex-appserver`) (G)**
- **Files:** `packages/core/src/adapters/{types.ts, codex/adapter.ts}`.
- **Interfaces:** `AgentAdapter` usando bindings gerados, `guardedPeer`, `buildChildEnv`, `sandboxPolicy` read-only ou workspace-write.
- **Testes de aceite:** replay de todas as fixtures Codex; modelo inexistente → erro tipado; guard bloqueia métodos proibidos.

**T2.5 Adaptador Claude Code (`claude-streamjson`) (G)**
- **Files:** `packages/core/src/adapters/claude/{adapter.ts, args.ts}`.
- **Interfaces:** `buildClaudeArgs(r, caps)` gera `-p`, `--output-format stream-json`, `--input-format stream-json`, `--verbose`, `--model <id>`; em `read-only`, inclui **`--restricted --permission-mode plan --tools "Read,Grep,Glob"`** quando `caps.restrictedFlag === 'supported'` (e `--permission-mode plan --tools "Read,Grep,Glob"` no fallback), mais `--settings <tmp>` quando precisar passar config sob `--restricted`, `--mcp-config` opcional e `--permission-prompt-tool mcp__hs__permission_prompt` (v0.3).
- **Testes de aceite:** args read-only incluem `--restricted` + `plan` + `--tools` quando suportado e fazem fallback limpo quando não suportado; `fable` em `claude:pro` bloqueado antes do spawn; `ANTHROPIC_API_KEY` ausente no filho; replay das fixtures C-P1/P2/P3 bate com `expected`.

**T2.6 Adaptador Antigravity (`agy-acp` e `agy-headless`) (G)**
- **Files:** `packages/core/src/adapters/antigravity/{acp.ts, headless.ts}`.
- **Interfaces:** ACP via SDK (`session/new`, permission requests, `session/cancel`); headless com delta acumulado (M0.7). Sem atestado `AI Credit Overages = Never`, despacho bloqueado.
- **Testes de aceite:** replay fixtures; soft-deny no stderr → `tool_denied`, nunca sucesso; ACP marca `thirdPartyModels: unsupported`.

**T2.7 Pré-voo, Precision Mode e filtro de saída na borda (M)**
- **Files:** `packages/scripts/src/{preflight/index.ts, output-filter/index.ts}`, `packages/core/src/prompts/precision-mode.ts`.
- **Testes de aceite:** log de 5.000 linhas com 3 falhas preserva 100% das falhas + stack traces + `[raw: <rawRef>]`; pré-voo ≤ 4.800 chars; Precision Mode ≤ 320 chars injetado só no turno 1.

**T2.8 Insights + Smart Prompt Dispatcher + Gatilho de Auto-Tela Cheia (G)**
- **Files:** `packages/core/src/insights/{engine.ts, classify.ts}`, `apps/desktop/src/views/dispatcher/{Dispatcher.tsx, InsightCard.tsx, PromptEditor.tsx}`.
- **Interfaces:** `suggestClass`, `rankCandidates` (ordem da Global Constraints; `dispatch.preview` p95 < 100 ms). Ao clicar em **Despachar** estando com o Gemini Dock aberto e `settings.gemini_dock.autoFullscreenOnDispatch === true`, chama `gemini_dock_undock(settings.gemini_dock.onUndock)` antes de abrir a visão de execução.
- **Testes de aceite:** cache nunca supera folga de cota; provedor fora da allowlist desabilitado; revisão independente nunca reusa sessão; `dispatch.preview` p95 < 100 ms; despacho com `docked=true` chama `gemini_dock_undock('minimize')` conforme config.

**T2.9 Prompt Lab interno = sessões read-only nos 3 CLIs + "Promover" (M)**
- `promptlab.open({provider})` = `startRun` com `purpose: 'prompt_lab'`, `permissionProfile: 'read-only'` e classe `N1`. Botão "Promover para Dispatcher" copia resposta como rascunho.
- **Teste de aceite:** sessão de Prompt Lab nunca recebe `workspace-write`.

**T2.10 `harness-bridge` MCP + Handoff Capsule + revisão cruzada (G)**
- **Files:** `packages/core/src/bridge/{server.ts, tools.ts}`, `packages/core/src/handoff/{capsule.ts, render.ts}`.
- **Ferramentas:** `hs_peers_status`, `hs_handoff_read`, `hs_submit_review`, `hs_run_script` (só `n0` e `readOnly`), descrições ≤ 1.800 chars; profundidade máxima 2; allowlist por projeto. `HandoffCapsule v1` ≤ 2.500 chars.
- **Testes de aceite:** orçamento de descrições; profundidade 2 recusada; revisão sempre em run nova; soma do ledger da tarefa sem duplicação.

**T2.11 Demo pública reproduzível + Gate v0.2 (P)**
- `tools/demo/v0.2-demo.md`: fluxo completo — opcionalmente elaborando o prompt no Gemini Dock (auto-tela cheia ao despachar), executando tarefa N2 no provedor A, revisão independente no provedor B via cápsula, e fechamento com `report.build` conferível contra Git e testes, sem duplicação no ledger.
- Gravar GIF e rodar `measure.ps1`. **Parar para o Gate v0.2.**

---

### v0.3 — Escrita em worktrees, Orquestrador e roteamento dinâmico

**T3.1 Worktrees + lock de escritor único (M):** `packages/core/src/worktrees/{manager.ts, locks.ts}`. Lock transacional em `worktree_locks`, heartbeat 10 s, TTL 60 s. **Aceite:** 2º escritor `blocked`; múltiplos leitores `read-only` permitidos; lock de PID morto liberado após TTL.

**T3.2 Runs com escrita + cartões de aprovação unificados (G):** server requests do Codex, `session/request_permission` do ACP e `--permission-prompt-tool` do Claude (`hs_permission_prompt` no bridge) → `ApprovalCard` resolvido por `approvals.resolve`. **Aceite:** `decline` mantém arquivo intacto nos 3 provedores; merge para `main` sempre exige clique humano.

**T3.3 Propagação de política sem quebrar cache (M):** quando `session.lastPolicyVersion < current`, adaptador anexa ao fim do próximo prompt `[Policy Update v<N>: <resumo ≤ 2 linhas>]`; `hs_peers_status` retorna versão atual. **Aceite:** prefixo anterior idêntico byte a byte; nenhum arquivo de instrução raiz tocado.

**T3.4 Orquestrador configurável (G):** `orchestrator/{service.ts, budget.ts}`. Modos `copilot` e `semi_autonomous` (leituras/revisões no orçamento; escrita e merge sempre pedem aprovação). **Aceite:** orçamento esgotado bloqueia delegação; `semi_autonomous` nunca escreve sem aprovação.

**T3.5 Impasse + rewind assistido (P):** 3 falhas com mesma assinatura param a run, registram `task.impasse` e oferecem `git stash`/`git restore` assistido com prévia. **Aceite:** zero rewind automático; prévia lista exatamente o que será desfeito.

**T3.6 Radar de cache, afinidade e calibração (G):** radar `🔥/⏳/❄️` (TTL 5m/1h no Claude; `estimated_heuristic` nos demais); desempate por cache só ativa por projeto após experimento pareado (`experiments/`, ≥ 10 pares, mediana + IC 95% bootstrap). Aviso passivo de janela 5h expirando vem desligado por padrão. **Aceite:** relatório reproduzível pela semente.

**T3.7 Cockpit de Sessões com PTY opcional (M):** xterm.js + `portable-pty` para rodar `claude`, `codex` e `agy` interativos no app. Coletor `statusLine` opt-in, com backup e encadeamento da statusline existente. **Aceite:** fechar aba mata árvore; zero escrita em `~/.claude` sem confirmação.

**T3.8 Release v0.3 + benchmark (P):** métricas de leveza, consumo total até o aceite (incluindo tentativas descartadas), tempo de revisão humana e reaberturas. Avaliar Node SEA (A10).

**Backlog pós-v0.3 (Faixas 2/3 da spec §6, só com experimento pareado):** escalonamento de esforço (#2), multiplexador MCP (#9), slicer AST/LSP (#10), auditor de contexto (#11), mapa do repositório (#15), compactação em fronteira (#17), Chat Camada 1 com micro-IA local, AI Memory para handoffs/ADRs e Self Learning em modo proposta.

---

## Parte F — Rastreabilidade spec v3 → plano v2

| Spec v3 / Decisão do Autor | Tarefas |
|---|---|
| §0 reconciliação (delta agy, 3 estados, preços, `/usage`, SIWC, matriz, single-writer, bootstrapper) | M0.7, T1.5, T1.2, M0.4/M0.5, ADR-002, T1.15, T3.1/T3.5, T1.6/T1.17 |
| §1 princípios & §2 conformidade legal / guarda de cobrança | Global Constraints, T1.3, M0.2–M0.5, ADR-005/006/011, Parte B |
| §3.1 catálogo versionado · §3.2 matriz + calibração | T1.2 · T1.15 (padrão D.5) + T3.6 |
| §4.1 as 7 visões + Settings | T1.6; 1=T1.7 · 2=T1.16+T2.8 · 3=T1.8–T1.10 · 4=T1.11–T1.14+T3.2 · 5=T1.15+T3.3/T3.4 · 6=T2.1/T2.2/T2.9 · 7=T2.3+T3.7 |
| §4.2 roteamento 0 tokens + propagação | T1.15, T3.3 |
| §4.3 explorador agent-aware | T1.8, T1.9, T1.10 |
| §4.4 dispatcher, orquestrador e ordem de decisão | T2.8, T3.4 |
| **Decisão v2:** Gemini Dock (auto-layout Windows 11 + Compact Mode + auto-tela cheia + minimizar configurável) | **Parte B**, T1.6 (configs), T2.1, T2.2, T2.8 |
| §4.6 Chat Central + relatórios | T1.16, T1.13, T1.14 |
| §5 telemetria | M0.7, T1.5, T2.3–T2.6 |
| §6 Faixa 1 (Script Registry/N0, #1, #3, #7, #8, #12, #14, #16) | T1.12, T2.7, T1.13, T1.14, T2.7, T2.7, T2.10, T1.16 |
| §6 Faixas 2 e 3 | T3.5, T3.6, Backlog |
| §7 roadmap e leveza | Fases M0–v0.3, T1.17, T2.11, T3.8 |

## Fontes verificadas ao vivo (03/12/2026)

- **Claude Code CLI Reference (linha 128 — `--restricted`, `v2.1.248+`; `--permission-mode`, `--tools`):** `https://code.claude.com/docs/en/cli-reference.md`
- **Claude Pro/Max limites compartilhados com Claude Code:** `https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan`
- **OpenAI limites compartilhados ChatGPT ↔ Codex (12/2026):** `https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits`
- **Google Antigravity Terms (Cláusula 6, 01/12/2026) & CLI Headless:** `https://antigravity.google/terms` · `https://antigravity.google/docs/cli/headless`
- **Fórum Google (cota separada Gemini app × Antigravity — não oficial):** `https://discuss.ai.google.dev/t/ag-gemini-cuota-on-pro-plan/146971`
- **Tauri v2 Windows Installer (`downloadBootstrapper`):** `https://v2.tauri.app/distribute/windows-installer/`

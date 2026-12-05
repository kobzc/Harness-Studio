# ADR-0012 — Gemini Dock (Janela Encaixada Windows 11 com Auto-Layout DWM)

- **Status:** Aprovada com ressalvas (Gate M0 — 2026-12-04)
- **Data:** 2026-12-04

## Contexto

Desenvolvedores frequentemente refinam ideias, requisitos e prompts no chatbot web antes de despachar tarefas para os harnesses de código. Contudo, a análise contratual e empírica consolidada na especificação mostrou:
- **ChatGPT Web e Claude Web** compartilham exatamente a mesma franquia de cota dos respectivos CLIs (`officialChatSharesQuota: supported` — Codex desde 12/2026 e Claude continuamente). Conversar neles não economiza cota frente ao Prompt Lab nativo read-only.
- No **Google AI Pro**, relatos consistentes no fórum oficial indicam que o **Gemini Web (`gemini.google.com`)** opera em pool separado do Antigravity (`officialChatSharesQuota: unknown`, sem SLA formal).
- Embutir `gemini.google.com` via `<iframe>` ou WebView Tauri falha por `X-Frame-Options`/CSP e bloqueio de login OAuth do Google (além de exigir cookies no app, violando ADR-005). `SetParent` entre processos no Windows não é suportado pela Microsoft e gera bugs de foco/DPI/GPU. Automação de UI, injeção de teclas ou leitura de DOM violam os termos de uso.

## Decisão

Adotar o **Gemini Dock** (v0.2) exclusivamente para o **Gemini Web (`https://gemini.google.com/app`)**, excluindo ChatGPT Web e Claude Web/Desktop do dock dedicado:

1. **Abertura via navegador padrão Chromium já logado (ou PWA instalado):** detectar PWA do Gemini (`Get-StartApps`) ou o navegador Chromium padrão no registro (`HKCU\...\UrlAssociations\https\UserChoice`: `msedge.exe`, `chrome.exe`, `brave.exe`, `vivaldi.exe`, `chromium.exe`) e lançar `--app=https://gemini.google.com/app` (e `--profile-directory` opcional), aproveitando a sessão já autenticada pelo usuário sem tocar em cookies.
2. **Descoberta segura de HWND no Windows:** como Edge/Chrome `--app=` apenas delegam ao processo principal e encerram o PID recém-criado, localizar o HWND por snapshot pré/pós-launch filtrando executável esperado + título `(?i)gemini` (nunca por PID).
3. **Encaixe pixel-perfect Windows 11 (`rcWork` + DWM insets):** salvar geometria anterior do Harness (`was_maximized`, `normal_rect`), chamar `ShowWindow(..., SW_RESTORE)` antes de `SetWindowPos`, respeitar área útil do monitor (`GetMonitorInfoW` `rcWork`) e compensar bordas invisíveis via `GetWindowRect - DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)` com proporção adaptativa (`58% / 42%` se largura lógica ≥ 1600 px, `52% / 48%` se < 1600 px, configurável via `splitPreset`).
4. **Docked Compact Mode no React:** evento `dock://state` colapsa a barra lateral para rail de `56 px` e empilha o Dispatcher para manter legibilidade confortável lado a lado.
5. **Clipboard sanitizado + retorno automático à tela cheia:** botão *Copiar contexto* redige segredos antes de ir ao clipboard e nunca envia prompts sozinho; ao clicar em **Despachar Prompt** (com `autoFullscreenOnDispatch: true`) ou **Tela Cheia**, aplica `onUndock` configurado (`minimize` por padrão via `SW_MINIMIZE`, ou `keep_behind` / `leave_open`) e restaura/maximiza o Harness Studio. Exibir aviso transparente na UI de que o pool separado do Gemini Web é observado, sem garantia contratual.

## Consequências

- **Positivas:**
  - Permite brainstorming zero-cota fora da franquia dos 3 harnesses de código sem violar termos de uso, OAuth ou ADR-005.
  - Experiência visual fluida e sem frestas no Windows 11, retornando automaticamente ao foco completo ao despachar.
- **Negativas / Trade-offs:**
  - Específico para Windows 11 Win32/DWM (requer adaptação caso haja porte futuro para macOS/Linux).
  - Transferência de texto entre Gemini e Dispatcher permanece explícita pelo usuário (clipboard sanitizado / atalho `Ctrl+Alt+H`), sem automação de DOM.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **`<iframe>` ou WebView2 embarcada com `gemini.google.com`** | Bloqueada por `X-Frame-Options`/CSP, Google OAuth e armazenamento local de cookies (viola ADR-005). |
| **`SetParent` Win32 entre processos** | Sem suporte Microsoft; instável em foco, teclado, escala DPI e renderização Chromium. |
| **Incluir ChatGPT Web / Claude Web ou `hs-companion` no Claude Desktop** | Compartilham cota com os CLIs respectivos (zero ganho de franquia frente ao Prompt Lab nativo read-only). |
| **Injeção de teclas, leitura de DOM ou `?prompt=` na URL** | Viola termos ("acesso automatizado"), `?prompt=` é ignorado pela SPA e exporia código em histórico/logs. |

## Ressalva do Gate M0 (Condição Obrigatória)

- **Ressalva #3 — Ausência de garantia contratual / SLA na separação de cotas:** não existe garantia contratual nem SLA formal de que o Gemini Web (`gemini.google.com`) opere sempre em pool separado do Google Antigravity (`officialChatSharesQuota: unknown`). A interface (`DockBar`, `GeminiDockPanel` e textos de apoio na `T2.1`) e a documentação **NUNCA** podem apresentar o Gemini Dock como caminho garantido de consumo zero — devendo sempre explicitar que a separação de cota é observada empiricamente/comunitariamente, sem garantia contratual.

## Evidências M0

- Contrato de configurações já consolidado em [`packages/protocol/src/settings.ts`](../../packages/protocol/src/settings.ts) (`GeminiDockSettingsSchema` com defaults `{ onUndock: 'minimize', autoFullscreenOnDispatch: true, splitPreset: 'auto', preferredBrowserProfile: null }`).
- Seed de `officialChatSharesQuota` em [`packages/core/src/capabilities/seed.ts`](../../packages/core/src/capabilities/seed.ts) (`codex: supported`, `claude: supported`, `antigravity: unknown`).

# ADR-0005 — Autenticação Delegada aos Binários Nativos (Zero Credenciais no App)

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

O Harness Studio coordena até três assinaturas pagas de fornecedores distintos (OpenAI ChatGPT/Codex, Google AI Pro / Antigravity e Anthropic Claude Pro/Max). Cada fornecedor proíbe extração de tokens OAuth de assinatura, armazenamento de cookies de sessão em apps de terceiros, wrappers de autenticação ou uso de `setup-token` / `chatgptAuthTokens` para intermediar sessões de terceiros.

Ao mesmo tempo, o app precisa detectar quando um binário está deslogado para exibir um estado claro (`blocked:auth`) e orientar o usuário a autenticar-se diretamente na ferramenta oficial, sem jamais confundir ausência de login com `0%` de cota ou acionar chaves de API pagas presentes no ambiente.

## Decisão

1. **Login exclusivamente nativo:** cada usuário instala e autentica os binários oficiais diretamente por seus fluxos próprios (`codex login`, `agy` login Google, `claude auth login`).
2. **Zero leitura, guarda ou transporte de credenciais:** o Harness Studio **nunca** lê, copia, armazena ou transmite arquivos de credenciais (`auth.json`, `~/.claude/.credentials*`, token store do Windows, cookies do navegador ou keyring), nem captura fluxos OAuth.
3. **Métodos e fluxos proibidos:** proibidos `chatgptAuthTokens`, `claude setup-token`, Agent SDK com OAuth de assinatura, proxies de tráfego/MITM e WebViews embarcadas com login web de `gemini.google.com`, `chatgpt.com` ou `claude.ai`.
4. **Diagnóstico estruturado de ausência de auth (`blocked:auth`):** quando `CODEX_HOME` não possui conta (`requiresOpenaiAuth: true`, `hasAccount: false` em `P11`/`N4`), `CLAUDE_CONFIG_DIR` retorna `api_error: "no_credential"` (`C-N1`) ou `agy` retorna falha de autenticação, o adaptador mapeia para estado explícito `blocked:auth` e instrui o login no CLI correspondente.
5. **Redação automática de logs:** `NdjsonRecorder` e `redact()` garantem que quaisquer cabeçalhos `Bearer`, tokens acidentais ou e-mails que apareçam em stderr/stdout sejam mascarados antes da gravação em `raw/` e nunca cheguem a `fixtures/`.

## Consequências

- **Positivas:**
  - Conformidade integral com os termos de uso dos 3 provedores e risco nulo de vazamento de segredos de assinatura pelo banco `harness.db` ou logs do app.
  - Diagnóstico limpo e testado (`P11`, `N4`, `C-N1`) sem fallback silencioso para chaves de API.
- **Negativas / Trade-offs:**
  - O usuário precisa rodar os comandos iniciais de login em cada CLI oficial antes de despachar runs no Harness Studio (onboarding BYO-CLI).
  - O Gemini Dock depende da sessão já autenticada no navegador Chromium padrão do usuário (ou PWA instalado).

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Ler `auth.json` / keyring / tokens OAuth e reenviar via SDK ou `chatgptAuthTokens`** | Viola termos de uso da Anthropic, OpenAI e Google e cria superfície crítica de exposição de credenciais. |
| **Usar `claude setup-token`** | Proibido no plano e incompatível com leitura de perfil/uso da assinatura (`user:profile`). |
| **Embutir `gemini.google.com` em WebView Tauri com cookies próprios** | Bloqueado por OAuth do Google e exigiria armazenar cookies de sessão dentro do app. |

## Evidências M0

- Codex `P11` / `N4` (`CODEX_HOME` vazio → `blocked:auth`): [`docs/m0/codex-results.md`](../m0/codex-results.md).
- Claude `C-N1` (`CLAUDE_CONFIG_DIR` vazio → `api_error: "no_credential"`, `anthropicApiKeyPresentInChildEnv: false`): [`docs/m0/claude-results.md`](../m0/claude-results.md).
- Redator e higiene de fixtures sem e-mails/tokens: [`packages/core/src/raw/redact.test.ts`](../../packages/core/src/raw/redact.test.ts) e [`packages/core/test/fixtures-hygiene.test.ts`](../../packages/core/test/fixtures-hygiene.test.ts).

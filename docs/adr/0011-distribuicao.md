# ADR-0011 — Distribuição Open Source, Modelo BYO-CLI, Leveza e Propriedade Intelectual

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

O Harness Studio nasce como projeto open source voltado para desenvolvedores no Windows 11 x64 que já possuem assinaturas próprias nos provedores de IA. Para manter sustentabilidade jurídica, confiança técnica e adoção na comunidade (*Build in Public*), o modelo de empacotamento e licenciamento precisa evitar três armadilhas comuns:
1. Empacotar ou modificar binários proprietários/oficiais dos fornecedores (`codex`, `agy`, `claude`), o que violaria licenças e termos de serviço.
2. Inflar o instalador Windows com `offlineInstaller` de ~127 MB do WebView2 quando o Windows 11 já traz WebView2 Evergreen nativo.
3. Usar nomes ou marcas registradas dos provedores (Claude, Anthropic, OpenAI, ChatGPT, Codex, Gemini, Google) no nome ou identidade visual do produto.

## Decisão

1. **Licença Open Source `Apache-2.0`:** repositório publicado sob Apache-2.0 (mantendo reversibilidade pelo autor até o primeiro push público).
2. **Modelo estritamente BYO-CLI / BYO-Subscription:** o Harness Studio nunca distribui, empacota, modifica nem intermedia os binários `codex`, `agy` ou `claude`. O usuário instala e autentica os CLIs oficiais em sua própria máquina e o core apenas os detecta no `PATH` / locais padrão.
3. **Empacotamento Tauri v2 com `webviewInstallMode = "downloadBootstrapper"`:** nunca usar `offlineInstaller` (~127 MB). Em Windows 11, isso adiciona **`0 MB`** extras ao instalador NSIS mantendo compatibilidade caso falte WebView2 em ambiente legado.
4. **Orçamento mensurável em toda release:** toda release mede e publica 4 indicadores reais: (a) tamanho do instalador, (b) download total em máquina limpa, (c) RAM da árvore completa de processos (`Tauri` + `WebView2` + `harness-core` + CLIs ativos), e (d) tempo até o primeiro dado útil (*cold start*).
5. **Política de marcas:** nome, repositório e ícone do Harness Studio não utilizam "Claude", "Anthropic", "OpenAI", "ChatGPT", "Codex", "Gemini" nem "Google". Nomes de fornecedores aparecem apenas de forma descritiva na UI e documentação, sem uso de logotipos proprietários.

## Consequências

- **Positivas:**
  - Instalador enxuto e compatível com os termos de uso de OpenAI, Google e Anthropic.
  - Transparência objetiva de leveza em cada release, evitando regressões silenciosas de RAM ou tamanho de pacote.
- **Negativas / Trade-offs:**
  - Exige que o usuário possua Windows 11 com WebView2 (já nativo) ou conexão na primeira instalação caso ausente, além de Node ≥ 24.14 e os CLIs oficiais desejados.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **`offlineInstaller` no NSIS do Tauri** | Adiciona ~127 MB desnecessários para o público-alvo Windows 11. |
| **Empacotar binários ou runtimes modificados dos provedores** | Viola termos dos fornecedores (Spec §2) e quebra atualizações oficiais de segurança/modelos dos CLIs. |
| **SaaS hospedado ou proxy centralizado de assinaturas** | Proibido pelos termos dos três fornecedores. |

## Evidências M0

- [`LICENSE`](../../LICENSE) Apache-2.0 e estrutura monorepo em [`package.json`](../../package.json) / [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml).
- Descoberta de versões reais instaladas nativamente pelo usuário em `C:\hs-poc\evidence\2026-12-04\E0.md`.

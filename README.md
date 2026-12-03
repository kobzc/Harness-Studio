# Harness Studio

Plano de controle local open source (BYO-CLI / BYO-Subscription) para desenvolvedores que operam múltiplas assinaturas e harnesses oficiais de linha de comando em um único fluxo governado.

## Visão geral

O **Harness Studio** preserva os harnesses oficiais não modificados instalados e autenticados pelo próprio usuário (`codex` da OpenAI Codex, `agy` do Google Antigravity e `claude` da Anthropic Claude Code), oferecendo:

- **Orquestração e roteamento governados** via daemon local (`harness-core`) e barramento MCP (`harness-bridge`);
- **Observabilidade transparente** com separação entre consumo de tokens por tarefa, variação de cota observável e custo teórico equivalente de API;
- **Proteção ativa contra cobrança extra automática** (`allow_additional_billing=false` por padrão).

> **Nota sobre marcas:** Harness Studio é um projeto independente e não afiliado às empresas citadas. Nomes de ferramentas e provedores aparecem apenas de forma descritiva para indicar compatibilidade com as CLIs instaladas localmente pelo usuário.

## Estrutura do monorepo

- `packages/` — pacotes compartilhados (contratos `@hs/protocol`, núcleo local e scripts determinísticos);
- `apps/` — aplicativo desktop Tauri v2 + React/TypeScript e CLI local;
- `tools/` — utilitários de apoio, homologação M0 e benchmarks;
- `docs/` — especificação consolidada (`docs/spec/`) e plano de implementação (`docs/plans/`).

## Pré-requisitos

- **Node.js** `>= 24.14.0`
- **pnpm** `12.26.0` (via Corepack)
- **Rust + Build Tools (Windows)** para builds futuros do aplicativo desktop Tauri

## Comandos principais

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
```

## Licença

Distribuído sob a licença [Apache-2.0](./LICENSE).

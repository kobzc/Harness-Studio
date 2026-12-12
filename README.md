# Harness Studio

Aplicativo local de código aberto para conversar com Codex, Claude Code e Antigravity usando as CLIs oficiais e as assinaturas existentes.

## Primeira conversa

1. Abra uma pasta ou escolha **Conversar** na tela inicial. No Dispatcher, selecione **Direto** e escolha o harness, o modelo e o esforço. Se necessário, faça login pela CLI oficial e verifique a conexão.
2. Com **Ler a pasta**, peça para ler um plano salvo no disco e discuta o conteúdo. Git, uma tarefa, uma Spec e uma política de roteamento são opcionais no Direto.
3. Para criar a Spec ou editar código, escolha **Aprovar cada edição** ou **Editar a pasta**. Confira o destino antes de aprovar. **Revogar acesso** interrompe o turno e impede novas leituras e escritas na pasta.
4. Para testes ou compilação, marque a opção de comandos no turno desejado. Cada execução pede confirmação. Os scripts do projeto rodam com as permissões do usuário. Autorize apenas projetos de confiança.
5. Retome a conversa em **Sessões** ou no **Agent Dock**. O **Zero-Cota** consulta as informações locais. O **Orquestrador** usa a política do Routing Studio.

Consulte o [relatório de validação do desktop](docs/qa/Auditoria-Funcional-2026-12-12.md) para distinguir os cenários simulados dos testes com CLIs instaladas.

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

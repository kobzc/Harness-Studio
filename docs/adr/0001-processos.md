# ADR-0001 — Topologia de Processos e IPC Local

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

O Harness Studio precisa orquestrar até três harnesses CLI oficiais (`codex`, `agy`, `claude`), manter banco SQLite e logs NDJSON persistentes, executar scripts locais determinísticos, servir o barramento MCP `harness-bridge` e entregar uma interface desktop leve no Windows 11 x64 com suporte a caminhos com espaços e acentos (ex.: `Relatórios de planejamento`). Além disso, uma CLI própria (`hs`) deve conseguir consultar status, cotas, verificações e políticas de roteamento mesmo fora da interface gráfica, usando o mesmo plano de controle.

No Windows, named pipes criados com configuração padrão podem conceder permissão de leitura a *Everyone*, exigindo camada explícita de autenticação no canal IPC. Além disso, o daemon precisa de runtime Node.js ≥ 24.14 para suportar `node:sqlite` nativo sem addons nativos nem compilação C++ por usuário.

## Decisão

Adotar arquitetura de **3 processos desacoplados**:

1. **Shell Desktop (`apps/desktop`, Tauri v2 / Rust):** UI em WebView2 + módulo Rust responsável por supervisionar o daemon `harness-core`, fazer proxy do named pipe para o frontend, executar indexação/busca de arquivos nativa (`ignore` + `nucleo-matcher`) e gerenciar o encaixe Win32/DWM do Gemini Dock.
2. **Daemon `harness-core` (`packages/core`, Node ≥ 24.14 ESM empacotado com `tsup` em `dist/main.mjs`):** dono único do estado (`SQLite WAL` + raw NDJSON), do guard de cobrança, dos adaptadores dos 3 harnesses, do Script Registry e do servidor `harness-bridge` MCP. Reiniciado pelo supervisor Rust com backoff `[1s, 2s, 4s]` e encerrado ao fechar o app.
3. **CLI `hs` (`apps/cli`):** cliente leve que conversa diretamente com o mesmo `harness-core` pelo mesmo canal IPC (com suporte a `--json`).

O canal IPC entre Rust/`hs` e `harness-core` usa **JSON-RPC 2.0 sobre NDJSON em named pipe local** (`\\.\pipe\harness-studio-<username>`), com handshake obrigatório `core.hello` como 1ª mensagem validando um **token aleatório de 32 bytes** armazenado em `%LOCALAPPDATA%\HarnessStudio\core.token`. Qualquer requisição antes do handshake ou com token inválido retorna `-32001` (`UNAUTHORIZED`). Todos os spawns de processos filhos pelo core usam vetor de argumentos sem shell (`spawnSafe`) com `taskkill /PID <pid> /T /F` em timeout (`killTree`).

## Consequências

- **Positivas:**
  - Estado, banco SQLite, locks de worktree e guard de cobrança permanecem centralizados em um único daemon (`harness-core`), evitando corrupção concorrente entre UI e CLI.
  - A UI Tauri v2 permanece leve em RAM/disco sem duplicar lógica de negócio em Rust e TypeScript.
  - A autenticação por token de 32 bytes em `core.hello` protege contra acesso local não autorizado no named pipe Windows.
- **Negativas / Trade-offs:**
  - O usuário precisa de Node.js ≥ 24.14 instalado na v0.1 (exibindo banner `node_missing` se ausente; empacotamento via Node SEA fica avaliado apenas para v0.3).
  - Requer protocolo explícito de versionamento (`protocolVersion: 1`) e gerenciamento de ciclo de vida do daemon pelo supervisor Rust.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Electron** | Peso elevado de memória e instalador (~100+ MB de Chromium duplicado); contraria a meta de leveza no Windows 11. |
| **Lógica completa do core em Rust dentro do Tauri** | Perderia a CLI `hs` desacoplada sobre o mesmo servidor Node/TS e impediria reuso direto dos SDKs oficiais TS (`@modelcontextprotocol/sdk`, ACP TS, `zod`). |
| **HTTP local sem autenticação ou named pipe sem handshake** | Risco de exposição local na máquina Windows por causa da DACL padrão permissiva de named pipes e portas localhost. |

## Evidências M0

- Contratos RPC v0.1 validados em [`packages/protocol/src/rpc.ts`](../../packages/protocol/src/rpc.ts) e [`packages/protocol/src/contracts.test.ts`](../../packages/protocol/src/contracts.test.ts).
- Runner seguro de processos sem shell, suporte a caminhos com espaços/acentos e `killTree` validados em [`packages/core/src/proc/run.test.ts`](../../packages/core/src/proc/run.test.ts) e [`packages/core/src/proc/kill-tree.test.ts`](../../packages/core/src/proc/kill-tree.test.ts).

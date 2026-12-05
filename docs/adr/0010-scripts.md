# ADR-0010 — Script Registry Determinístico (Classe N0, Sem Shell, Hash + Quarentena)

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

Uma parcela expressiva do trabalho em fluxos assistidos por agentes é puramente determinística e não deveria consumir tokens nem depender de interpretação probabilística: rodar `verify-bundle` (typecheck/lint/testes escopados ao SHA), gerar relatórios determinísticos (`report.build`), aplicar mudanças de política de roteamento (`routing.apply`), filtrar ruído de saída preservando erro original (`output-filter`), sanitizar contexto antes de sair do app (`sanitize-context`) e montar pacotes de pré-voo (`preflight`).

Ao mesmo tempo, scripts locais precisam ser seguros contra injeção de shell no Windows (`cmd.exe` / PowerShell) e garantir que scripts declarados como `read_only` nunca alterem silenciosamente arquivos do repositório.

## Decisão

1. **Catálogo explícito com manifesto (`Script Registry`):** todo script N0 registrado em `packages/scripts` declara manifesto tipado com `id`, `version`, `effects: { readOnly, writePaths }`, `limits: { timeoutS, maxStdoutKb }` e `policy: ('manual' | 'event' | 'n0')[]`, além de validação estrita de argumentos via JSON Schema.
2. **Execução sem shell via `spawnSafe`:** scripts são executados com vetor explícito de argumentos (`resolveCommand` + `spawnSafe`), limite estrito de stdout e encerramento de árvore via `killTree`, funcionando inclusive em caminhos com espaços e acentos.
3. **Verificação `read_only` por hash de árvore + quarentena automática:** antes e depois da execução de qualquer script marcado como `readOnly: true`, o runner calcula o hash determinístico do estado do worktree (incluindo arquivos modificados e `untracked`). Se houver qualquer divergência fora de `writePaths` autorizados, o resultado é invalidado e o script entra em **quarentena** (`quarantined: true`, registrado em `script_runs`), impedindo reexecução automática até revisão humana.
4. **Ponteiros preservados em filtros de saída:** `output-filter` reduz tokens de logs repetitivos na borda preservando integralmente o erro original e o ponteiro para o log bruto (`raw_ref`).

## Consequências

- **Positivas:**
  - Tarefas N0 executam com **0 tokens**, previsibilidade determinística e custo marginal zero de cota.
  - Garante confiabilidade dos selos de verificação (`verify-bundle` vinculado a `headSha` e `treeStateHash`) e impede mutações ocultas em scripts declarados como somente leitura.
- **Negativas / Trade-offs:**
  - Toda nova automação N0 precisa de manifesto, schema de entrada e teste dedicado antes de entrar no registro.
  - Cálculo de hash de worktree antes/depois adiciona pequeno overhead de I/O em repositórios grandes (mitigado pelo uso de Git/indexação).

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **Delegar verificações, relatórios e troca de roteamento a prompts LLM** | Gasta cota desnecessariamente, é lento e pode alucinar arquivos, testes pulados ou contagens de linha. |
| **Executar comandos arbitrários via `sh -c` / `cmd /c` sem manifesto** | Risco de injeção de argumentos no Windows e ausência de controle de `read_only`, timeout e limite de saída. |

## Evidências M0

- Primitivas de execução segura sem shell, limite UTF-8 de stdout, timeout de árvore e sanitização de args no `cmd` implementadas e testadas em [`packages/core/src/proc/run.ts`](../../packages/core/src/proc/run.ts) e [`packages/core/src/proc/resolve-command.ts`](../../packages/core/src/proc/resolve-command.ts).

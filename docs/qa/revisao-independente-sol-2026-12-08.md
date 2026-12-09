# Harness Studio — Revisão independente da estabilização Sol

> **Registro histórico da revisão em `f6715fe`.** A continuidade posterior está no [Gate atualizado](gate-v0.1-r-estabilizacao-2026-12-08.md), seção “Continuação após a revisão independente”. Em 2026-12-09, a redação do aceite foi delimitada abaixo e a contagem Rust foi conferida no log já existente; isso não representa nova execução das suítes nem aprovação do candidato posterior.

**Data:** 2026-12-08 · **Dispositivo:** KobzBook4 · **Branch:** `v0.1-r/stabilize` · **HEAD:** `f6715fe`
**Base:** auditoria independente anterior `6dfc9bd` · **Instalador gerado do código:** `60c3667`

## Parecer

**Correções principais da estabilização: aceitas provisoriamente na revisão de código e nas regressões independentes. Gate v0.1-R: CONTINUA ABERTO.**

Os 20 commits locais desde `767bef9` estão presentes, o working tree do checkout estava limpo antes de registrar este documento e `origin` aponta para `https://github.com/kobzc/Harness-Studio.git`. Nenhum push/merge/tag/instalação foi feito nesta revisão.

### Verificações independentes

| Item | Resultado |
|---|---|
| `pnpm exec vitest run --maxWorkers=4` | **973/973 testes, 132/132 arquivos, exit 0**, 109,59 s |
| `pnpm test -- --maxWorkers=4` | 971/973, 2 timeouts de 5 s: o argumento adicional `--` fez Vitest receber `vitest run -- --maxWorkers=4` e **não** configurou o limite desejado |
| Rerun somente dos dois arquivos que expiraram, um worker | 13/13, exit 0 |
| Typecheck recursivo | Exit 0 |
| Biome lint | Exit 0 |
| Cargo test offline, locked | Exit 0; **75 passaram, 0 falharam**, contagem conferida no log desta rodada |
| Cargo clippy offline, locked, all-targets, -D warnings | Exit 0 |
| NSIS `Harness Studio_0.1.0_x64-setup.exe` | Hash confirmado: `E1743E3BBD957C557285BFFE1F809F5A58F7BDFC3F237290C397761D3D77BFB1` |

**Reproduções contra o código atual:**

- **A-01:** cenário original de projetos com mesmo relPath agora passa, sem texto do projeto A no B.
- **A-02:** o cenário original falha apenas na assertiva que esperava o defeito antigo (diálogo `pendingClose` desaparecer imediatamente); a correção mantém pendência durante save. Regressões permanentes da nova implementação passaram.
- **A-03:** dois cores no mesmo pipe temporário: segundo retorna EADDRINUSE; o token da primeira instância permanece e ainda corresponde ao dono. `bugReproduced=false` no teste antigo.
- **A-04:** prova Rust anterior foi adaptada em cópia temporária com `windows-sys` 0.61.2, necessária ao código corrigido. Ao alterar externamente o arquivo depois do sync do temporário, `write_scoped_file` retornou `Err(Conflict)`; alteração externa foi preservada. Teste de regressão passou.
- O código da substituição Windows verifica identidade/hash e prevê arquivo de recuperação para conflito extremamente tardio; a leitura e os testes não autorizam afirmar ausência de todo TOCTOU ou garantia idêntica em Unix.

**Arquivos de registro desta revisão:** `%TEMP%\hs-audit-sol-20261208\` (test.log, test-4workers.log, targeted.log, typecheck.log, lint.log, rust.log, clippy.log, audit-original-editor.log, audit-original-core.log, rust-proof-current.log). Usaram dados temporários e leitores de cota isolados; nenhuma chamada de modelos foi autorizada/executada.

## Risco residual e critérios do Gate

1. **Confiabilidade de CI/release:** os workflows usam `pnpm test` ou `pnpm vitest run` sem fixar workers. Em uma execução sem o limite explícito, apareceram dois timeouts de 5 s, ambos resolvidos no rerun isolado. Recomenda-se fixar `--maxWorkers=4` (ou um teto empiricamente verificado), medir CI e evitar relaxar testes silenciosamente. Os avisos de React `act(...)` não impediram a suíte, mas podem ser triados.
2. **R.12:** falta instalação NSIS limpa e teste do diálogo nativo de pasta, WebDriver persistente, ícone na janela/taskbar/Alt+Tab e Snap. A extração e automação WebView2 do Sol são evidência parcial, não equivalem à instalação.
3. **R.13:** revisão visual independente nas dimensões/temas previstos e medição `first-useful-data` com primeira cota observada. Os **232,60 MiB de memória privada** e **496,05 MiB working set** correspondem à árvore de nove processos, não ao RSS isolado de core de antes; não comparar números de escopos diferentes.
4. **R.6/R.8:** `dispatch.options`, `dispatch.preview`, Routing Studio v1/matriz/migração/simulador/histórico ainda não estão completos segundo o relatório de estabilização. A especificação não foi reduzida por aprovação do PO.
5. **Identidade e cobrança:** ADR-0024 é proposta de contrato; descoberta de conta/workspace, geração, persistência e escopo de atestados/cota/cobertura ainda não estão integrados à autorização efetiva. Manter despacho real desativado até isso estar implementado e revisto. A trava `allow_additional_billing=true` no backend e normalização de cota foram corrigidas.
6. **Endurecimento:** CSP, revogação de raiz e foco da instância ativa na segunda abertura seguem pendentes conforme o Gate anterior.
7. **Revisão visual/humana:** esta inspeção de código/regressões não substitui homologação visual do aplicativo instalado nem auditoria de segurança completa.

## Decisão proposta

**As regressões independentes confirmaram a correção dos cenários reproduzidos de A-01, A-03 e A-04.** Em A-02, a prova antiga parou numa assertiva que esperava o comportamento defeituoso; o restante desse cenário não foi reexecutado de forma adaptada nesta revisão. As regressões permanentes passaram, o que é evidência complementar, não equivalente àquela reprodução independente completa.

A revisão de código e a suíte permitem continuar a estabilização, mantendo a revisão especializada e os critérios empacotados em aberto. B-03 permanece dependente de descoberta nativa e autorização efetiva; ícones e F11 não receberam nova homologação visual independente nesta rodada. **Não aprovar Gate v0.1-R nem iniciar despacho real da v0.2.**

Próximo ciclo Sol: (i) fixar e validar o paralelismo dos testes no CI, (ii) concluir E2E no instalador e revisão visual, (iii) completar R.6/R.8 e reconciliar requisitos, (iv) implementar vínculo de autorização com conta autenticada antes de despachar modelos. Revisar segurança do salvamento/IPC em sessão independente e registrar evidência de cada aceite.

**Restrições preservadas:** sem novos turnos/probes dos CLIs, sem push/merge/tag, sem mudanças globais, sem teste sobre projetos reais do usuário.

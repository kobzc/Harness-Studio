# Validação da integração operacional

## Persistência e continuidade

- A migração 014 preserva históricos e checkpoints. O vínculo durável do provedor usa referências opacas de conta e workspace, plano, modo e versão do CLI. A geração da observação continua protegendo a decisão imediata. Troca de contexto conhecido e invalidação explícita revogam os consentimentos correspondentes.
- O consentimento identifica um único checkpoint, destino, alvo, conteúdo, catálogo e política. A expiração tem limite de 24 horas a partir da interrupção. O core reavalia a fila, revalida na sessão do provedor e consome o consentimento na transação de início. Uma queda após esta transação exige reconciliação e preserva a garantia de uso único. Consentimentos anteriores à 014 precisam de nova confirmação. Identificadores nativos anteriores à 014 sem vínculo comprovável podem exigir transferência por cápsula.
- O core registra a referência nativa durante a execução. Depois de uma queda, um checkpoint de uma worktree destacada reconhecida pode preservar árvore, sessão e arquivos alterados. O estado de reconciliação exige revisão humana antes de retomar. Continuidade de sessão exige o mesmo destino, modelo, perfil e identidade. Transferência entre provedores usa a árvore preservada, o pedido original, a especificação, o plano, as evidências e decisões da linhagem de sessões. Conteúdo excedente do checkpoint e resultados anteriores podem ser lidos em partes pelo MCP com referência SHA-256 e escopo de tarefa.
- A tarefa edita o plano estruturado e valida dependências antes de salvar ou despachar uma etapa. O Orquestrador consulta o mesmo plano pelo MCP. O Agent Dock apresenta etapa, execução, prova e Verify. O relatório de tarefa inclui os identificadores das evidências. O Prompt Lab envia a prévia local expurgada pelo fluxo de autorização do Dispatcher e pode retomar uma sessão compatível.
- O Agent Dock só oferece remoção após uma prévia da política de retenção. O core barra a remoção se a worktree tiver alterações, commits próprios, sessões, checkpoint, fila, evidência protegida, rascunho ou rewind vinculado. A confirmação é nativa, o Git remove a worktree limpa sem `--force` e um journal permite recuperar uma interrupção. O histórico e os relatórios permanecem disponíveis.

## Capturas oficiais sem turnos

`pnpm --filter @hs/m0-tools operational-readiness --plan` imprime o plano sem iniciar CLIs. Com a conta já autenticada no cliente oficial, o responsável pela homologação pode executar separadamente `pnpm --filter @hs/m0-tools operational-readiness --capture codex`, `--capture claude` ou `--capture antigravity`. Cada execução valida a versão, usa uma pasta temporária e imprime somente o resultado expurgado. Guarde o JSON revisado no dossiê, com versão, data e escopo. As capturas não executam login, `turn/start`, `session/prompt` ou mudança financeira.

| Prova | Passa quando | Decisão se faltar evidência |
| --- | --- | --- |
| Codex X1 | Duas conexões App Server 0.173.0 veem o mesmo par `userId`/`accountId` e plano. O JSON registra presença e estabilidade dos campos. | Manter o bloqueio se qualquer campo faltar ou mudar. |
| Claude C1 | `claude auth status` 2.1.334 confirma assinatura, plano e identificador estável em duas leituras. O JSON registra apenas os nomes dos campos. | Se nenhum identificador estável existir, retornar ao PO. Se o CLI expuser um campo diferente do contrato atual, revisar seu significado e adicionar uma fixture expurgada antes de admiti-lo. |
| Antigravity A1 | `agy` 1.5.23 retorna `/credits` com `num_turns: 0` e saldo numérico. A captura expurgada pode ser promovida a fixture após revisão. | Um saldo positivo confirma a evidência de leitura e bloqueia despacho, conforme a emenda. |

## Homologação com autorização separada

1. Fixar as versões oficiais da M0, registrar o alvo exato, usar projeto temporário e confirmar cobertura e proteções financeiras. Usar o harness com a conta já autenticada. Cada aprovação real deve especificar provedor, alvo, finalidade e quantidade de turnos.
2. Executar X2 (Codex) ou C2 (Claude) com o escopo somente leitura e confirmar modelo, esforço quando observável, tier e sinais financeiros. Em Claude, C2 é feito por modelo em modo `plan`. Executar C3 e A2 em cinco ciclos de interrupção/retomada em leitura e A3 em um turno do Antigravity. Preservar registros expurgados, resultados e contagem de turnos. A revisão independente habilita cada versão e combinação aceitas na admissão do produto.
3. Após habilitação do provedor, repetir no aplicativo um turno manual e um único consentimento futuro, com reinício antes do reset e validação do consumo único. No piloto do Antigravity, verificar a confirmação separada da conta declarada imediatamente antes da execução.
4. Para escrita, obter autorização distinta e comprovar retomada depois de efeitos parciais sem duplicação. P7 do Codex não demonstrou este cenário. Exercitar aprovação de ferramentas, único escritor por worktree, revisão do diff e confirmação de publicação. Para continuidade por regra, fechar as condições de renovação de cobertura da emenda antes de ativar automação sem consentimento por turno. O modo semiautônomo depende dessas provas e da homologação dos limites de delegação.

As versões e combinações reais continuam pendentes de aceite. As sondas M0 existentes serão usadas para os ensaios que consomem turnos após autorização específica do PO. A instalação existente e os dados de usuário são preservados pela validação com dados temporários.

## Evidências locais

- `fe359c5` integra os fluxos no core e no desktop. A suíte completa passou com 1.053 testes JS/TS. Passaram 29 testes direcionados de integração, contexto e migração, além de 93 testes Rust. Lint, typecheck, Clippy e formatação Rust também passaram.
- O teste integrado reabriu o SQLite entre o consentimento e o envio, retomou uma referência nativa após trocar a geração da observação e consumiu uma única autorização. Simulou Codex → Claude → Antigravity na mesma worktree, preservando o plano e uma decisão vinculada à sessão de origem. O destino Antigravity esperou a confirmação de conta. Outro teste preservou uma worktree com conteúdo não rastreado e removeu a worktree limpa após nova verificação.
- O candidato passou 46 verificações WebDriver com leituras de provedor desativadas. A prova inclui criação do plano pelo desktop empacotado e sua presença no relatório Markdown e JSON após reinício. O mesmo processo exercitou fixtures, Verify e recuperação após queda. Resultado local em `%TEMP%\hs-release-webdriver-H9b6EW\report.json`.
- Candidato NSIS x64 com SHA-256 `42441193fb1352c3c0fbcf562288c724486eac5b2801ee4090dba585b4448b7f`. A validação executou o conteúdo extraído e deixou a instalação existente intacta. As três sondas foram verificadas em modo `--plan`. Capturas autenticadas, turnos reais, logins e alterações financeiras ficaram para a homologação autorizada.
- A CI para Windows passa a rodar também nos pushes à branch `v0.1-r/stabilize`.

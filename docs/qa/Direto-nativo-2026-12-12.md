# Direto com Codex, Claude Code e Antigravity

**Candidato Windows x64 de 12 de dezembro de 2026** · Harness Studio 0.1.0 · [Código 5702ac0](https://github.com/kobzc/Harness-Studio/commit/5702ac089cd66a89d7ad295e0674f5182709418c) · `v0.1-r/stabilize`

Os três provedores reais leram um plano local em pasta sem Git, criaram uma Spec e passaram no teste do projeto. O Antigravity só completou o fluxo depois de uma correção no adaptador ACP. O histórico das três conversas foi recuperado no pacote final. O gate v0.1-R continua aberto para a homologação do instalador.

## Como usar

1. Abra uma pasta, entre em **Direto** e escolha o provedor, o modelo e o esforço. **Ler a pasta** inclui arquivos locais sem commit. Peça para ler um plano e discuta o conteúdo.
2. Selecione **Aprovar cada edição** para revisar a Spec ou o código antes de gravar. **Editar a pasta** vale para a conversa. **Revogar acesso** interrompe o turno e retira o acesso à pasta.
3. Habilite comandos no envio em que desejar executar os testes. Confira a pasta, o programa e os argumentos na confirmação do desktop. Cada execução exige uma decisão. A opção volta a ficar desmarcada.
4. Continue em **Sessões** ou no **Agent Dock**. Nenhuma dessas etapas exige Git, tarefa, Spec prévia, roteamento ou configuração de economia.

## O que mudou

- **Economia opcional.** O piso fixo de 15% saiu do Direto. A reserva começa desligada e pode ser ajustada para 5%, 10%, 15%, 20%, 25%, 30% ou 50%. A preferência persiste no perfil e vale para os três provedores. O Zero-Cota distingue reserva atingida de esgotamento. A política do Orquestrador é independente.
- **Proteção financeira.** O HS confere conta, versão, cobertura do modelo, esforço, cota e atestados antes de enviar. Desligar a reserva mantém os bloqueios por cota esgotada ou não comprovada e por risco de cobrança adicional. A confirmação financeira fica separada da autorização de arquivos e comandos.
- **Modelos e esforços.** O Direto cruza o catálogo da conta com os perfis cobertos. O Claude Code informa modelos resolvidos e esforços na inicialização sem mensagem do usuário. O HS verifica a organização, o modo rápido e a interseção entre aliases. Na conta Pro observada, Sonnet, Opus e Haiku 5.5 passaram pelo filtro. O Codex exclui prioridade automática. O Antigravity reconfirma o perfil ACP. A disponibilidade varia por conta e versão.
- **Permissões.** O Codex App Server e o Claude Code recebem as ferramentas MCP concedidas no turno. O Antigravity pode usar arquivos e terminal ACP, além da ponte MCP. O terminal e a ponte usam o mesmo executor de tarefas. Ele aceita testes, compilação, verificações e scripts nomeados de npm, pnpm e Yarn, com argumentos filtrados e prazo de três minutos. Scripts rodam com os privilégios do usuário e podem acessar a rede e arquivos fora do projeto. Autorize apenas projetos confiáveis.

## Seis tentativas reais

A autorização foi limitada a duas tentativas por provedor, com registro em SQLite antes de cada envio. **6 de 6 utilizadas**, incluindo a falha. O PO confirmou uso extra do Claude desativado, AI Credit Overages em Never e saldo zero na conta do Antigravity. Houve nova confirmação antes da última tentativa. Não foi autorizada cobrança adicional. A evidência de execução não substitui um extrato de faturamento.

| Provedor e perfil real | Primeira tentativa no pacote A | Segunda tentativa | Histórico no pacote B |
| --- | --- | --- | --- |
| Codex 0.173.0 · `gpt-6-luna` · low | Leu, gravou e testou | A · repetiu os dois códigos com acesso revogado | [Reaberto](capturas/2026-12-12-nativo/codex.png) |
| Claude Code 2.1.334 · `claude-sonnet-5-5` · low | Leu, gravou e testou | A · repetiu os dois códigos com acesso revogado | [Reaberto](capturas/2026-12-12-nativo/claude.png) |
| Antigravity 1.5.29 · `gemini-4-hydrogen` · low | Leitura recusada pelo HS, sem resposta | B · retomou a solicitação com a pasta, leu, gravou e testou | [Reaberto](capturas/2026-12-12-nativo/antigravity.png) |

O desktop usou perfis isolados e projetos sintéticos. Cada plano continha um identificador exclusivo. A escrita e a execução receberam aprovações separadas. O processo real `node --test` conferiu o identificador e o resultado numérico na Spec e emitiu outro código. Os três testes terminaram com saída 0. Os planos originais ficaram intactos. O [registro das tentativas](capturas/2026-12-12-nativo/validacao.json) distingue saídas, aprovações e retomadas.

O Antigravity classificou a leitura da ponte como `execute`. A recusa genérica bloqueou `call_mcp_tool` antes da leitura. O HS passou a reconhecer uma única autorização `allow_once` para o servidor local `hs`, ferramenta concedida e identificador inédito. Permanecem as confirmações específicas na ponte. A última tentativa retomou a mesma sessão sem repetir nomes de arquivos ou códigos. O PO autorizou manter a pasta disponível nesse teste. A retomada do Antigravity após revogação não foi ensaiada com consumo.

## Conferência do candidato final

- `pnpm test` · 1.078 testes em 157 arquivos. `cargo test` · 93 testes. Tipagem, lint, formatação Rust e verificação do diff passaram.
- O WebView2 158.0.4370.61 abriu a carga extraída do NSIS. Foram 50 verificações gerais, incluindo seis combinações de tema e tamanho, e quatro de migração de um perfil do candidato anterior. Explorer, sessões, aprovações, reinício do core, operações, Radar e inteligência local fazem parte do [registro do desktop](capturas/2026-12-12-nativo/desktop.json).
- O provedor simulado cobriu a mudança e desativação da reserva, leitura paginada, criação de Spec, edição de código existente com revisão, teste, revogação, retomada e interrupção com resposta parcial. O roteiro de duas etapas também passou com simulação. A escrita real criou Specs.
- O pacote B reabriu os três históricos sem enviar turnos. As capturas mostram as CLIs indisponíveis porque as consultas externas estavam desativadas nessa conferência. O erro da primeira tentativa do Antigravity permanece no histórico.
- Durante a validação, a carga concorrente no Windows excedeu prazos de testes da interface e de preparação Git. O teste de teclado passou a simular a tecla mantida pressionada. Foram ajustados os prazos externos dos casos demorados e a limpeza de diretórios temporários. As asserções foram mantidas. O empacotamento foi repetido com o NSIS anterior preservado em outro nome.

## Identificação e limites

| Artefato | SHA-256 |
| --- | --- |
| NSIS A, anterior à correção de permissão ACP | `f074de3d9f752e20f98e466edf554f90fa8c06cabed46752c7dfc5107b0e1903` |
| **NSIS B, candidato entregue** | `71b9c7506f2ac96874391f1c462252db6644ac8c323ab79189cdd752263506d4` |
| Executável do pacote B | `d67b4046c5c01d8d058a378496bb413b8a43d3f4c03e854bb11a0db26f6bb1cd` |
| Core do pacote B | `7c23d94784aa4d9cb451d77ec4dcd1e1b70210f10fab28be53a0ee3f91d6b92f` |

Somente os perfis da tabela receberam mensagens reais. A execução real usou a ferramenta MCP de comandos. O ciclo nativo de terminal ACP foi testado por contrato com processo local. A alteração de produção entre A e B foi a permissão ACP do Antigravity. Não houve reenvios reais de Codex ou Claude no pacote B.

O instalador foi gerado e sua carga foi extraída e executada. Instalação limpa, atualização pelo assistente e desinstalação ainda exigem Windows descartável. A instalação existente do usuário foi preservada.

O Vite avisou sobre pacotes JavaScript acima de 500 kB. O Tauri apontou um possível conflito do identificador terminado em `.app` no macOS. O Node marcou a API SQLite como experimental. Esses avisos não impediram a geração nem a execução do candidato Windows.

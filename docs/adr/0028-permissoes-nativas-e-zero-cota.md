# ADR-0028 — Permissões nativas e inteligência local do Zero-Cota

- **Status** Aceita para implementação
- **Data** 2026-12-11
- **Complementa** [ADR-0024](0024-contexto-autenticado-de-provedor.md) e [ADR-0027](0027-contexto-local-e-worktrees.md)

## Emenda de 12 de dezembro de 2026

O Direto combina identidade da assinatura, versão suportada, catálogo da conta e cobertura do plano. A preferência local `direct_quota_floor` substitui o piso fixo de 15%. O valor inicial 0 desliga a reserva. O serviço consulta o valor na preparação e imediatamente antes do envio. O Zero-Cota consulta a mesma preferência. Cota esgotada ou sem evidência atual, cobrança extra e divergência do alvo continuam impedindo o envio. A política do Orquestrador permanece separada.

O Codex exclui os modelos de prioridade automática. O ACP reconfirma as opções após aplicar a configuração da sessão. O Claude Code 2.1.334 responde à inicialização do protocolo de controle em `stream-json` sem mensagem de usuário. O HS usa `resolvedModel` e `supportedEffortLevels` da organização autenticada, verifica o estado do modo rápido e exclui entradas de transbordamento. Aliases duplicados oferecem somente esforços em comum. A lista da CLI passa pelo filtro de cobertura do plano. O perfil fixo do Orquestrador permanece independente do catálogo do Direto. Consulte a [referência do Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript).

O seletor mostra **Ler a pasta** como permissão inicial. A conversa guarda a concessão de edição. A opção de solicitar comandos vale apenas para o envio atual. A cada comando, o desktop consulta o pedido do core, mostra pasta, programa e argumentos, e solicita confirmação nativa. A aprovação de edição mostra o texto completo no aplicativo e uma prévia com a revisão proposta no diálogo. Cancelamento, troca de pasta e revogação invalidam o pedido.

O [executor de tarefas](../../packages/core/src/bridge/project-command.ts) permite testes, compilação, verificações com argumentos e scripts nomeados de npm, pnpm e Yarn. As invocações são separadas em programa e argumentos. O processo usa ambiente filtrado e tempo máximo de três minutos. Os scripts podem gravar fora da pasta e acessar a rede com os privilégios do usuário. A permissão de arquivos não funciona como sandbox para scripts.

O Codex recebe [enabled_tools](https://developers.openai.com/codex/mcp/) e o Claude recebe as ferramentas MCP individuais em `--allowedTools`. O HS deriva essas listas das ferramentas concedidas a cada envio. No Antigravity, a concessão de comandos também habilita o [terminal ACP](https://agentclientprotocol.com/protocol/v1/terminals) com criação, saída, espera, interrupção e liberação. A pasta é a do projeto ativo, o agente não fornece variáveis de ambiente e o mesmo pedido de aprovação se aplica às execuções por ACP e por MCP. O encerramento do turno invalida os identificadores dos terminais.

O [cliente de arquivos ACP](../../packages/core/src/adapters/operational/acp-files.ts) usa caminhos sob a raiz da sessão para endereçar a pasta autorizada. As chamadas passam pelas mesmas funções de arquivo da ponte, com validação da revisão anterior e da concessão ativa. Documentos longos usam paginação MCP. O cliente prefere a recusa individual de operações incompatíveis quando o servidor oferece essa opção. [Contrato de arquivos ACP](https://agentclientprotocol.com/protocol/v1/file-system) e [ferramentas ACP](https://agentclientprotocol.com/protocol/v1/tool-calls).

## Decisão

O Harness Studio conserva os mecanismos de permissão de cada harness e apresenta a decisão no mesmo fluxo do Dispatcher.

| Harness | Contrato nativo | Política do HS |
| --- | --- | --- |
| Codex App Server | Sandbox e configuração `mcp_servers.harness_bridge` por thread | A ponte local é necessária e suas ferramentas podem ser chamadas. O HS controla a escrita. |
| Claude Code | MCP estrito com `plan` para leitura e `default` para edição ou comandos | A CLI recebe somente as ferramentas concedidas. O HS controla a escrita e a execução. |
| Antigravity ACP | Sandbox, cliente de arquivos, terminal opcional e MCP HTTP em processo por sessão | O HS usa `plan` para leitura e `default` para edição ou comandos. Aguarda a listagem da ponte e revalida o perfil antes do envio. |

No Codex, `default_tools_approval_mode=approve` se aplica apenas ao servidor MCP local do HS. O adaptador registra a ponte com a chave pontuada aceita pelo App Server e desativa os servidores MCP herdados nos turnos mediados pelo HS. A política do sandbox permanece vigente. A ponte anuncia ferramentas de leitura como somente leitura. Uma escrita aprovada pela interface é vinculada ao caminho, conteúdo, revisão e conversa. Revogar a permissão interrompe chamadas pendentes e bloqueia chamadas posteriores. A confirmação de cobrança continua separada da aprovação de arquivo.

No Antigravity 1.5.29, `--process-per-session` permite que a sessão carregue a ponte HTTP de loopback. O adaptador exige o anúncio de `mcpCapabilities.http` e a listagem de ferramentas antes da revalidação financeira e do primeiro prompt. A ausência desses sinais impede o envio com acesso ao projeto. Conversas sem a ponte usam o modo ACP padrão.

O Antigravity classifica até uma leitura por `call_mcp_tool` como `execute`. Para encaminhá-la, o HS seleciona `allow_once` apenas para uma chamada identificada e inédita do servidor `hs`, com ferramenta concedida no turno e opção única. As aprovações de escrita e de comandos continuam na ponte. Pedidos ambíguos, repetidos ou externos são recusados. O [ensaio com a CLI](../qa/Direto-nativo-2026-12-12.md) registrou a recusa inicial e a retomada após a correção.

O Agent Dock e Sessões permitem retomar uma conversa sem criar tarefa, Spec ou política de roteamento. O histórico pagina 30 turnos por conversa e limita os dados por resposta. O terminal interativo continua manual. Comandos sujeitos à confirmação usam um processo separado. Permissões nativas fora do escopo das ferramentas implementadas continuam pendentes de homologação.

## Zero-Cota

O Zero-Cota é um assistente local determinístico. Ele consulta o banco, a pasta ativa, o catálogo observado e os registros do HS. Não inicia CLI, não envia prompt e não consome créditos. Reconhece variações sobre arquivos, planos, Specs, arquitetura, conversas, agentes, entregas, tarefas pendentes, configuração e bloqueios. Perguntas de seguimento reutilizam a última pergunta quando a linguagem indica continuidade. Respostas sem evidência retornam indisponibilidade explícita.

Consultas de arquivos percorrem a pasta aberta e paginam documentos longos. A resposta inclui a fonte local e uma continuação quando há outra página. O acesso exige um projeto ativo e uma sessão desktop supervisionada.

## Critérios de aceitação

Com uma pasta sem Git, o usuário pergunta quais arquivos e planos existem, lê `PLANO_PORTFOLIO.md`, escolhe qualquer perfil disponível e conversa. O agente lista e lê a pasta real. Uma edição em modo de aprovação individual passa pelo diálogo nativo do HS, altera apenas o arquivo aprovado e aparece no Agent Dock. Uma revogação impede a próxima escrita. As três CLIs chegam ao envio somente quando identidade, modelo, cota e atestados vigentes permitem.

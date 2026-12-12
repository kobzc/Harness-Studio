# ADR-0028 — Permissões nativas e inteligência local do Zero-Cota

- **Status** Aceita para implementação
- **Data** 2026-12-11
- **Complementa** [ADR-0024](0024-contexto-autenticado-de-provedor.md) e [ADR-0027](0027-contexto-local-e-worktrees.md)

## Decisão

O Harness Studio conserva os mecanismos de permissão de cada harness e apresenta a decisão no mesmo fluxo do Dispatcher.

| Harness | Contrato nativo | Política do HS |
| --- | --- | --- |
| Codex App Server | Sandbox e configuração `mcp_servers.harness_bridge` por thread | A ponte local é necessária e suas ferramentas podem ser chamadas. O HS controla a escrita. |
| Claude Code | `--permission-mode plan`, MCP estrito e `--allowedTools` restrito à ponte | O HS controla a escrita mediada pelas ferramentas da ponte. |
| Antigravity ACP | Sandbox, sessão `plan` e MCP HTTP em processo por sessão | O HS espera a listagem das ferramentas da ponte antes de enviar. Solicitações nativas de escalada permanecem sujeitas ao adaptador. |

No Codex, `default_tools_approval_mode=approve` se aplica apenas ao servidor MCP local do HS. O adaptador registra a ponte com a chave pontuada aceita pelo App Server e desativa os servidores MCP herdados nos turnos mediados pelo HS. A política do sandbox permanece vigente. A ponte anuncia ferramentas de leitura como somente leitura. Uma escrita aprovada pela interface é vinculada ao caminho, conteúdo, revisão e conversa. Revogar a permissão interrompe chamadas pendentes e bloqueia chamadas posteriores. A confirmação de cobrança continua separada da aprovação de arquivo.

No Antigravity 1.5.29, `--process-per-session` permite que a sessão carregue a ponte HTTP de loopback. O adaptador exige o anúncio de `mcpCapabilities.http` e a listagem de ferramentas antes da revalidação financeira e do primeiro prompt. A ausência desses sinais impede o envio com acesso ao projeto. Conversas sem a ponte usam o modo ACP padrão.

O Agent Dock e Sessões exibem ferramenta iniciada, concluída, arquivo alterado, resposta, erro e permissão pendente para conversas diretas. Sessões diretas podem ser abertas pelo histórico sem criar tarefa, Spec ou política de roteamento. O terminal acessível pelo compositor continua sob controle manual. Paridade das ferramentas nativas e terminal comandado pelo agente continuam como requisitos.

## Zero-Cota

O Zero-Cota é um assistente local determinístico. Ele consulta o banco, a pasta ativa, o catálogo observado e os registros do HS. Não inicia CLI, não envia prompt e não consome créditos. Reconhece variações sobre arquivos, planos, Specs, arquitetura, conversas, agentes, entregas, tarefas pendentes, configuração e bloqueios. Perguntas de seguimento reutilizam a última pergunta quando a linguagem indica continuidade. Respostas sem evidência retornam indisponibilidade explícita.

Consultas de arquivos percorrem a pasta aberta e paginam documentos longos. A resposta inclui a fonte local e uma continuação quando há outra página. O acesso exige um projeto ativo e uma sessão desktop supervisionada.

## Critérios de aceitação

Com uma pasta sem Git, o usuário pergunta quais arquivos e planos existem, lê `PLANO_PORTFOLIO.md`, escolhe qualquer perfil disponível e conversa. O agente lista e lê a pasta real. Uma edição em modo de aprovação individual passa pelo diálogo nativo do HS, altera apenas o arquivo aprovado e aparece no Agent Dock. Uma revogação impede a próxima escrita. As três CLIs chegam ao envio somente quando identidade, modelo, cota e atestados vigentes permitem.

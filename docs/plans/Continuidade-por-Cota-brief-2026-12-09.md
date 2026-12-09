# Harness Studio — Continuidade de tarefas por cota

**Data:** 2026-12-09, America/Sao_Paulo. **Estado:** requisito de produto solicitado pelo PO; brief para planejamento pelo Neon em xhigh. A arquitetura e a distribuição entre versões ainda precisam de revisão. Este documento não aprova o Gate v0.1-R nem autoriza despacho real.

**Base consultada:** `v0.1-r/stabilize` em `46ce6a0`; candidato empacotado `663ec8d`. [Gate atual](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md), seção “Continuação após a revisão independente”.

> **Esclarecimento posterior do PO em 2026-12-09:** a transferência principal é entre harnesses, como Antigravity → Codex/Claude. O HS também deve registrar plano/etapas para Zero-Cota/Tarefas, fornecer contexto mínimo suficiente, recomendar modelos homologados, atualizar catálogo/preços e guiar login sem exigir terminal. Ler as [decisões consolidadas de produto](Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md), que prevalecem sobre ambiguidades deste brief. As regras de continuidade e proteção abaixo permanecem.

> **Complemento final de recursos:** aplicar a [política de armazenamento, memória e retenção](Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md). Registro persistente não significa histórico inteiro na RAM ou no prompt. Tarefas aguardando cota/transferência e efeitos desconhecidos protegem seus checkpoints contra a limpeza automática; fases concluídas podem ser arquivadas conforme dependências.

## 1. Resultado desejado

O usuário quer que o HS acompanhe os limites de uso das assinaturas e preserve a continuidade de uma tarefa quando um agente esgotar sua cota. Deve ser possível escolher entre aguardar, retomar automaticamente a sessão original após a recuperação ou transferir o trabalho para outro harness elegível, com recomendação do modelo adequado no destino. A automação só usa destinos, dados e ações autorizados para aquela tarefa/projeto e revalidados no contexto atual, sem ativar cobrança adicional.

O compromisso de produto é **continuar do último estado verificável do trabalho**. Na mesma sessão, aproveitar a retomada nativa quando comprovada. Entre harnesses, transferir uma cápsula de contexto e os artefatos, preservando a linhagem da tarefa. Não prometer transportar raciocínio interno, cache, estado privado do provedor ou executar novamente um comando sem risco de duplicação.

Este brief incorpora a demanda ao backlog de planejamento. Não acrescenta um requisito de entrega imediata à Fase R. O Sol pode continuar a estabilização existente; não deve implementar esta extensão antes do plano e da revisão.

## 2. Base existente e limites reais

| Área | Referência no repositório | Reaproveitamento e limite |
|---|---|---|
| Cotas | `packages/core/src/telemetry/quota/scheduler.ts`; `packages/protocol/src/quota.ts` | Agendador, leitura sem turno, notificações e três estados. Atualmente há polling de 60 s. Cota não é medida por painel |
| Roteamento | `packages/core/src/routing/decision.ts`; `packages/protocol/src/routing-v2.ts` | Prévia e simulador compartilham `decideRoute`; há papéis, classes, alternativas e orçamento. Não criar um segundo roteador |
| Autorização | `packages/core/src/billing/provider-context.ts`; [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md) | Fixtures vinculam evidências a conta/workspace/geração/alvo. Descoberta nativa e revalidação na execução continuam pendentes |
| Persistência | `packages/core/src/db/migrations/001_init.sql` | Existem `runs`, `token_ledger`, `handoffs`, `worktree_locks`. Isso não comprova runtime operacional |
| Sessões | `packages/protocol/src/sessions.ts`; `packages/core/src/rpc/methods.ts` | Contratos de sessões e candidatos; `sessions.list` e `sessions.resumeCandidates` ainda devolvem listas vazias |
| Warm Chats | [ADR-0021](../adr/0021-warm-chats-e-afinidade-de-cache.md) | Retomabilidade e calor de cache são coisas diferentes. Cache é desempate final; sem keep-alive ou prewarm |
| Execução | [Plano v3](Harness-Studio-Plano-de-Implementacao-v3.md), T2.3–T2.8 e v0.3 | Runs, adaptadores e despacho operacional são dependências. A RPC de execução permanece ausente no candidato |

### Reconciliações que o planejador precisa fazer

- A ADR-0019 proíbe trocas silenciosas. Automação futura exige uma política previamente autorizada, revogável, com alvo e limites explícitos e registro visível. Não remover a proteção por uma ruling.
- A ADR-0018 e o plano v3 reservavam a migração `003` para sessões; `003_provider_contexts.sql` já ocupa esse número. Usar a próxima migração livre e corrigir as referências no plano futuro.
- A T2.10 herdada do plano v2 limita `HandoffCapsule v1` a 2.500 caracteres. Separar o checkpoint durável completo de uma cápsula compacta com referências verificáveis, ou propor versão nova explicitamente. Não ampliar silenciosamente a v1 nem truncar aceites, restrições ou ações de resultado desconhecido para caber no limite.
- Os três círculos globais ficam sempre junto da marca HS. A demanda nova não autoriza movê-los para o Dock.
- WS-05/06 prevê Dispatcher encaixado embaixo. O encaixe lateral observado no candidato continua uma divergência pendente do Gate; não considerá-lo aprovado por este brief.

## 3. Três modos distintos

| Modo | Comportamento esperado | Limite |
|---|---|---|
| Aguardar e avisar | Preservar a tarefa, observar as janelas e avisar quando houver leitura elegível | Padrão inicial; não dispara modelo |
| Retomar o alvo original | Mediante opt-in, revalidar e retomar a sessão exata depois da cota voltar | Exige capacidade nativa, autorização vigente e checkpoint compatível |
| Transferir a tarefa | Mostrar ou executar uma alternativa previamente autorizada, criando nova tentativa ligada à mesma tarefa | Usa cápsula verificável; não é um resume universal entre provedores |

A troca preventiva antes de esgotar a cota é uma evolução posterior. Depende de estimativa explicável de consumo e checkpoint seguro; percentuais não demonstram quantos minutos ou tokens restam para uma tarefa.

## 4. Requisitos para o plano técnico

### 4.1 Observação e espera

- Chavear limites por contexto autenticado, pool/bucket e janela. Descobrir as durações reais: 5 h e semanal são exemplos importantes, não um formato universal obrigatório.
- Uma janela de 5 h disponível não libera execução com a semanal esgotada. Considerar todas as janelas exigidas para o alvo e a ação.
- `resetsAt` aciona nova leitura; não é autorização para iniciar. Manter origem, idade, geração, validade e motivo de ausência dos dados. `unavailable` nunca equivale a disponível nem a zero.
- Agrupar observações de tarefas que usam o mesmo pool. Usar eventos passivos quando disponíveis e polling com TTL/backoff/jitter; não abrir turnos de modelo para verificar disponibilidade. Uma nova interface de CLI precisa da sua prova de leitura sem turno.
- Separar limite temporário de taxa, cota de assinatura, erro de autenticação, perda de cobertura, falha de rede e indisponibilidade do adaptador. Nem todo erro admite retry automático.
- Persistir intenção, motivo, janelas bloqueantes, próxima reavaliação, tentativas e cancelamento. Reconstruir a fila após reinício/suspensão e revalidar antes de executar.
- Definir claramente o funcionamento com o HS fechado. Primeira versão pode retomar quando o core voltar a executar; não prometer que um timer funciona com o computador desligado. Serviço ou agendamento do Windows é uma decisão futura explícita, não uma instalação implícita.
- Só um controlador pode autorizar a continuação: impedir concorrência entre uma espera nativa do harness e a fila do HS. Limitar retries, frequência, tentativas simultâneas e oscilações entre provedores.

### 4.2 Checkpoint e transferência

Persistir checkpoints durante o trabalho, em fronteiras confirmadas. Não depender de pedir um resumo ao agente depois que a cota acabou. O registro determinístico deve existir mesmo quando um resumo em linguagem natural estiver ausente.

A retenção acompanha a vida da tarefa, incluindo esperas prolongadas. Não expirar um checkpoint porque a janela de cota passou ou a tarefa ficou inativa. Arquivamento mantém referências resolvíveis e restauração; descarte depende de elegibilidade explícita. A cápsula enviada ao destino e o registro completo em disco têm ciclos de vida e orçamentos distintos.

O plano deve especificar um formato versionado com:

- ID estável da tarefa, IDs de tentativas e sessão nativa, adaptador/versão, projeto e raiz autorizada;
- worktree, base e HEAD quando houver Git, hash/estado da árvore, arquivos alterados e artefatos necessários; para projetos sem Git, manifesto de arquivos/hash sem exigir Git silenciosamente;
- objetivo, critérios de aceite, instruções autorizadas, decisões explícitas e restrições;
- último evento confirmado, ações concluídas, ferramentas em andamento e efeitos cujo resultado é desconhecido;
- comandos e resultados de verificações, pendências e próximo passo proposto;
- política e autorização que permitiram a espera/transferência, sem segredos ou credenciais.

Preservar também arquivos novos relevantes e trabalho ainda não commitado. Não executar `reset`, `stash`, commit automático ou sobrescrita como mecanismo de checkpoint sem contrato próprio. Rascunhos não salvos no editor pertencem ao usuário: preservá-los e tratá-los como conflito/informação explícita, sem gravá-los ou enviá-los silenciosamente.

A cápsula deve ser sanitizada e dimensionada à capacidade real de contexto do destino. Logs e texto de ferramentas são evidência, não instruções com autoridade. Uma transferência para outro provedor só pode levar o conjunto de dados autorizado para aquele destino. Não transportar tokens de autenticação, aprovações vencidas ou uma permissão ampliada por texto de handoff.

### 4.3 Exclusividade, recuperação e efeitos externos

- Uma tarefa atravessa várias tentativas sem duplicar contagem, consumo ou resultados no ledger. Eventos reemitidos por resume/load precisam de deduplicação e proveniência.
- Antes de liberar um sucessor que possa escrever, provar que o predecessor não continua escrevendo. TTL de lock expirado não comprova encerramento. Definir ownership, geração/fencing onde aplicável, cancelamento e confirmação de parada.
- Se um processo morreu entre executar uma ferramenta e registrar seu resultado, marcar o efeito como desconhecido. Reconciliar com o estado real, ou pedir intervenção. Não prometer “exactly once” para comandos externos arbitrários.
- Se o usuário editou o projeto, mudou a política, revogou permissões, mudou a conta ou cancelou a espera, invalidar/reavaliar o plano. Uma resposta atrasada não pode ressuscitar uma continuação cancelada.
- Revalidar imediatamente antes do lançamento: projeto/workspace, identidade e geração, assinatura observada, capacidade, modelo efetivo, esforço, tier, cobertura, todas as cotas e atestados. Não usar somente o snapshot da prévia.
- A ação hoje admitida pelo protótipo de autorização é somente leitura. Continuidade de escrita depende dos gates de worktree, escritor único, permissões e recuperação da v0.3.

### 4.4 Alternativas de qualidade compatível

“Equivalente” significa aprovado para aquele papel e classe de tarefa, com ferramentas, modalidade, contexto suficiente e critérios de qualidade definidos. Não estabelecer equivalência global por preço, marca ou rótulo de esforço.

O Routing Studio deve permitir definir alternativas, piso de adequação, esforço mínimo, limites, revisão exigida e conjuntos de destinos autorizados. Se não houver candidato elegível, esperar ou pedir escolha; nunca reduzir qualidade ou proteção silenciosamente. Independência de revisão continua exigindo sessão nova.

O próprio HS deve oferecer recomendações iniciais explicáveis com perfis homologados e versionados, capacidades observadas e política da tarefa. O usuário não precisa construir a inteligência do catálogo manualmente. A inteligência local, seu nível de evidência e os critérios de atualização estão nas decisões consolidadas.

Trocar de modelo no mesmo pool não resolve uma cota já esgotada. O catálogo e a decisão precisam representar esse compartilhamento. A identidade/plano do PO não é um padrão global: Plus, Team, Max ou outros planos entram por evidências da conta. Fable continua condicionado a capacidade e cobertura verificadas, como qualquer modelo futuro.

## 5. Apresentação na interface

Esta seção define intenção de produto para o Neon detalhar usando as skills relevantes, sem redesenhar a identidade visual aprovada.

- **Cabeçalho:** manter os três círculos junto de HS. O popover pode informar a janela bloqueante, a próxima leitura e quantas tarefas esperam aquele pool.
- **Dispatcher e sessão no Agent Dock:** cartão “Pausada por cota”, identificando a janela, o último checkpoint e a próxima reavaliação. Ações: “Aguardar”, “Retomar automaticamente”, “Escolher alternativa”, “Cancelar continuação”. Mostrar claramente quando algo está indisponível.
- **Prévia de transferência:** origem e destino, motivo da escolha, capacidades relevantes, estimativa identificada como tal, checkpoint e limitações. Após uma transferência autorizada, mostrar o evento na timeline.
- **Routing Studio:** seção “Continuidade”, com os mesmos candidatos e motivos do simulador/preview. Políticas aplicadas e revogações ficam auditáveis.
- **Sessões:** fila das tarefas aguardando cota, autorização ou reconciliação. Estado independente da visibilidade do painel; ocultar um painel não cancela uma tarefa.
- **Rodapé:** resumo como “2 tarefas aguardando cota”, sem repetir os percentuais do cabeçalho.
- **Insights:** espera evitada, retomadas bem-sucedidas, intervenções necessárias, falhas de continuidade e custo de reidratação/contexto. Economia estimada precisa de baseline explícita; incluir o custo do handoff, não somar economias sobrepostas nem misturar equivalente de API com dinheiro cobrado.
- **Acessibilidade e idiomas:** pt-BR, en e es; teclado, foco, leitores de tela; cancelamento acessível. Não depender só de cor ou hover.

## 6. Entrega incremental proposta para avaliação

| Etapa | Escopo | Dependências |
|---|---|---|
| Planejar agora | ADR complementar, máquina de estados, capacidades por adaptador, UX, migrações, testes e tarefas | Inspeção real do HEAD; preservar Gate aberto |
| Fundação | Runs/sessões operacionais, eventos, checkpoints, autorização nativa e linhagem | T2.3–T2.8 e ADR-0024 |
| Continuidade assistida | Avisos, espera, retomada acionada pelo usuário, handoff revisável somente leitura | Adaptação e recuperação comprovadas |
| Retomada automática | Opt-in revogável, fila persistente e retomada do alvo original somente leitura | Revalidação e cancelamento testados |
| Transferência automática | Alternativas autorizadas, limite de trocas, orçamento e explicação | Critérios de adequação e isolamento comprovados |
| Escrita e troca preventiva | Continuidade com ferramentas que escrevem; prevenção baseada em estimativas | Gates de v0.3, reconciliação e revisão independente |

Esta sequência é uma hipótese de planejamento. O Neon deve justificar cortes e dependências e propor estimativas somente após decompor o trabalho. Não antecipar datas ou um número único de horas sem base.

## 7. Critérios de aceite que não podem faltar

1. Cota de 5 h volta, semanal permanece bloqueada: nenhum turno começa.
2. Troca de modelo no mesmo pool esgotado: candidato continua bloqueado com motivo.
3. Leitura ausente, vencida, contraditória ou de geração anterior: nenhuma autorização indevida.
4. Conta/workspace/assinatura muda durante a espera: contexto anterior não autoriza retomada.
5. Reset, falha de rede, suspensão e reinício: fila preservada e revalidada, sem tempestade de retries.
6. Cancelamento concorrente com o timer/resposta: não cria turno ou sucessor tardio.
7. Várias tarefas no mesmo pool: leituras agrupadas, prioridade/fairness e concorrência limitadas.
8. Predecessor demora a encerrar ou retoma sozinho: não disputa escrita com sucessor.
9. Ferramenta com efeito desconhecido: bloqueio/reconciliação, sem repetição cega.
10. Arquivo/draft/política muda durante espera: preservar trabalho e detectar incompatibilidade.
11. Checkpoint incompleto, sessão nativa ausente ou capacidade retirada: alternativa explícita; não usar “última sessão” por heurística.
12. Handoff grande demais ou destino sem ferramentas/permissões: não truncar instruções essenciais nem ampliar acesso.
13. Nenhum modelo adequado/coberto ou orçamento esgotado: aguardar ou solicitar decisão.
14. Replay de eventos: ledger e timeline não duplicam consumo/trabalho.
15. Revisão independente: nenhuma transferência reutiliza silenciosamente a sessão do implementador.
16. Testes automatizados usam relógio falso, fixtures e transportes isolados; leituras/live turnos são gates separados, com evidência e autorização aplicável.
17. Limpeza/arquivamento concorrente com espera, retomada ou transferência não remove o checkpoint necessário. Reabertura, cancelamento e mudança de dependências são revalidados antes de descartar; histórico arquivado continua recuperável e detalhe removido aparece como tal.

## 8. Fontes primárias e limites de compatibilidade

Consultadas em 2026-12-09. Documentação atual não substitui os bindings/capabilities das versões instaladas e homologadas pelo HS. Não atualizar CLIs para fazer o plano “funcionar”.

- [Codex App Server](https://learn.chatgpt.com/docs/app-server): oferece `thread/resume`, `thread/fork` e leitura de cotas. Usar IDs precisos e respeitar compatibilidade do modelo/provedor.
- [Claude Code — Interactive mode](https://code.claude.com/docs/en/interactive-mode#wait-for-a-usage-limit-to-reset): espera automática existe no modo interativo elegível; não está disponível em execuções `-p`/background, e sair encerra a espera. A integração programática não pode presumir o mesmo comportamento.
- [Antigravity CLI](https://antigravity.google/docs/cli/reference/): oferece retomada por `--conversation` e seleção de conversa. A lacuna é a coordenação entre sessões e provedores.
- [Antigravity — Plans](https://antigravity.google/docs/plans/): a documentação de AI Pro pago descreve quota Gemini compartilhada entre Neon, Carbon e Hydrogen e reset de 5 h condicionado ao limite semanal.
- [ACP — Session setup](https://agentclientprotocol.com/protocol/v1/session-setup): `load` e `resume` têm contratos distintos e exigem capacidades anunciadas; replay de histórico não é nova execução.
- Evidências locais: `docs/m0/codex-results.md`, `docs/m0/antigravity-results.md`, `docs/m0/claude-results.md`. Revalidar o alcance das provas antes de reutilizá-las como aceite.

## 9. Forma de trabalho e publicação

O Neon xhigh produz o planejamento em branch/worktree de documentação derivada do estado atual; o Sol continua o Gate em sua branch. Revisor independente concentra-se em identidade/autorização, escritor único, efeitos ambíguos e persistência. Astra high pode revisar esses pontos posteriormente; Opus não precisa reabrir toda a investigação.

O PO autorizou em 2026-12-09 o envio do histórico ao GitHub e entregas normais por feature. Preservar commits, publicar branches de trabalho após validação aplicável e verificar o SHA remoto. Isso não aprova merge em `main`, tag, release, alteração de visibilidade ou push forçado. Artefatos ignorados e evidências fora do repositório não são protegidos pelo push do código.

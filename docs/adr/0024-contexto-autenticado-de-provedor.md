# ADR-0024 — Contexto autenticado do provedor e autorização de despacho

- **Status** Proposta para aprovação e implementação antes do despacho real
- **Data** 2026-12-08
- **Origem** B-01 a B-05 da [auditoria da Fase R](../qa/independent-audit-2026-12-08.md)
- **Complementa** [ADR-0019](0019-modos-do-dispatcher-e-orquestrador-governado.md) e o [plano de conta](../plans/ProviderAccountContext-plano.md)

## Identidade e evidência

O core mantém um contexto corrente por provedor. O contexto identifica a conta e o workspace do provedor com referências opacas derivadas de identificadores nativos. Inclui modo de autenticação, geração, fonte, horário e estado de descoberta. Quando a fonte não informa a conta ou o workspace exigido para a ação, o contexto fica desconhecido. O Adaptador Codex pode consultar account/read pelo app-server. Os demais adaptadores dependem de uma interface nativa suportada. A descoberta dispensa leitura de arquivos de autenticação e credenciais.

O plano observado fica associado ao contexto e conserva o valor bruto, a classificação normalizada, a fonte e o horário. As capacidades observadas registram o modelo efetivo, esforço, tier e recursos no mesmo contexto. Uma decisão de cobertura identifica a ação, a geração, as evidências, o intervalo de validade e o resultado incluída, excluída ou desconhecida. O plano configurado na política permanece uma preferência de roteamento. Trocas de assinatura são novas observações e entram em vigor sem alterar código.

## Cotas e transições

O snapshot completo de cotas vem de quota.list. quota.updated emite deltas com kind igual a delta. quota.refresh também retorna somente as janelas atualizadas. O cliente atualiza por provedor, bucket e janela. Uma nova versão do protocolo deve tornar a identidade do contexto parte dessa chave e explicitar a remoção das entradas do contexto anterior.

A troca de conta, workspace do provedor ou modo de autenticação encerra a geração corrente. Perda de descoberta ou evidência vencida bloqueia a autorização. Uma leitura sem plano conhecido registra unknown. Uma janela numérica observada continua visível quando diverge do catálogo. Quotas, lastValid, atestados e decisões de cobertura precisam da mesma geração para entrar em vigor. A migração deve preservar o histórico anterior com contexto desconhecido e inelegível para despacho.

## Autorização antes de iniciar o processo

Imediatamente antes do despacho, o core deve revalidar o projeto e o workspace selecionados, o contexto autenticado ativo e sua geração. A política exige capacidade observada para a ação, o modelo efetivo, o esforço e o tier. A cobertura precisa estar incluída e vigente para essa combinação e os atestados devem corresponder à mesma conta, workspace, geração e escopo. A autorização deve falhar se o alvo efetivo envolver uma escolha implícita que o adaptador não consegue confirmar. Substituições e subagentes passam pelo mesmo controle antes de qualquer execução. O preview compartilha essa decisão sem disparar uma ação.

O backend da Fase R mantém cobrança adicional desativada. settings.set rejeita true e settings.get retorna o valor aplicado pelo core. Um opt-in futuro exige outro contrato com consentimento específico e registro de auditoria.

## Aceite antes da ativação

- Fixtures exercitam troca de conta, workspace, assinatura, modo de autenticação e geração, incluindo resultado tardio da geração anterior.
- O guard bloqueia evidência ausente, vencida, de outro contexto ou incompatível com o modelo efetivo ou tier.
- A política, o preview e o despacho avaliam a mesma combinação na fronteira do core.
- A revisão independente ocorre antes da liberação do despacho.
- A capacidade e a cobertura de Fable e outros modelos futuros entram por evidências do contexto, após validação do adaptador correspondente.

## Estado do protótipo no candidato da Fase R

O SQLite preserva a telemetria anterior e guarda a evidência autenticada separadamente. O preview do core usa referências opacas de conta e workspace. Troca de identidade, modo ou assinatura inaugura outra geração. A descoberta tem prazo e é revalidada no processo corrente. A revogação de atestado exclui provas anteriores ou simultâneas. O guard exige alvo explícito com modelo, esforço, velocidade e tier efetivos, cobertura por projeto e cada janela de cota indicada pela cobertura. As regressões usam fixtures locais.

Cada redescoberta abre uma revisão. Mesmo com conta e workspace iguais, a prévia recusa o alvo até receber um snapshot vinculado à revisão corrente. Uma resposta de uma revisão anterior não pode publicá-lo. O produtor confiável pode confirmar fatos ainda vigentes da mesma geração e publicar com os horários originais, sujeitos aos prazos de cada evidência. Uma janela omitida na revisão permanece indisponível e conserva somente a última cota válida como histórico. Chaves de janela duplicadas e observações com horário inválido, futuro ou anterior à última válida são recusadas. Uma cota indisponível com histórico não autoriza o alvo. Repetir a revogação de um atestado conserva o maior horário registrado.

A interface gerada de `account/read` para o Codex fornece `userId` e o nome de exibição do workspace. A integração precisa de um identificador estável do workspace e evidência nativa da combinação efetiva. Os dados existentes de quota.list e os atestados legados continuam visíveis, sem autoridade para autorizar um alvo. A produção mantém a prévia sem contexto autenticado até a integração de um produtor confiável.

O protótipo original ainda não tinha RPC de execução. A evolução operacional acrescentou preparo, aprovação nativa e revalidação imediatamente antes do turno. A habilitação do despacho de produção continua sujeita ao Gate e à fonte nativa de evidência para a ação e o alvo exatos.

### Sinais nativos disponíveis offline

O contrato gerado do Codex contém `userId` e um nome de exibição em `account/read`. `account/rateLimits/read` oferece `accountId` opcional e `ordinaryUsageAllowed`. As gravações locais de cota confirmam a presença dos dois campos de rate limits, sem estabelecer correspondência com usuário, workspace, modelo, esforço e tier efetivos. O tipo gerado `AccountSession` referencia `selectedWorkspaceAccountId`, mas a união de métodos `ClientRequest` instalada não registra uma operação de descoberta dessa sessão. As gravações dos outros provedores demonstram telemetria de cota, com proveniência insuficiente para identidade e cobertura.

Manter o contexto de produção desconhecido até um adaptador demonstrar essas correspondências. Uma recusa de uso ordinário vinculada à conta pode ser usada como veto. Um sinal positivo isolado não comprova inclusão de um alvo. As fixtures de cota do Radar alimentam telemetria de teste e não publicam evidências de autorização.

### Perfis pessoais, atestação e ações isoladas

Uma conta pessoal pode usar uma referência opaca derivada da identidade nativa quando a fonte confirma explicitamente esse escopo. Nome, ausência de workspace e categoria da assinatura não são prova de conta pessoal. A migração 008 guarda atestados com projeto, provedor, conta, workspace e geração. A interface antiga continua exibindo atestados legados e só um vínculo contextual atual contribui para a admissão. Atestado de excedente desativado complementa a prova de cobertura específica.

Leitura e escrita isolada têm ações de autorização distintas. A confirmação do turno de escrita não amplia o sandbox. A fila pode receber consentimento nativo para um único turno futuro somente leitura com alvo, escopo, contexto e prazo exatos. O core revalida tudo no lançamento e preserva o checkpoint diante de uma recusa. [Continuação funcional BYO-CLI](../plans/Conclusao-Funcional-BYO-CLI-2026-12-10.md)

O [contrato de reconciliação da M0](../plans/Fechamento-Backlog-BYO-CLI-2026-12-10.md#admissão-contextual-compatível-com-a-m0) identifica a evidência ainda exigida por fonte. A entrega preserva o produtor nativo de `ContextEvidence`. Uma eventual exportação autenticada da assinatura precisa provar o mesmo vínculo e vigência antes de alimentar esse contrato.

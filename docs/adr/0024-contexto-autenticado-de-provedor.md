# ADR-0024 — Contexto autenticado do provedor e autorização de despacho

- **Status** Emenda de composição aprovada pelo PO em 2026-12-11. A ativação real continua sujeita ao aceite por provedor.
- **Data** 2026-12-08
- **Origem** B-01 a B-05 da [auditoria da Fase R](../qa/independent-audit-2026-12-08.md)
- **Complementa** [ADR-0019](0019-modos-do-dispatcher-e-orquestrador-governado.md) e o [plano de conta](../plans/ProviderAccountContext-plano.md)

## Emenda de 2026-12-11

O core compõe cobertura de um alvo explícito a partir de uma observação atual da CLI oficial, do catálogo de planos versionado da ADR-0006 e de um atestado nativo do usuário quando exigido. Cada fato guarda fonte, horário e vínculo com o contexto. Sinal negativo, ausente ou vencido bloqueia o despacho. Cotas que autorizam lançamento valem por até cinco minutos. O diálogo informa plano, alvo, origem observada ou declarada e vencimento do atestado, quando aplicável.

O Codex usa o par `userId` e `accountId` obtido na mesma conexão como referência opaca. A composição requer uso ordinário permitido, ausência de créditos e de bloqueio de gasto, e modelo e esforço explícitos. A resposta de preparação deve confirmar modelo, tier padrão, perfil somente leitura e rede desligada. Um redirecionamento observado durante o turno interrompe a execução.

Em X1, o plano Team informou `balance: null` com `hasCredits: false` e `unlimited: false`. A composição aceita esse valor nulo explícito com os dois indicadores negativos e controle de gasto livre. Saldo positivo, campo ausente ou indicadores incompatíveis bloqueiam. O par serve como escopo de conta, sem inferir um identificador de workspace. [Evidência e perfis de homologação](../qa/Homologacao-Operacional-2026-12-11.md)

Claude exige identidade estável observável em `auth status`, uso por assinatura no resultado local de `/usage` e atestado contextual. O perfil `plan` exige homologação do modelo e conferência dos sinais observados durante o turno. Antigravity exige plano observado no ACP, configuração explícita em `plan`, cota Gemini legível, saldo zero e atestado contextual. Admite referência de conta declarada para uso pessoal. A troca externa por outra conta do mesmo plano fica fora da capacidade de observação do aplicativo.

Para o piloto de leitura Antigravity CLI/ACP `1.5.29`, o PO aceitou o saldo numérico zero exibido no Google One como evidência declarada. Essa versão da CLI informa que os créditos estão desativados e omite o número. O diálogo nativo exige que o titular tenha conferido o zero nos últimos cinco minutos na mesma conta autenticada e vinculada ao atestado `AI Credit Overages = Never`. A confirmação vale para um único turno. A prova é registrada como declarada e o processo do turno revalida plano, perfil e cotas imediatamente antes de enviar. Saldo positivo observado, confirmação ausente ou vencida impedem o lançamento. A fila exige nova confirmação interativa para esse caminho. [Atividade de créditos do Google One](https://one.google.com/ai/activity)

A primeira ativação admite um turno de leitura aprovado no momento do envio ou um único turno futuro com consentimento explícito, sempre com cobrança adicional desativada. O consentimento futuro dura até 24 horas e sobrevive à redescoberta da mesma identidade e ao reinício. A fila revalida o alvo, o contexto, a política, a cobertura e a cota imediatamente antes do envio e consome o consentimento uma única vez. No piloto do Antigravity, um diálogo nativo confirma a conta declarada no lançamento. Escrita isolada, continuidade por regra e orquestração semiautônoma dependem das provas e autorizações de suas respectivas etapas. A composição deste escopo dispensa a exportação assinada do provedor. [Implementação e roteiro de homologação](../plans/Integracao-Operacional-Continuidade-2026-12-11.md)

## Identidade e evidência

O core mantém um contexto corrente por provedor. O contexto identifica a conta e o workspace do provedor com referências opacas derivadas de identificadores nativos. Inclui modo de autenticação, geração, fonte, horário e estado de descoberta. Quando a fonte não informa a conta ou o workspace exigido para a ação, o contexto fica desconhecido. O Adaptador Codex pode consultar account/read pelo app-server. Os demais adaptadores dependem de uma interface nativa suportada. A descoberta dispensa leitura de arquivos de autenticação e credenciais.

O plano observado fica associado ao contexto e conserva o valor bruto, a classificação normalizada, a fonte e o horário. As capacidades observadas registram o modelo efetivo, esforço, tier e recursos no mesmo contexto. Uma decisão de cobertura identifica a ação, a geração, as evidências, o intervalo de validade e o resultado incluída, excluída ou desconhecida. O plano configurado na política permanece uma preferência de roteamento. Trocas de assinatura são novas observações e entram em vigor sem alterar código.

## Cotas e transições

O snapshot completo de cotas vem de quota.list. quota.updated emite deltas com kind igual a delta. quota.refresh também retorna somente as janelas atualizadas. O cliente atualiza por provedor, bucket e janela. Uma nova versão do protocolo deve tornar a identidade do contexto parte dessa chave e explicitar a remoção das entradas do contexto anterior.

A troca de conta, workspace do provedor ou modo de autenticação encerra a geração corrente. Perda de descoberta ou evidência vencida bloqueia a autorização. Uma leitura sem plano conhecido registra unknown. Uma janela numérica observada continua visível quando diverge do catálogo. Quotas, lastValid e decisões de cobertura precisam da mesma geração para entrar em vigor. Atestados nativos valem 30 dias para o mesmo projeto, provedor, identidade, plano, modo de autenticação e versão homologada. O histórico anterior permanece inelegível para despacho.

## Autorização antes de iniciar o processo

Imediatamente antes do despacho, o core deve revalidar o projeto e o workspace selecionados, o contexto autenticado ativo e sua geração. A política exige capacidade observada para a ação, o modelo, o esforço e o tier, com conferência efetiva na medida em que a CLI a expõe. A cobertura precisa estar incluída e vigente para essa combinação e os atestados devem corresponder ao contexto definido pela emenda. A autorização deve falhar se o alvo efetivo envolver uma escolha implícita que o adaptador não consegue confirmar. Substituições e subagentes passam pelo mesmo controle antes de qualquer execução. O preview compartilha essa decisão sem disparar uma ação.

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

Os produtores seguem os controles por provedor da emenda. Uma recusa nativa tem precedência. A inclusão depende do conjunto integral de evidências. As fixtures de cota do Radar alimentam a telemetria de teste.

### Perfis pessoais, atestação e ações isoladas

A migração 013 salva os atestados confirmados na interface nativa e invalida os anteriores quando muda o contexto. O atestado supre a informação sobre cobrança adicional que a CLI deixa de fornecer antes do turno. Cota, capacidade e identidade continuam sujeitas aos seus controles próprios.

Leitura e escrita isolada têm ações de autorização distintas. A confirmação do turno de escrita não amplia o sandbox. A fila pode receber consentimento nativo para um único turno futuro somente leitura com alvo, escopo, contexto e prazo exatos. O core revalida tudo no lançamento e preserva o checkpoint diante de uma recusa. [Continuação funcional BYO-CLI](../plans/Conclusao-Funcional-BYO-CLI-2026-12-10.md)

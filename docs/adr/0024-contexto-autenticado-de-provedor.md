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

A Fase R entrega a trava de cobrança e as correções de normalização e deltas. A descoberta nativa, a persistência por contexto, a invalidação de atestados e a ligação ao despacho permanecem pendentes.

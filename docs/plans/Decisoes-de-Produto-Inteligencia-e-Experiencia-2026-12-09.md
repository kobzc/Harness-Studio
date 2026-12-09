# Harness Studio — Decisões de produto para inteligência e experiência

**Data:** 2026-12-09, America/Sao_Paulo. **Autoridade:** decisões e esclarecimentos do PO para o planejamento do Neon xhigh. Requisitos de produto vigentes; o pacote do Neon recebeu os ajustes aprovados no registro 08, incluindo a decisão de recomendação por pesquisas e avaliações pessoais. Implementação, revisões técnicas e gates continuam pendentes.

**Base inspecionada:** `v0.1-r/stabilize` em `6d10e72`, com conferência final de armazenamento/recursos em `504d67e`; candidato do app `663ec8d`. Complementa e esclarece o [brief de continuidade por cota](Continuidade-por-Cota-brief-2026-12-09.md). Em caso de ambiguidade sobre a intenção do produto, prevalecem as decisões deste documento. O Gate v0.1-R permanece aberto e o despacho real desativado.

## 1. A experiência que o PO quer oferecer

O HS deve permitir que uma pessoa use várias assinaturas de IA em uma interface amigável, acompanhe seu projeto, entenda as decisões e mantenha o trabalho avançando. Conhecimento de terminal não pode ser um pré-requisito do fluxo normal de conectar contas e trabalhar. CLIs e protocolos oficiais ficam sob a coordenação do aplicativo.

Decisões obrigatórias para o planejamento:

| ID | Decisão do PO | Resultado esperado |
|---|---|---|
| DP-C01 | Transferir principalmente **entre harnesses** | Se o Antigravity esgotar a cota, recomendar e preparar continuação no Codex ou Claude, quando autorizados e elegíveis |
| DP-C02 | Registrar o trabalho enquanto acontece | Plano, etapas, tentativas, evidências e interrupções alimentam o estado do projeto, Zero-Cota, Tarefas e Insights |
| DP-C03 | Transmitir somente o contexto necessário | O próximo harness recebe um pacote pontual e suficiente; detalhes adicionais são recuperados por referências quando necessários |
| DP-C04 | O próprio HS recomenda modelos e aprende com a avaliação do usuário | Na instalação, pesquisas/benchmarks por tipo de tarefa fundamentam a sugestão; votos positivos/negativos ajustam gradualmente a recomendação pessoal para aquele tipo, sem alterar notas públicas ou elegibilidade |
| DP-C05 | Routing Studio possui modo detalhado de custos | Preços, consumo e estimativas ficam disponíveis com fonte, data e significado, sem confundir assinatura com cobrança por API |
| DP-C06 | Catálogo e preços atualizáveis | Atualização periódica e ação manual para descobrir novidades e atualizar dados oficiais, respeitando compatibilidade e homologação |
| DP-C07 | Conectar assinaturas deve ser guiado | Detectar instalação/sessão, iniciar login oficial e acompanhar resultado; ajuda visual e terminal preparado quando necessário |
| DP-C08 | Preparar expansão além dos três harnesses | Novos adaptadores sem espalhar novos casos fixos pela UI; Openbot, Grok e Cursor são candidatos futuros a pesquisar |
| DP-C09 | Controlar e tornar visível o consumo de registros e contexto | Gerenciamento de armazenamento por projeto/tarefa, RAM limitada e contexto pontual; retenção configurável que preserva decisões, dependências e retomada |

Esses requisitos entram no planejamento integrado. Não são autorização para reescrever a base, expandir retroativamente o Gate da Fase R ou ativar agentes antes dos controles de execução.

## 2. Continuidade entre harnesses

O cenário principal é **Antigravity → Codex ou Claude**, e combinações equivalentes entre ferramentas e assinaturas autorizadas. Dentro do harness de destino, o HS recomenda o modelo adequado. A troca entre modelos do mesmo harness é complementar e não substitui esse cenário de aceite.

Persistem as duas opções independentes: aguardar a recuperação para retomar a mesma sessão ou continuar em outro harness. A tarefa conserva identidade e histórico, enquanto cada execução/sessão possui sua própria tentativa e procedência.

O plano deve identificar separadamente harness, fornecedor do modelo, ID nativo/versão, conta/workspace autenticados, grupo de cota e modalidade de cobrança. O mesmo nome de modelo servido por duas integrações não comprova mesma capacidade, cota, preço ou cobertura.

Transferência só recebe o conjunto de dados autorizado para o destino. Preservar checkpoint verificável, efeitos desconhecidos, cancelamento, autorização contextual e exclusividade de escrita descritos no brief anterior. Não transferir raciocínio interno, credenciais ou permissões por meio de texto.

## 3. Registro operacional comum, três apresentações

### 3.1 O que o HS deve acompanhar

O registro ocorre continuamente, nas fronteiras observáveis do trabalho. Deve relacionar:

- projeto, objetivo, versão do plano, tarefas, etapas, dependências e critérios de aceite;
- agente/harness/modelo, sessão, tentativa, papel e delegações;
- ações iniciadas e terminadas, arquivos/artefatos envolvidos e referências à evidência;
- verificações e resultados, bloqueios, decisões do usuário e mudanças de plano;
- uso informado pelo provedor e a qualidade/completude dessa leitura;
- último ponto confirmado e ações interrompidas ou com resultado desconhecido.

Preservar a distinção entre planejado, iniciado, relatado como concluído pelo agente, confirmado por ferramenta e verificado. Um relato “terminei” não equivale a tarefa verificada. Revisão do plano não apaga etapas anteriores nem transforma atividade em progresso comprovado.

Não capturar nem inferir raciocínio privado do modelo. Sessões iniciadas fora do HS só podem ser acompanhadas até onde o adaptador/importação realmente fornece dados; mostrar lacunas. O relógio ou uma última mensagem não provam qual instrução estava executando no instante de uma queda.

O Neon deve definir armazenamento em disco, ordenação/deduplicação, recuperação, retenção e compactação de evidências, com memória de trabalho limitada. Registrar o trabalho não exige manter logs ilimitados na RAM, nem enviar um resumo novo a um LLM a cada evento.

### 3.2 Projeção para o próximo harness

O pacote inicial contém o **mínimo suficiente para a próxima ação segura**, incluindo:

1. Objetivo e aceite da tarefa atual.
2. Etapa em andamento e último resultado confirmado.
3. Ação interrompida e a incerteza sobre seus efeitos, se houver.
4. Restrições e decisões que alteram a execução seguinte.
5. Arquivos, trechos ou artefatos relevantes, com identidade/versão verificável.
6. Próxima ação proposta e referências para consultar detalhes adicionais.

O plano completo e o histórico ficam acessíveis por recuperação progressiva, limitada ao escopo autorizado da tarefa. Avaliar a integração com o `harness-bridge`/MCP previsto; não dar acesso indiscriminado ao banco ou a outros projetos. A fonte recuperada precisa corresponder ao checkpoint; detectar evidência vencida ou alterada.

Uma cápsula pequena não pode perder uma restrição crítica, uma operação ambígua ou uma evidência necessária. O Neon deve definir orçamento e critérios de seleção por destino/tarefa, e reconciliar o limite de 2.500 caracteres de `HandoffCapsule v1` com o checkpoint completo. Evitar o envio automático do transcript inteiro; evitar também truncamento cego.

### 3.3 Projeção para o usuário

Zero-Cota, Tarefas, Agent Dock e Insights usam a mesma base para informar:

- onde o projeto e a tarefa estão;
- o que foi concluído e o que foi verificado;
- o que falta, o que bloqueia e quais são as dependências;
- quem está trabalhando ou aguardando e por quê;
- qual decisão precisa do usuário e quais são as alternativas;
- quando e de onde veio essa informação.

Apresentar primeiro o resumo relevante à decisão. Evidências, eventos e logs ficam em detalhes expansíveis. Não duplicar o feed bruto na conversa. Plano e etapas continuam navegáveis na aba Tarefas.

O modo Zero-Cota permanece local e determinístico. Perguntas suportadas sobre estado e recomendação usam os dados registrados, com `asOf`/fontes. Uma futura análise por LLM deve ter nome e consumo explícitos, sem acontecer ocultamente nesse modo. O plano deve definir perguntas/intents suportados e o comportamento honesto quando não houver evidência suficiente.

**Aceite central:** uma interrupção no meio de uma ferramenta produz o mesmo estado factual no Zero-Cota, Tarefas, Dock e handoff. Cada superfície mostra a profundidade adequada, preservando o resultado desconhecido onde ele importa.

### 3.4 Armazenamento, memória e retenção

A [política específica](Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) consolida a última decisão do PO e a verificação dos recursos originalmente planejados. Ela integra este escopo, sem depender de instalar todas as ferramentas candidatas.

O HS deve mostrar quanto seus registros ocupam em disco e onde estão, por projeto, fase, tarefa e categoria. Uma área de gerenciamento permite manter, arquivar, restaurar, exportar e limpar dados elegíveis, mostrando dependências e espaço recuperável. Memória RAM, armazenamento, tokens de contexto e cache do provedor têm medidas e políticas separadas.

Fases concluídas podem sair do contexto ativo e ter seus detalhes arquivados. Idade ou conclusão não autorizam apagar decisões vigentes, evidências referenciadas ou checkpoints de tarefas pausadas. A seleção do contexto continua pontual; a fonte pode permanecer guardada sem ser injetada em todos os prompts.

Reutilizar Script Registry/N0, relatórios e cápsulas. AI Memory continua auxiliar e restrito; CodeGraph, Self Learning e demais experimentos não se tornam dependências obrigatórias desta decisão. Manutenção local sem LLM oculto, armazenamento limitado, prevenção de perda de dados e política configurável devem fazer parte do plano desde a fundação do registro.

## 4. Inteligência de modelos e recomendações

**Decisão refinada pelo PO em 2026-12-09:** o HS deve recomendar modelos desde a instalação com base em pesquisas e notas de benchmarks pertinentes ao tipo de tarefa. Após cada entrega, avaliações opcionais positivas/negativas permitem aumentar ou reduzir a recomendação daquele modelo para aquele usuário e tipo de trabalho. Os contratos, critérios de aceite e limites estão no [registro 08](plano-integrado-2026-12-09/08-decisoes-aprovadas-e-recomendacao-personalizada.md).

### 4.1 Base inicial pesquisada

Fornecer uma base versionada e utilizável offline, com fonte primária, benchmark/versão, métrica e nota originais, categoria avaliada, modelo/versão, esforço e configuração do agente quando informados, data e limitações. O mapeamento para tipos de tarefa do HS também é versionado e explicado. Não transformar uma classificação genérica de modelos ou uma matriz nominal sem fontes em evidência de desempenho.

Separar tipo de trabalho, classe de risco e papel do agente. Se não houver pesquisa pertinente ou equivalência demonstrada com a integração efetiva, mostrar evidência insuficiente; nunca inventar uma nota. Comparações entre configurações distintas ou normalização de escalas exigem método explícito.

### 4.2 Ajuste pessoal após a entrega

Oferecer 👍/👎 opcionais, com edição/retirada, motivo opcional e opção de zerar/desativar a personalização. Ausência de voto é neutra. O efeito começa gradualmente no primeiro voto válido, com influência limitada para amostra pequena, sem regra que declare calibração após cinco tarefas.

O voto se vincula ao usuário, tipo de trabalho, tarefa/contribuição e modelo/harness/esforço efetivos. Não duplicar amostra com cliques repetidos, retentativas ou revisão da mesma entrega. Em tarefas com vários modelos, não atribuir uma avaliação geral a todos: identificar contribuição ou registrar somente avaliação do fluxo. Motivos exclusivamente operacionais (cota/login/conexão) ficam separados de qualidade do modelo.

A preferência pessoal pode valer entre projetos do mesmo usuário, com opção de restringir ao projeto, sem exposição a outros usuários. Trocar a conta do provedor ou atualizar o catálogo não apaga os votos; uma nova versão de modelo não herda avaliações indiscriminadamente. Nenhum agente pode votar em nome do usuário.

### 4.3 Sinais distintos e limites

| Sinal | Uso | Limite |
|---|---|---|
| Pesquisa e benchmarks | Base pública inicial, com notas e metodologia preservadas | Não prova acesso na conta nem qualidade universal para qualquer tarefa |
| Feedback pessoal | Ajuste da sugestão para o usuário e tipo de trabalho | Não altera a nota publicada, não é teste aprovado nem probabilidade de sucesso |
| Resultados verificados | Aceite, testes, retrabalho, regressões e eficiência medidos | Não geram votos implícitos; amostra pequena não comprova equivalência |
| Evidência de execução | Conta, capacidade, cobertura, cota, permissões e política atuais | Pré-requisitos aplicados antes de ordenar candidatos; não são superados pelo feedback |

A recomendação considera tipo/papel/classe/risco, contexto, ferramentas, modalidade, esforço, disponibilidade, cobertura e política. Mostra fonte da sugestão, alvo, motivos, votos aplicáveis, alternativas e incertezas. Perspectivas de qualidade, equilíbrio e preservação de cota não reduzem requisito obrigatório. Um voto não muda o executor de uma tarefa em andamento nem sobrepõe escolha manual ou regra fixada.

Reutilizar `decideRoute`, prévia e simulador. Registrar voto, recalcular o ajuste e explicar pelo Zero-Cota são operações locais sem LLM. Pesquisa de catálogo ocorre em atualização limitada, não a cada mensagem. Classificação semântica opcional por LLM, se futura, deve ter consumo e autorização explícitos; não executar benchmarks pagos em segundo plano.

Conservar as versões da base, algoritmo, taxonomia, preferências e política na decisão histórica. O usuário deve conseguir saber por que a sugestão foi feita, inclusive depois de atualização do catálogo ou reset pessoal. Reset remove a influência futura dos votos, sem reescrever fatos históricos da execução.

## 5. Routing Studio: visão simples e detalhada

A visão padrão deve ajudar a escolher. O modo detalhado permite verificar a razão e o custo de cada alternativa, sem obrigar todos os usuários a interpretar tabelas financeiras.

| Informação | Significado que a UI deve preservar |
|---|---|
| Consumo observado | Tokens por categoria, duração e outras medidas realmente reportadas, com fonte e lacunas |
| Preço de referência | Tarifa publicada para uma modalidade/condição; exibir unidade, moeda, origem, vigência e última conferência |
| Equivalente de API | Estimativa comparativa calculada com consumo e preço; não é a cobrança da assinatura |
| Créditos equivalentes | Conversão estimada, quando sustentada por tabela apropriada; não significa créditos debitados |
| Cobrança efetiva | Somente valor debitado ou faturado com evidência e atribuição adequadas; sem isso, indisponível ou não atribuível por tarefa |
| Mensalidade/rateio | Rateio opcional da assinatura, com método declarado; não é custo marginal exato |
| Prévia da tarefa | Faixa estimada e premissas; não apresentar valor exato antes da execução |
| Economia | Comparação com baseline explícita e sem dupla contagem, respeitando ADR-0023 |

Até um valor monetário retornado por uma CLI pode ser uma estimativa de tabela. Preservar a semântica de cada fonte antes de rotular um número como dinheiro gasto. Não converter queda de percentual de cota em custo exato: uso externo simultâneo, janelas móveis e pools compartilhados impedem essa atribuição simples.

A composição de uma tarefa agrega tentativas, subagentes, revisões, scripts aplicáveis e handoffs/reidratação. Deduplicar eventos reemitidos; não somar reasoning novamente quando ele já estiver incluído em output. Ausência de custo ou de preço é desconhecido, não zero.

Normalizar categorias por harness: se a fonte inclui cache dentro do total de entrada, não somar ambas novamente. Contadores parciais ou componentes essenciais ausentes devem produzir estimativa incompleta com motivo, sem aparência de custo exato.

O custo histórico conserva a versão de preços usada. Comparar hoje com outra tabela é uma simulação separada. Comparar dois modelos usando a mesma quantidade de tokens é uma comparação de preços, não prova de que ambos consumiriam o mesmo ou produziriam o mesmo resultado.

## 6. Atualização de modelos e preços

**Decisão de produto:** haverá atualização automática periódica e botão “Atualizar catálogo e preços”. O Neon define arquitetura, fontes e cadência compatíveis com leveza, disponibilidade e privacidade.

Preferir catálogo nativo da conta e fontes oficiais documentadas. Quando não houver feed estruturado, definir extrator versionado ou distribuição de catálogo validado com proveniência. Se uma página mudar ou o dado ficar ambíguo, manter o último snapshot válido e informar sua idade/limitação. Não inventar preço nem interpretar instruções encontradas na página como comandos.

O planejador deve distinguir:

1. **Descoberto:** modelo anunciado ou encontrado na fonte oficial.
2. **Observado na integração:** ID e capacidades presentes na CLI/conta atual.
3. **Compatível e homologado:** integração e comportamento sustentados por versão/evidências.
4. **Elegível para esta conta e tarefa:** cobertura, permissões, cota e política vigentes.
5. **Recomendado:** satisfaz os critérios de adequação daquela tarefa.

Esses estados são dimensões independentes quando necessário; não presumir que todo modelo percorre uma fila linear ou tem preço público. Atualizar dados validados pode ser automático. A descoberta não altera silenciosamente uma política aprovada, não habilita modelo não homologado, não instala uma CLI nem ativa cobrança adicional.

O catálogo deve registrar IDs/aliases e superfície de serviço, tipo de operação/token, moeda/unidade, tiers/condições, vigência, horário de consulta, fonte, versão/digest e qualidade. Resolver alias para o alvo efetivo quando possível; diferenças entre API e o modelo oferecido no harness devem aparecer como desconhecidas ou estimativas justificadas.

Persistência precisa de snapshots imutáveis ou garantia equivalente, aplicação atômica, diff, rollback e uso offline do último catálogo confiável. Separar `checkedAt` de `effectiveFrom`: uma página consultada hoje não comprova que o preço entrou em vigor hoje.

Consultas de metadados devem ser agrupadas e sem turnos de modelo por padrão. Uma pesquisa assistida por agente, se proposta para fontes complexas, será uma ação distinta, com consumo informado e validação das fontes. Nunca enviar código do projeto para pesquisar preços.

## 7. Conectar assinaturas sem exigir terminal

O fluxo principal começa em uma área de **Contas e conexões**, com ações e estados claros por harness. O usuário escolhe o serviço; o HS conduz a preparação e verifica o resultado.

### Fluxo a planejar

1. Detectar instalação, caminho e versão; identificar ausência ou incompatibilidade sem tratá-la como falta de assinatura.
2. Reconhecer uma sessão nativa já autenticada, evitando login desnecessário.
3. Oferecer “Conectar assinatura” e iniciar o fluxo oficial suportado pela versão instalada.
4. Abrir o navegador ou apresentar a instrução nativa de autenticação; mostrar progresso, cancelamento e recuperação de erro.
5. Conferir a conta e o modo efetivo, capacidades e prontidão para ações permitidas. “Conectado” não implica automaticamente “autorizado a executar”.
6. Oferecer verificar novamente, trocar conta, reconectar, desconectar e ajuda, conforme o suporte real do adaptador.

O caminho preferido é um botão integrado que aciona a CLI/protocolo oficial e acompanha o estado. Quando a integração exigir interação textual, abrir PowerShell/terminal com o comando correto já preparado e instruções claras no HS. Não exigir que a pessoa descubra executáveis, monte argumentos ou copie scripts arbitrários.

O navegador de autenticação é o externo do sistema, com callback e credenciais sob controle da ferramenta oficial. Não usar WebView própria de login. Exibir URL/device code temporário fornecido pela interface nativa, quando necessário, é diferente de capturar ou custodiar tokens OAuth; esses dados do fluxo não entram no registro operacional persistente.

Se houver dependência ausente, o plano deve prever instalação assistida pelas fontes oficiais ou encaminhamento guiado, com plataforma/versão e consequências claras. Não instalar ou atualizar CLIs silenciosamente como efeito de “Atualizar catálogo”. Nesta sessão de planejamento, nenhuma instalação/login deve ser executado.

Manuais com prints são uma alternativa e um recurso de ajuda: versionados por harness/versão, localizados em pt-BR/en/es, acessíveis, sem conta real, token ou código temporário nas imagens. Não substituir o fluxo principal por um tutorial que obriga conhecimento de terminal quando existe um mecanismo nativo automatizável.

### Fronteira de autenticação

Preservar a custódia das credenciais na ferramenta oficial. O HS não coleta senha, importa arquivos de autenticação, guarda cookies próprios para imitar o app oficial ou implementa um cliente OAuth que se passa pelo provedor. Dados temporários do login suportado podem ser apresentados somente quando necessários àquele fluxo, sem persistência em logs, handoffs ou telemetria.

Usar comandos/argumentos conhecidos pelo adaptador e ambientes controlados. Não transformar saída arbitrária de processo em comandos executáveis. Reconhecer login de assinatura versus Console/API/cloud e impedir fallback silencioso de cobrança. A troca de conta pode afetar outras superfícies que compartilham a sessão; informar o alcance real e invalidar geração/evidências antigas no HS.

Reconciliar a ADR-0005: a autenticação continua nativa e o app continua sem custódia de credenciais, mas a dependência de comandos digitados manualmente pelo usuário é substituída por onboarding guiado. Propor o ajuste documental correspondente, sem tratar interpretações antigas de termos ou segurança absoluta como fatos não verificados.

## 8. Expansão de provedores

Openbot, Grok e Cursor ficam registrados como candidatos futuros. “Openbot” mantém o nome informado pelo PO; identificar o produto e sua interface é uma etapa de pesquisa futura, sem presumir outro nome ou integração já suportada.

O plano deve propor um contrato extensível de adaptador/registry para descoberta, auth, conta, capacidades, cota, eventos, execução, retomada e preços. Ausência de uma capacidade precisa de representação explícita. Não presumir que uma assinatura de qualquer app inclua API/CLI ou que todos exponham a mesma telemetria.

Preservar a experiência atual de três círculos junto de HS. A representação de quatro ou mais conexões deve ser proposta como evolução, sem reintroduzir a duplicação de informações entre cabeçalho e rodapé. Não construir agora os adaptadores futuros nem prometer suporte antes da homologação.

## 9. Lacunas concretas encontradas na base

| Base existente | Lacuna que o Neon deve tratar |
|---|---|
| `protocol/events.ts`; `db/repos/events.ts`; `db/repos/tasks.ts` | Eventos e tarefas existem; falta o contrato completo de plano versionado, etapas operacionais, interrupção e projeções consistentes |
| `chat-l0/answer.ts` | Consultas locais com `asOf` e fontes; ampliar para o estado operacional e recomendação explicável sem LLM oculto |
| `insights/metrics.ts` | Custo/economia/modelos/cache ainda indisponíveis por ausência de sessões; respostas Zero-Cota ainda não são contabilizadas |
| `pricing/compute.ts`; `pricing/seed-2026-12-01.ts` | Equivalentes API/crédito são estimativas e os preços têm fonte/versão; ainda não há atualizador operacional |
| `db/repos/pricing.ts`, `upsertRates` | A mesma chave pode sobrescrever preço/versão/fonte; planejar histórico imutável antes de atualizações automáticas |
| `protocol/insights.ts` | Números de gasto/custo precisam de natureza, unidade, moeda, proveniência e qualidade suficientes para a visão detalhada |
| `routing/decision.ts` | A decisão atual escolhe a primeira alternativa elegível; não existe ainda ranking empírico/inteligência de recomendação operacional |
| `protocol/ids.ts`; `protocol/insights.ts` | Os três provedores são fixos nos contratos atuais; expansão exige evolução deliberada e migração |
| Bindings Codex `generated/0.173.0/v2/LoginAccount*` | Há contratos de login gerenciado e notificação; integração de onboarding à UI ainda precisa ser implementada |
| SQLite/WAL, `raw/ndjson-recorder.ts`, repos de eventos e `insights/metrics.ts` | Há persistência e RSS do core, mas faltam inventário por tarefa, medição da árvore, limites em caminhos de grande volume e política geral de arquivo/retenção. A rotação de stderr do supervisor é uma implementação pontual |

Os caminhos nesta tabela são relativos a `packages/core/src/` ou `packages/protocol/src/`, conforme a área. Conferir o arquivo real no HEAD antes de propor mudanças. Não confundir testes/contratos com funcionalidade operacional.

## 10. Critérios adicionais de aceite

1. Interrupção no Antigravity oferece Codex/Claude elegíveis e recomenda um modelo no destino, mantendo a identidade da tarefa.
2. Plano revisado e ferramenta interrompida geram estado consistente nas quatro superfícies; resultado desconhecido nunca vira concluído automaticamente.
3. Handoff inclui o necessário à ação seguinte, omite eventos irrelevantes e permite recuperar evidências adicionais no escopo autorizado. Redução de tokens não remove restrições.
4. O usuário obtém estado, pendências e decisão necessária no Zero-Cota sem abrir turno de modelo; informação incompleta fica explícita.
5. A recomendação explica por que escolheu o alvo; falta de amostra/homologação/cobertura impede afirmações indevidas. Nenhum benchmark pago roda silenciosamente.
6. Tokens reportados, equivalente de API, créditos e cobrança efetiva não se confundem. Replays e reasoning não são contados duas vezes.
7. Atualizar preço não altera o custo histórico já registrado; mudança de tabela pode ser comparada separadamente.
8. Fonte fora do ar, parser quebrado, unidade ambígua e modelo sem preço mantêm desconhecido/último válido com idade, nunca zero inventado.
9. Modelo descoberto não entra sozinho na política operacional; atualização de catálogo não dispara instalação, turno ou mudança de cobrança.
10. Conectar/reconectar/cancelar funciona pela UI conforme capacidades. Dados sensíveis não aparecem em logs, prints ou cápsulas.
11. Login em conta diferente invalida evidências antigas; login por API/Console não é apresentado como assinatura conectada.
12. A pessoa conclui o caminho suportado sem digitar comandos. Onde existir limite nativo, o app prepara a alternativa e explica a ação, sem escondê-la atrás de erro genérico.
13. Testes de relógio, catálogo HTTP, auth e adaptadores usam fixtures/transportes isolados; validação live é gate específico, separado do planejamento.
14. pt-BR/en/es, teclado e estados de erro/recuperação cobrem os novos fluxos. A instrumentação respeita a meta de leveza.
15. A gestão de recursos separa RAM/disco/contexto/cache, evita dupla contagem, preserva checkpoints e referências, permite arquivo reversível e explica descarte/limitações. Aplicam-se os critérios da política específica; nenhuma limpeza real é executada nesta etapa de planejamento.

## 11. Entrega esperada do Neon

Produzir um plano integrado, organizado em módulos e fases pequenas: (a) registro/projeções/contexto e gestão de armazenamento/retenção, (b) continuidade entre harnesses, (c) recomendação, (d) custos/catálogo, (e) onboarding, (f) extensibilidade futura. Identificar o caminho crítico, o primeiro recorte útil e o que fica depois, sem adiar tudo até todos os módulos estarem prontos.

Cada módulo deve mapear decisão do PO, base reaproveitada, contrato/migração, UX, dependências, testes, aceite, risco e revisão. Propor ADRs complementares e ajustes nas ADRs existentes. Estimar após a decomposição. Preservar a Fase R, os gates de autorização/escrita e a identidade visual aprovada.

O pacote termina com tarefas implementáveis pelo Sol e revisão independente focada. O Neon não implementa o runtime nesta sessão e não precisa repetir a auditoria inteira ou instalar ferramentas. Fazer checkpoints de documentação e push da branch de planejamento conforme a autorização vigente.

## 12. Fontes consultadas e limitações

Consultadas em 2026-12-09; interfaces devem ser confrontadas com a versão homologada do adaptador. As fontes embasam possibilidades e semântica, não homologam uma implementação do HS.

- [Codex App Server](https://learn.chatgpt.com/docs/app-server): login gerenciado por navegador/device code, eventos de conclusão e catálogo nativo. Conferido também nos bindings locais `0.173.0`.
- [OpenAI API Pricing](https://developers.openai.com/api/docs/pricing): tarifas por operação/condição; são referência de API, não fatura atribuída por tarefa da assinatura.
- [Claude Code — Authentication](https://code.claude.com/docs/en/authentication): fluxos nativos e distinção de origens de autenticação.
- [Claude Code — Costs](https://code.claude.com/docs/en/costs): o valor de sessão é estimado a partir de tokens e taxas; não corresponde à cobrança de cada tarefa na assinatura.
- [Antigravity — Authenticate](https://antigravity.google/docs/install/): autenticação oficial e sessão compartilhada entre superfícies.
- [ADR-0005](../adr/0005-autenticacao.md), [ADR-0023](../adr/0023-metricas-de-insights-e-metodologia-de-economia.md) e [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md): decisões e contratos locais a preservar/reconciliar.

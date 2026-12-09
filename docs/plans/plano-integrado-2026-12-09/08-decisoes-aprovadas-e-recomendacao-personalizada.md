# 08 — Decisões aprovadas e recomendação personalizada por avaliações

**Data:** 2026-12-09, America/Sao_Paulo. **Estado:** direção de produto aprovada pelo PO; desenho técnico e implementação sujeitos às revisões e aos gates aplicáveis. **Base do planejamento:** `89e46c3` / pacote Neon `267bb27`. Esta atualização altera documentos, não o aplicativo. O Gate v0.1-R permanece aberto e o despacho real desativado.

## 1. Autoridade e precedência

O PO aprovou os ajustes técnicos discutidos sobre o relatório do Neon e acrescentou uma decisão específica à **DP-C04**: o HS começa recomendando modelos a partir de pesquisas e resultados de benchmarks pertinentes ao tipo de tarefa; depois ajusta a recomendação para cada usuário com suas avaliações positivas ou negativas das entregas.

Este registro consolida essa decisão e os ajustes aceitos. Em conflito com propostas anteriores do pacote, prevalecem este documento e as [decisões canônicas de produto](../Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md). A aprovação de direção não atesta que todos os algoritmos, esquemas SQL, protocolos de retenção ou controles de execução já foram validados. As pendências do Gate e a revisão independente de segurança continuam exigidas.

Os IDs canônicos são: C01 continuidade entre harnesses; C02 registro do trabalho; C03 contexto mínimo suficiente; C04 recomendação; C05 custos detalhados; C06 atualização do catálogo; C07 login guiado; C08 extensibilidade; C09 gestão de armazenamento, memória e retenção. Numerações divergentes em documentos anteriores não criam decisões adicionais.

## 2. Ajustes aceitos sobre o relatório do Neon

| Tema | Decisão vigente | Limite e consequência para execução |
|---|---|---|
| Retenção | Começar com inventário, alertas e prévia; arquivamento automático e expiração definitiva desligados por padrão. Idades de 14/90 dias e alertas globais de 1,5/3 GB e por projeto de 500 MB/1 GB são pontos de partida configuráveis. | Idade, conclusão de fase ou orçamento não superam dependências, evidências protegidas ou tarefa pausada. Não são tetos universais nem autorização para apagar registros. |
| RAM e streams | Medir disco, RAM, contexto e cache separadamente; reservar gravação dos fatos indispensáveis. | 512 MB de RSS do core não é meta de RAM do aplicativo completo. Um limite de stream não autoriza perder restrições, resultados desconhecidos ou evidências necessárias. Se a durabilidade mínima falhar, impedir nova execução e levar a atual a parada segura. |
| Retomada por cota | Notificar e pedir confirmação por padrão; retomada automática somente-leitura exige adesão à política. Transferência pré-autorizada pode ocorrer dentro do escopo explicitamente configurado. | Revalidar conta, geração, workspace, modelo efetivo, cobertura, cota, política e atestados no lançamento. Passar `resetsAt` não comprova disponibilidade. |
| Login | Priorizar o fluxo oficial integrado que a integração suporte e tenha sido validado; oferecer ajuda e terminal preparado como alternativa. | Credenciais permanecem sob a custódia do CLI/provedor. Não impor um bloqueio genérico de termos de uso sem uma exigência concreta da integração. |
| Catálogo | Atualização automática de metadados ligada por padrão, com cadência inicial conservadora de 24 h enquanto aberto e online; botão manual, desativação e modo offline. | Snapshots validados, diff e rollback. Atualizar metadados não atualiza CLIs, concede cobertura ou altera a política do projeto. |
| Migrações | Ordem proposta: `004` planos/sessões; `005` armazenamento; `006` catálogo; `007` continuidade. Feedback entra em migração aditiva posterior, usando o próximo número livre no momento da implementação. | Não reutilizar `003_provider_contexts`. Confirmar dependências reais e a sequência do checkout; renumerar arquivos de proposta não prova que as chaves e migrações estão corretas. |
| Erros e cota | Distinguir erro transitório, indisponibilidade, autenticação e esgotamento confirmado de janela/pool. | Um HTTP 429 isolado não significa esgotamento de cinco horas ou semanal. Retries transitórios são limitados; fila de reset exige evidência apropriada. |
| Exclusividade de execução | Exigir prova de parada do predecessor antes da execução sucessora com efeitos conflitantes. | Fencing no banco impede concessões concorrentes, mas não encerra um processo do sistema operacional que continua executando. |
| Entregas | Resolver o Gate vigente; executar incrementos pequenos com revisão própria. Entregar registro/checkpoint/inventário úteis antes de automações avançadas de retenção e expansão. | Aprovar este escopo não libera um bloco inteiro de tarefas sem revisão. Estimativas anteriores precisam refletir o desdobramento da recomendação. |

A cápsula de contexto usa seleção estruturada e recuperação progressiva. Se o mínimo seguro não couber no orçamento, retornar uma limitação explícita para resolver antes da retomada; nunca cortar texto cegamente para cumprir 2.500 caracteres. Um resumo não substitui o checkpoint durável nem prova que o sucessor recebeu o estado interno do modelo anterior.

## 3. Recomendação inicial: pesquisas e benchmarks por tipo de tarefa

### 3.1 Base utilizável desde a instalação

O instalador deve incluir uma base de pesquisa versionada que funcione offline. Ela relaciona resultados de benchmarks e sua interpretação ao **tipo de trabalho**, sem exigir que o usuário construa uma matriz. O atualizador pode renovar essa base, conservando o snapshot anterior e a procedência. A primeira versão dessa base ainda precisa ser pesquisada e implementada; este documento não fornece notas atuais de modelos nem homologa uma classificação nominal.

Separar `taskType` (por exemplo, investigação, implementação localizada, contrato entre módulos, arquitetura/migração ou revisão) de classe de risco `N0`–`N3+`, papel do agente e requisitos obrigatórios. Uma classe ampla de risco não é um benchmark. Uma tarefa N0 resolvida por script local não recebe artificialmente um modelo nem voto atribuído a ele.

Cada resultado de pesquisa registra pelo menos:

- fonte primária e URL, responsável pelo benchmark, nome/versão e data da avaliação;
- tarefa/categoria avaliada, métrica, unidade, direção da escala, valor original e amostra/incerteza quando publicadas;
- identidade e versão do modelo, esforço quando informado, configuração do agente/harness, ferramentas, orçamento e limitações publicadas;
- data da coleta, digest/snapshot da evidência e estado da comparação com o modelo realmente servido pela integração do HS;
- mapeamento para tipos de tarefa do HS, justificativa, versão do método e eventual transformação usada no ranking.

Conservar a pontuação original. Não tirar média cega entre porcentagem de testes resolvidos, preferência humana, velocidade e outros indicadores; não comparar configurações diferentes como se fossem o mesmo ensaio. Quando a fonte não informar configuração, amostra ou equivalência com a integração, registrar essa ausência. A melhor nota num benchmark de código não demonstra automaticamente a melhor escolha para desenho visual ou auditoria.

**Fontes metodológicas primárias consultadas:** [SWE-bench](https://www.swebench.com/) apresenta resultados por conjunto e configuração de agente; [Terminal-Bench](https://www.tbench.ai/) distingue modelo e agente; [LiveBench](https://livebench.github.io/) separa categorias e versões da avaliação. São exemplos de fontes a avaliar e mapear, não uma lista definitiva nem endosso automático de qualquer resultado.

Preferir fontes oficiais dos mantenedores do benchmark e relatórios primários dos fornecedores, com origem identificada. Separar resultados publicados pelo próprio fornecedor de avaliações de mantenedores independentes. Fonte permitida para pesquisa de qualidade não se torna autoridade de preço ou cobertura de assinatura. Não executar código encontrado nessas páginas.

### 3.2 Dado ausente e atualização

Sem pesquisa pertinente, mostrar **“Evidência insuficiente para este tipo de tarefa”**, sem inventar nota zero, nota de 100% ou equivalência. O destino pode continuar disponível para seleção manual se satisfizer os requisitos de execução. Evidência de uma variante de API não homologa automaticamente o mesmo nome em outra integração.

Atualizar a base pública não apaga avaliações pessoais, não reescreve explicações históricas e não inicia tarefas. Uma nova versão de modelo não herda automaticamente todos os votos de outra; aliases e compatibilidades exigem resolução versionada e auditável. Usar a última base válida offline e informar sua data.

## 4. Personalização por avaliações do usuário

### 4.1 Fluxo e escopo

Após uma entrega, oferecer **“Gostei” (👍)** e **“Não gostei” (👎)**, opcionais. O voto influencia recomendações futuras para **aquele usuário, aquele tipo de tarefa e o alvo efetivamente responsável**. O HS deve mostrar o tipo atribuído à tarefa e permitir corrigir uma classificação equivocada de modo auditável.

- Ausência de voto é neutra; não criar feedback pelo silêncio, encerramento do aplicativo ou resultado de teste.
- O usuário pode trocar ou retirar o voto. Repetir a mesma requisição/clique não aumenta a amostra. Somente um novo voto explícito do usuário sobre uma entrega revisada substitui o voto ativo da mesma tarefa/contribuição. Preservar a versão de entrega avaliada; a nova entrega sozinha não cria voto nem reaplica o anterior como avaliação da nova versão.
- Registrar modelo efetivo, versão quando disponível, esforço, harness/integração, papel, tarefa, entrega e tentativa ou contribuição. Não atribuir o voto ao modelo apenas solicitado se houve substituição.
- Um voto geral numa entrega com vários harnesses avalia o resultado do fluxo. Só ajustar a nota pessoal de um modelo quando houver contribuição atribuível escolhida ou confirmada; não premiar ou penalizar todos os subagentes automaticamente.
- Permitir motivo opcional curto. Falha de login, cota esgotada ou queda da conexão são sinais operacionais, separados de qualidade do modelo. Quando o motivo for apenas infraestrutura, manter feedback do fluxo sem convertê-lo em penalidade de qualidade.
- O perfil é local por usuário, com separação de outros usuários. A preferência pode valer entre seus projetos para o mesmo tipo de tarefa; oferecer restrição por projeto. Trocar a conta do provedor não apaga automaticamente esse perfil.
- Não enviar avaliações, código ou comentários para um serviço de treinamento/telemetria por padrão. Nenhum agente ou método MCP pode emitir um voto em nome do usuário.

Personalização ligada por padrão só produz efeito depois de um voto. Oferecer desativação, inspeção do histórico, alteração/retirada e reset com escopo claro (tipo de tarefa, projeto quando aplicável ou perfil inteiro). Desativar conserva os votos sem aplicá-los; reset os retira do estado ativo e de qualquer agregado que possa reaplicá-los. O catálogo público permanece disponível.

### 4.2 Três sinais distintos

| Sinal | O que representa | Como influencia o HS |
|---|---|---|
| Pesquisa/benchmark | Resultado publicado sob uma metodologia identificada | Fundamenta a recomendação inicial para tipos comparáveis de trabalho |
| Avaliação pessoal | Preferência do usuário sobre uma entrega atribuível | Ajusta gradualmente a recomendação daquele usuário para esse tipo de trabalho |
| Verificação operacional | Testes, aceite, retrabalho, regressões, tempo e consumo observados | Expõe qualidade verificada e eficiência, separadamente; não é voto implícito nem comprovação de equivalência entre modelos |

Um 👍 não aprova teste falho nem altera `verified_done`. Um 👎 não transforma um teste aprovado em falha. Nenhum voto desbloqueia execução, permissões, modelo não homologado, uso de créditos extras ou requisito crítico de qualidade. Priorizar filtros de elegibilidade e políticas vinculantes; ordenar apenas os candidatos admissíveis.

### 4.3 Ajuste gradual e explicável

O ajuste começa no primeiro voto válido, com influência pequena e limitada quando a amostra é pequena. Votos positivos aumentam e negativos diminuem a recomendação pessoal para o mesmo tipo de tarefa, mantendo as demais entradas constantes e respeitando a saturação do limite. O efeito cresce gradualmente com evidência pessoal adicional; não existe um salto de “cinco tarefas = modelo calibrado”.

Fica substituída a regra anterior de `sampleSize >= 5`, promoção por `+15 p.p.` de aceite ou `0,7×` tokens. Menor consumo é informação de eficiência, não prova automática de que um modelo tem qualidade equivalente.

Uma família possível para implementação é `S = clamp(B + λ × (P − N) / (P + N + κ), 0, 1)`, onde `B` é um índice interno fundamentado na pesquisa, `P/N` são votos ativos atribuíveis e únicos, `κ > 0` reduz a influência de amostras pequenas e `λ` limita o ajuste. **É uma referência técnica, não fórmula ou constantes obrigatórias aprovadas pelo PO.** O implementador deve escolher e versionar o método, justificar os parâmetros e provar as propriedades abaixo. O índice não é uma nota publicada nem probabilidade de sucesso.

Não criar `B = 0` quando faltar pesquisa. Nesse caso, exibir separadamente a preferência pessoal existente e a lacuna de pesquisa, sem apresentar uma recomendação “fundamentada em benchmarks” inexistente. Se a base não permite normalização defensável, preferir uma ordenação explicável por critérios a uma falsa precisão numérica.

Conservar lado a lado origem pública, quantidade de votos positivos/negativos e intensidade do ajuste. Nunca anunciar confiança estatística a partir de poucos votos nem experimentar modelos inferiores silenciosamente para colher feedback. Escolha manual e regras fixadas pelo usuário permanecem respeitadas; um voto não troca o executor de uma tarefa em andamento.

## 5. Contratos e persistência a planejar

Os contratos do [doc 02](02-contratos-e-migracoes.md) e os incrementos do [doc 06](06-plano-executavel-sol.md) devem separar:

| Registro | Campos e invariantes centrais |
|---|---|
| `BenchmarkEvidence` | ID imutável, fonte primária, benchmark/versão/categoria, métrica/valor/unidade/direção, modelo/configuração, datas, tamanho de amostra/incerteza se publicados, digest e snapshot |
| `TaskResearchProfile` | `taskType`, versão da taxonomia, evidências referenciadas, método/versão do mapeamento e ranking, justificativa e limitações; não guarda votos |
| `TaskFeedback` | perfil pessoal, tarefa/contribuição lógica, entrega/tentativa, tipo e versão, alvo efetivo, voto/motivo, escopo, revisão e timestamps; chave de idempotência; no máximo um voto ativo por perfil+tarefa+contribuição |
| `PersonalPreferenceProfile` | escopo de usuário/projeto, habilitação, versão do algoritmo, geração do perfil/reset e regras de aplicação; sem credenciais de provedor |
| `RecommendationDecision` | alvo, elegibilidade e política; base pública/evidências; versão do perfil pessoal, votos aplicáveis e ajuste; métricas verificadas em seção própria; versões do algoritmo/taxonomia, `asOf` e motivos legíveis |

Feedback e snapshots públicos têm ciclos de vida distintos. O método deve conseguir recalcular o estado ativo a partir de votos vigentes. Revisões/retiradas/reset invalidam caches e agregados correspondentes, com controle de concorrência; replay e mensagens atrasadas não podem ressuscitar voto retirado ou anterior ao reset. Trocar o tipo da tarefa recalcula a atribuição sem deixar o mesmo voto em duas categorias.

O resumo histórico de uma decisão pode conservar sua razão, versões e contagens utilizadas naquela ocasião, com rótulo de estado histórico; ele não participa de uma futura recalibração após reset. Comentários pessoais e eventos de voto obedecem ao controle de armazenamento/privacidade e exclusão escolhidos pelo usuário. Limpar logs brutos ou arquivar uma tarefa não pode alterar silenciosamente os votos ativos. Se o usuário remover feedback, retirar sua influência dos agregados; não mantê-la oculta.

Planejar autorização de RPC para feedback originado na UI autenticada do usuário, leitura escopada e bloqueio por padrão para sessões de agentes/bridge. O isolamento existente de IPC continua um pré-requisito; não basta confiar em um campo `actor: user` informado pelo chamador.

Evoluir o contrato de recomendação com versão explícita: um único `confidence`/`sampleSize` não representa pesquisa, votos e testes ao mesmo tempo. Migração aditiva para registros pessoais, com dados legados preservados e sem inventar feedback histórico. A proposta `006` comporta metadados públicos; a persistência de votos usa o próximo número livre do checkout no incremento correspondente, sem reservar um número conflitante por antecipação.

## 6. Experiência do usuário

- **Dispatcher e prévia de transferência:** “Baseada em pesquisas” inicialmente; “Personalizada para você” quando houver efeito de avaliações. Exibir motivo curto e acesso a fontes, amostra e alternativas. Controles de cota e disposição geral aprovados não mudam.
- **Routing Studio detalhado:** separar evidência pública (nota original, benchmark, configuração, data e link), preferência pessoal (positivos/negativos e influência), verificação/eficiência e elegibilidade/custo. Não apresentar uma coluna ambígua “nota do modelo”.
- **Entrega/Tarefas:** par 👍/👎 com rótulos acessíveis, motivo opcional, indicação de quem será avaliado, edição/retirada e explicação de influência. Para várias contribuições, avaliação geral e avaliação atribuída têm escopos visíveis.
- **Configurações:** personalização ativa/inativa, escopo, histórico e reset com resumo do que será afetado. Pesquisa permanece após reset.
- **Zero-Cota:** responder localmente por que o modelo foi recomendado, quais fontes e votos foram considerados e o que está indisponível. Sem chamada LLM escondida para pontuar, registrar voto ou recalcular.

Todos os fluxos devem funcionar em pt-BR, en e es, por teclado e leitor de tela. Cor/emoji não são a única indicação do voto. Atualizações de feedback não devem causar perda de foco, duplicação de entrega ou reenvio de tarefa.

## 7. Critérios de aceite obrigatórios

| ID | Cenário verificável |
|---|---|
| REC-01 | Instalação sem histórico usa seed pesquisado/versionado, com fonte e evidências pertinentes; ausência explícita quando não houver comparação adequada. Funciona offline. |
| REC-02 | Voto positivo aumenta e negativo reduz o ajuste daquele alvo/tipo, mantidas as demais entradas; não altera pontuação original nem avaliações de outro tipo/usuário. |
| REC-03 | Sem voto não há penalização; primeiro voto tem efeito limitado; não existe promoção automática após cinco tarefas. |
| REC-04 | Repetição/replay não duplica amostra; troca, retirada e reset recalculam corretamente, inclusive sob concorrência e mensagens atrasadas. |
| REC-05 | Feedback acompanha modelo efetivo e tipo corrigido; aliases/novas versões não herdam preferência sem regra validada. |
| REC-06 | Voto global em tarefa multi-harness não é distribuído a modelos sem atribuição; motivo exclusivamente operacional não reduz qualidade do modelo. |
| REC-07 | Testes e avaliação pessoal permanecem independentes. Nenhum voto supera bloqueio de conta/cobertura, política de segurança ou requisito de qualidade. |
| REC-08 | Atualizar/retroceder catálogo preserva votos e motivos históricos; desligar personalização usa só a base pública; reset não é revertido por restauração de cache. |
| REC-09 | UI mostra pesquisa, preferência e métricas separadas, com amostra/versão/fontes; dados ausentes e comparação entre integrações não equivalentes ficam explícitos. |
| REC-10 | Personalização não vaza entre usuários; agentes/MCP não conseguem fabricar voto; comentário e histórico respeitam escopo, exclusão e inventário de armazenamento. |
| REC-11 | Registro/cálculo/explicação operam localmente sem turnos de modelo ou pesquisa web por mensagem; atualização pública é limitada e preserva último snapshot válido. |
| REC-12 | Teste de UI confirma votar, alterar, retirar e resetar em pt-BR/en/es, por teclado; sem iniciar execução nem modificar tarefa em andamento. |

As tarefas C1a/C1b/C1c cobrem pesquisa, persistência e ranking; C3/C4 cobrem apresentação, explicação e integração. O método de ranking deve ter testes de propriedades e exemplos representativos, não testes que apenas reproduzem uma fórmula. Esta atualização não cria uma nova aprovação estatística de modelos nem amplia automaticamente o escopo do Gate v0.1-R.

## 8. Governança de entrega

Este arquivo é uma decisão técnica durável, não um brief de execução. Briefs e prompts de agentes são transmitidos somente em mensagens e não devem ser criados, adicionados a documentos ou commitados. Código, testes, instruções permanentes do projeto, especificações, ADRs e relatos factuais continuam versionados normalmente.

A remoção dos prompts já existentes do histórico é uma operação separada, solicitada para depois do relatório do Sol. Esta atualização não faz remoção via commit de limpeza, reescrita do histórico, force push, merge, tag ou release. O commit normal de documentação preserva esse compromisso.

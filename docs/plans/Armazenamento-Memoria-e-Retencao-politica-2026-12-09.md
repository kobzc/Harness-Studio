# Harness Studio — Armazenamento, memória e retenção

**Data:** 2026-12-09, America/Sao_Paulo. **Base inspecionada:** `v0.1-r/stabilize` em `504d67e7d93bd34f8358eaba49b2f9f37a07c5d0`.

**Autoridade e alcance:** detalhamento da decisão de produto **DP-C09**: registrar o trabalho com consumo controlado, mostrar o uso de recursos por projeto/tarefa e permitir seu gerenciamento. Complementa as [decisões consolidadas](Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md) e o [brief de continuidade](Continuidade-por-Cota-brief-2026-12-09.md). Os requisitos abaixo orientam o planejamento; contratos, algoritmos, limites numéricos, defaults e fases serão propostos pelo Neon e revisados. Não é implementação nem aprovação do Gate v0.1-R.

## 1. Quatro consumos diferentes

| Dimensão | O que representa | Como reduzir / como apresentar |
|---|---|---|
| **Armazenamento local** | Banco, registros de execução, evidências, índices, checkpoints e arquivos auxiliares em disco | Inventário, referências, deduplicação, compressão, arquivamento e descarte elegível; bytes por projeto/tarefa/categoria |
| **Memória em uso** | RAM e memória comprometida dos processos do app e agentes, conforme a métrica | Consultas paginadas, buffers limitados, streaming, listas virtualizadas e descarregamento de dados inativos; método e escopo explícitos |
| **Contexto do agente** | Conteúdo efetivamente enviado/carregado na sessão do modelo | Seleção pontual, pré-voo, cápsula e recuperação progressiva; tokens observados ou estimados, capacidade e fonte |
| **Cache do provedor / Warm Chats** | Reutilização oferecida pelo serviço e capacidade de retomar uma sessão | Estados/capacidades independentes; não depende de manter todos os logs na RAM do HS |

Arquivar localmente não prolonga o cache do provedor. Filtrar contexto pode reduzir tokens sem reduzir disco, pois a evidência bruta continua guardada. Descartar páginas da RAM não apaga o histórico em disco. A interface e os Insights não devem misturar essas economias.

## 2. Verificação dos recursos planejados originalmente

As fontes iniciais distinguiam skill, script, MCP e módulo de produto: uma instrução instalada não é automaticamente uma função executável por todos os harnesses. O acervo histórico foi lido; as decisões consolidadas posteriores limitam a proposta inicial.

| Recurso | Decisão encontrada nas fontes | Uso adequado nesta política / estado observado |
|---|---|---|
| **Script Registry / N0** | Faixa 1 do mestre v3; ADR-0010 aprovada | Base para operações locais determinísticas. Hoje há `verify.bundle`, `report.build`, `routing.apply`, `git.diff-summary`, `spec.status`. Não há gestor geral de armazenamento nem `context.capsule` operacional no registro inspecionado |
| **Pré-voo, Precision Mode e filtro estilo RTK** | Faixa 1; T2.7 do plano v2. Pré-voo até 4.800 caracteres, Precision Mode até 320 no primeiro turno; filtro preserva falhas, stacks e `raw_ref` | Reduzir o contexto enviado sem apagar a fonte. Permanecem capacidades planejadas; “estilo RTK” não comprova instalação do RTK externo |
| **Caveman** | Proposta original de redução de redundância; **Proxy e Auto descartados** no mestre v3 | Reaproveitar os princípios no filtro próprio e Precision Mode. Não instalar o proxy/Auto nem delegar descarte de dados a essa ferramenta |
| **Handoff Capsule + `harness-bridge`** | Faixa 1; T2.10, `HandoffCapsule v1` até 2.500 caracteres, consulta com escopo | Separar checkpoint durável completo da cápsula pontual. Tabelas/contratos existentes não comprovam handoff operacional |
| **AI Memory** | Índice auxiliar restrito a **handoffs e ADRs ligados ao código**; integração no backlog pós-v0.3 do plano v2 | Recuperar decisões com projeto/branch/SHA e proveniência. Não vira fonte de autoridade, depósito integral de logs ou dependência obrigatória da retenção |
| **CodeGraph + slicer AST/LSP** | Faixa 2, após baseline e experimento pareado; candidatos históricos incluem duas implementações de CodeGraph | Recuperar símbolos/dependências relevantes, mantendo índice versionado e fallback. Não carregar grafo completo por padrão nem assumir que índice desatualizado autoriza exclusão |
| **Self Learning** | Apenas propostas; backlog pós-v0.3. Promoção revisada para script N0, regra por caminho ou skill sob demanda | Sugerir padrões reutilizáveis. Não alterar políticas, instruções ou retenção silenciosamente |
| **Auditor de contexto, mapa do repositório, multiplexador MCP e compactação em fronteira** | Faixa 2; adoção depende de redução demonstrada no custo total até o aceite, sem perda de qualidade | Experimentos futuros. Compactação semântica de conversa não se confunde com compressão reversível de arquivos |

O parecer M0 histórico registrou um MCP `ai-memory` com 23 ferramentas, **sem funcionamento exercitado**, e CodeGraph/Caveman/Self Learning não instalados naquele momento. Isso não comprova integração atual no HS nem o estado global atual desses serviços no computador.

O inventário atual de skills do projeto é de design/frontend/documentação: Archify/Archify PR, conjunto de design, frontend-design, ui-ux-pro-max e Impeccable. `skills-lock.json` só lista Archify/Archify PR e não representa todo o inventário. Essas skills podem auxiliar a arquitetura e a UI deste painel; não implementam a gestão de recursos do produto. As skills Superpowers citadas no plano são do processo de desenvolvimento.

**Consequência para o Neon:** priorizar dados estruturados, relatórios, cápsulas e scripts N0 já aprovados. Não converter experimentos adiados em dependências obrigatórias, nem instalar novas ferramentas nesta sessão. A política de armazenamento funciona mesmo sem AI Memory, CodeGraph ou micro-IA local.

## 3. Base implementada e lacunas pertinentes

| Área verificada | Reaproveitamento / limite |
|---|---|
| `config/paths.ts`; `db/sqlite.ts`; migration `001_init.sql` | Diretório `%LOCALAPPDATA%\HarnessStudio`, SQLite/WAL, eventos, tarefas, runs, ledger e handoffs. Ainda falta inventário de artefatos e referências de retenção |
| `db/repos/events.ts` | IDs de projeto/tarefa/run e `raw_ref`; algumas consultas usam `.all()` e podem carregar históricos completos. Planejar paginação nos caminhos de grande volume |
| `raw/ndjson-recorder.ts` | Gravação redigida. `record()` não trata o retorno de `stream.write()`; `readRecording()` lê o arquivo completo. São riscos estáticos de crescimento, não incidentes reproduzidos nesta verificação |
| `core_supervisor.rs` | Retenção pontual de stderr: limite de 1 MiB, um arquivo rotacionado e cauda de 20 linhas. Isso não é uma política geral para eventos, cota, evidências ou handoffs |
| `rpc/methods.ts`, quota reader/repos | `perf.ndjson`, snapshots e raws de cota possuem caminhos de crescimento; não foi encontrado serviço geral de retenção/arquivamento nesses módulos |
| `insights/metrics.ts` | `process.memoryUsage().rss` mede apenas o processo Node do core. Não equivale à árvore completa nem a memória por tarefa |
| `tools/bench/measure.ps1` | Benchmark da árvore com working set e memória privada; não é um monitor contínuo por tarefa. Preservar método, processos e intervalo de amostragem |
| `report-build/index.ts` | Relatório determinístico com alvo de resumo sem truncamento. O estimador atual conta palavras; não apresentar isso como tokenização exata do modelo |

O `dedup_key` do ledger evita duplicar lançamentos de consumo; não comprova deduplicação física de arquivos. A busca encontrou fundações e uma rotação específica, não um coletor geral de lixo, painel de armazenamento ou política operacional pronta.

## 4. O que pode envelhecer e o que continua importante

**Encerrar uma fase é sinal para reduzir o contexto ativo e avaliar arquivamento. Não prova que todas as suas informações perderam valor.** Uma decisão inicial sobre autorização pode continuar governando a última fase; um teste antigo pode sustentar o status de uma tarefa atual.

O Neon deve propor um ciclo que mantenha estas distinções:

| Tratamento | Efeito | Limite |
|---|---|---|
| **Contexto ativo** | Somente fatos, trechos e restrições necessários à ação atual entram no prompt; a RAM mantém conjuntos de trabalho limitados e recupera detalhes sob demanda | O restante continua consultável; não significa enviar todo o histórico |
| **Registro detalhado recente** | Histórico em disco, consultado por páginas | Limites por classe de dado, tamanho e dependência, não uma janela universal |
| **Arquivo compactado** | Registro concluído guardado de forma reversível, com manifesto e restauração sob demanda | Não reescrever silenciosamente evidência; preservar IDs, hashes e resolvedor de referências |
| **Resumo ou agregado** | Projeção pequena para navegação, Zero-Cota e Insights | Não substitui fonte, não prova o que foi omitido e não reconstrói detalhe apagado |
| **Descarte elegível** | Remove detalhe/cache que cumpriu a política e não tem dependências protegidas | Prévia do impacto, autorização pela política escolhida e registro da limitação resultante |

Proteger da limpeza automática comum:

- tarefas em execução, pausadas por cota, aguardando revisão, transferência ou reconciliação; respectivos checkpoints, drafts e artefatos necessários;
- efeitos de ferramentas ainda desconhecidos, falhas abertas e provas necessárias para resolver a interrupção;
- decisões/ADRs vigentes, critérios, referências de tarefas dependentes e evidências que sustentam verificações/releases ainda retidos;
- ledger e versões de preços/metodologia necessários aos custos e comparações históricos preservados;
- itens fixados pelo usuário, retidos por política ou em exportação/arquivamento ainda não confirmado.

Usar relações efetivas e versão do estado, não apenas data, último acesso, fase ou resumo produzido por modelo. Na ausência de informações para comprovar elegibilidade, preservar e explicar o bloqueio.

O usuário poderá encerrar a retenção ou excluir um projeto por um fluxo explícito que informe impacto e dependências e resolva atividade pendente. Essa ação é distinta da rotina automática. “Protegido” deve ser explicável, não uma obrigação de guardar todos os dados para sempre.

## 5. Economia local previsível

O primeiro recorte deve funcionar sem turnos de modelo: paginação, buffers limitados, controle de fluxo na gravação, índices seletivos, deduplicação de conteúdo quando útil, compressão reversível e seleção determinística do contexto por tarefa.

Rotinas sugeridas para o planejamento, com nomes **provisórios**, incluem inventário, diagnóstico de crescimento, prévia de arquivamento e limpeza de caches reconstruíveis. Cada uma precisa de manifesto, escopo, efeitos, limites e teste; descarte e compactação em disco são escrita. Não expor exclusão pelo `hs_run_script` somente leitura previsto na T2.10. O serviço autorizador do core aplica a política; hooks observadores e skills não ganham autoridade de exclusão.

AI Memory pode futuramente indexar decisões/cápsulas e CodeGraph localizar trechos, conforme seus gates. Nenhum deles precisa receber todos os eventos. Self Learning pode propor melhorias para revisão. Uma análise opcional por LLM deve ter consumo e destino explícitos e não pode decidir sozinha que uma evidência pode ser destruída. Zero-Cota e manutenção rotineira permanecem determinísticos.

Neon deve propor limites globais e por projeto/classe, prioridade, frequência de manutenção e orçamentos de CPU/I/O/RAM. Defaults numéricos e prazos precisam de justificativa e teste, sem inventar que 7/30/90 dias ou determinada meta de RAM já foram aprovados. A meta de desempenho do Gate continua pendente onde assim registrada.

Preferir arquivamento reversível e sugestões de limpeza como ponto de partida. Automação de retenção é configurável, visível, revogável e limitada às classes escolhidas. Uma política explícita pode autorizar descarte recorrente sem exigir confirmação repetida para cada item; ampliação do escopo ou impacto exige nova decisão.

## 6. Interface de gerenciamento

Planejar **Configurações → Armazenamento e memória**, com acesso contextual no projeto/Tarefas e um resumo no Insights. Não ocupar os três círculos globais de cota com mais uma métrica permanente.

### Visão geral e detalhamento

- Separar “Armazenamento local”, “Memória em uso” e “Contexto do agente”. Exibir unidade, fonte, horário, escopo e desconhecidos.
- Mostrar disco por projeto → fase → tarefa → tentativa/categoria. Não inventar fases antes de existir vínculo no plano; oferecer “Sem fase atribuída”. Permitir ordenar por tamanho, estado e idade.
- Categorias: banco/índices/WAL, registros brutos, evidências e capturas, checkpoints/cápsulas, arquivos compactados e caches reconstruíveis. O que for compartilhado fica identificável.
- Para uma tarefa, mostrar espaço exclusivo, referências compartilhadas, motivo de proteção, próxima ação possível e estimativa recuperável. Não chamar de memória RAM o volume do histórico.
- Ações compreensíveis: **Manter**, **Arquivar**, **Restaurar**, **Limpar cache**, **Exportar** e **Excluir registros elegíveis**, conforme os dados. Antes de excluir, informar conteúdo, dependências, consequências, reversibilidade e espaço esperado.
- A área de contexto mostra componentes observáveis e orçamento do destino; conteúdo injetado opacamente pelo harness aparece como desconhecido. Mostrar o que saiu da seleção ativa e permitir recuperar mais detalhes.

Respostas Zero-Cota a planejar: “o que ocupa mais espaço?”, “o que posso arquivar?”, “por que esta tarefa está protegida?” e “o que perdi ao excluir este detalhe?”. Usar o mesmo inventário, `asOf` e fontes; consultas não executam limpeza.

Preservar pt-BR/en/es, navegação por teclado, leitores de tela, progresso/cancelamento, estados de leitura/erro/recuperação e os temas aprovados. As skills visuais locais ajudam a projetar essa experiência sem reabrir a direção artística.

## 7. Medições honestas

**Disco:** separar tamanho lógico do conteúdo, tamanho físico dos arquivos e espaço possivelmente recuperável. Dados compartilhados contam uma vez no total. Apagar uma referência de três tarefas não libera o objeto ainda usado pelas outras duas. Custos compartilhados e overhead do SQLite precisam de metodologia, sem rateio arbitrário apresentado como medida exata.

**RAM:** expor escopo e tipo de medida por processo/árvore e, quando possível, buffers atribuíveis. Working set e memória privada/comprometida são métricas diferentes; não somar páginas compartilhadas e chamar o resultado de RAM física exclusiva. Não dividir a RAM total pelo número de tarefas. Para a parte não atribuível, mostrar “Compartilhado”; para estimativas, indicar método.

**Contexto:** tokens observados pelo adaptador têm precedência. Estimativas precisam declarar método e limite. Contagem de palavras ou caracteres não vira token exato. Não inferir janela de contexto pelo nome do harness nem misturar uso acumulado faturável com ocupação atual da sessão.

**Economia:** distinguir bytes evitados, bytes removidos logicamente, espaço físico devolvido ao sistema, redução de pico de RAM e tokens evitados. A compressão usa recursos e a restauração tem custo. Agregados preservam período, amostra, versão e granularidade; ao remover detalhe, desabilitar drill-down e recálculo que não sejam mais sustentados. Ausência de dados não é economia zero nem ganho demonstrado.

## 8. Integridade, concorrência e limites de propriedade

O catálogo proposto precisa relacionar identidade estável do artefato, proprietário/escopo, referências, versão/hash, classe, tamanho, estado, proteção e política. A forma do banco é decisão técnica do Neon; usar a próxima migração disponível, nunca reutilizar `003`.

Arquivamento e descarte precisam sobreviver à interrupção entre atualizar o banco e mover/remover um arquivo. Planejar diário de operação/estados recuperáveis, aplicação idempotente, verificação de integridade, reconstrução e detecção de órfãos. Revalidar referências e proteções imediatamente antes de agir: uma tarefa pode ser reaberta ou fixada depois da prévia.

Preservar consulta de evidências durante arquivamento/transferência. Quando o detalhe expirar, um ponteiro deve informar “arquivado”, “removido pela política” ou “indisponível”, conforme o caso. Hash/manifesto registra identidade; não permite reconstruir conteúdo apagado. Diferenciar “verificado naquela data” de “evidência ainda disponível para revalidar agora”. Não manter uma aparência de auditabilidade integral depois de apagar sua única fonte.

A ADR-0009 exige bruto imutável, e a ADR-0010 exige erros e `raw_ref` preservados. Propor ADR complementar que defina o ciclo de retenção, arquivo reversível e expiração explícita; não reinterpretar essas decisões como autorização para reescrever/apagar silenciosamente. Um resumo é derivado, não substituição do original.

Gerenciar automaticamente somente dados sob propriedade do HS e dentro das raízes autorizadas. Código do usuário, `.git`, worktrees, arquivos não commitados, drafts, credenciais/configurações e históricos nativos de Codex/Claude/Antigravity não entram no housekeeping genérico. Dados de provedores podem ser informados como externos quando mensuráveis com permissão apropriada; não varrer nem apagar diretórios de autenticação. Respeitar junctions/links, ACLs e fronteiras de projeto.

Não copiar segredos para registros, índices, exportações ou cápsulas. Exportar deve delimitar escopo e gerar arquivo verificável. Arquivo na mesma unidade não é backup contra perda do disco; push do código não inclui o banco pessoal do app. Não prometer restauração de exclusão definitiva nem apagamento forense seguro.

## 9. SQLite, pressão de disco e execução econômica

Excluir linhas pode apenas disponibilizar páginas para reutilização, sem diminuir o arquivo SQLite. Manutenção para recuperar espaço físico tem requisitos próprios de espaço temporário, concorrência e integridade. Planejar execução controlada e resultado medido; não disparar reconstrução pesada como reação cega a disco cheio. Nunca apagar arquivos WAL/SHM manualmente para “limpar cache”. [SQLite VACUUM](https://www.sqlite.org/lang_vacuum.html) e [WAL](https://www.sqlite.org/wal.html).

O registro deve usar filas limitadas e tratar disco lento, falta de espaço, falha de gravação e encerramento. Sob pressão, reduzir telemetria não essencial conforme política e informar a perda de detalhe. Se não for possível persistir o necessário à continuação segura, pausar/admitir menos trabalho e apresentar recuperação; nunca confirmar checkpoint não durável ou apagar prova protegida para continuar.

Planejar operações em lotes, cancelamento, limite de trabalho por ciclo e manutenção em momento adequado. Observar consumo sem ler todos os arquivos/banco em cada render, sem polling pesado de todos os históricos e sem crescimento ilimitado da própria telemetria. Não matar uma CLI ativa nem gerar keep-alive de modelo para administrar memória.

## 10. Critérios de aceite a transformar em tarefas

1. Inventário por projeto/tarefa reconcilia o total físico medido com as parcelas atribuídas, compartilhadas, de overhead e ainda não atribuídas, indicando a qualidade da atribuição; nenhum byte é somado três vezes por ter três referências.
2. Histórico crescente permanece paginado; teste com produtor mais rápido que disco comprova fila limitada e comportamento de backpressure/falha explícito.
3. Uma fase concluída ainda referenciada por tarefa atual conserva sua decisão/evidência. Fase antiga sem dependências pode ser arquivada sem entrar no próximo prompt.
4. Tarefa pausada por cota, transferência pendente ou efeito desconhecido impede descarte de seu checkpoint. Retomada após reinício continua recuperando os dados necessários.
5. Arquivar/restaurar preserva IDs, integridade e `raw_ref`; queda no meio da operação é recuperável. Resumo não é apresentado como restauração integral.
6. Reabrir/fixar uma tarefa entre prévia e execução invalida o descarte. Leitor, sucessor e rotina de manutenção não entram em corrida destrutiva.
7. Remover detalhe elegível atualiza disponibilidade das fontes e dos drill-downs; Zero-Cota continua com fatos preservados e limites explícitos, sem chamar LLM.
8. Ledger/preços/metodologia preservados mantêm métricas históricas auditáveis no nível declarado; perder detalhe reduz capacidade de recálculo, sem inventar valores.
9. Limpar dados do HS não toca código, Git, drafts, configurações ou históricos/credenciais nativos. Links/junctions e troca de raiz não escapam ao escopo.
10. UI separa RAM, disco, tokens e cache; mede recuperado após a ação e distingue estimativa. Teste cobre métricas indisponíveis e distribuição compartilhada.
11. Disco cheio, permissão negada, WAL ocupado e cancelamento mantêm o banco íntegro e não causam checkpoint confirmado falsamente. Manutenção não exige mais espaço do que o disponível sem detectar o caso.
12. Rotinas comuns consomem zero turnos de modelo; sessões novas de revisão continuam independentes. Automação respeita política, limites e revogação.
13. Exportação/remoção de projeto possuem escopo e consequências claras; arquivo local não é rotulado como backup externo.
14. Fluxos e mensagens funcionam em pt-BR/en/es, teclado e dimensões do Gate; medir overhead incremental com método consistente e meta proposta para aprovação.

Usar fixtures, dados sintéticos e limites proporcionais ao risco. Não executar limpeza nos dados pessoais para provar o plano, nem repetir toda a suíte do aplicativo para editar estes documentos.

## 11. Entrega delimitada para o Neon

Integrar esta política ao planejamento de registro/projeções/contexto, sem abrir um segundo sistema de memória. Entregar:

- mapa aprovado/adiado/implementado das capacidades originais e proposta explícita caso alguma fase deva mudar;
- classes de dados, grafo de dependências/proteções, estados, critérios de elegibilidade e orçamento proposto;
- contrato de medição/atribuição, catálogo e migrações, configuração de retenção e recuperação;
- UX de gerenciamento e consulta Zero-Cota, com exemplos de fase concluída, tarefa pausada e evidência expirada;
- tarefas pequenas: primeiro inventário/medição e limites de RAM; depois arquivo reversível; descarte/automação após testes de integridade; otimizações semânticas avançadas somente no gate correspondente;
- impactos em ADR-0009/0010/0021/0023, contratos de handoff e Gates de execução. Revisor independente verifica perda de dados, concorrência e atribuição de métricas.

Registrar defaults e alternativas sem pedir novamente autorização para o que o PO já decidiu. Dúvidas realmente bloqueantes vêm com recomendação e consequências. Preservar o Gate da Fase R e o despacho desativado. Esta rodada produz documentação e tarefas, sem instalar skills/MCPs, executar compactação ou alterar dados do usuário.

## 12. Fontes e limites da verificação

Conferência em 2026-12-09, somente leitura do código/documentos. Não houve execução de serviço de memória, leitura de credenciais/banco pessoal ou teste de carga. “Não encontrado” se refere ao escopo inspecionado, não a todos os programas do computador.

- [Mestre consolidado v3](../spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md), §6, linhas 213–217 na base: prioridades e restrições.
- [Plano v2 preservado](Harness-Studio-Plano-de-Implementacao-v2.md), T2.7, T2.10 e backlog pós-v0.3, linhas 851–867 e 893: pré-voo, filtro, cápsula e experimentos.
- [ADR-0009](../adr/0009-persistencia.md), [ADR-0010](../adr/0010-scripts.md), [ADR-0021](../adr/0021-warm-chats-e-afinidade-de-cache.md), [ADR-0023](../adr/0023-metricas-de-insights-e-metodologia-de-economia.md).
- Acervo local ignorado: `Relatórios de planejamento/Harness-Studio-Proposta-Estrategica-e-Arquitetura-v2.md`, §4 e §7, linhas 139–163 e 368–374; `Harness-Studio-Relatorio-Mestre-Consolidado-v2.md`, linhas 245 e 251–264; `Harness-Studio-Parecer-Tecnico-M0.md`, linhas 37–38, 108–110 e 214. Os nomes e a retenção configurável foram confirmados; não copiar esses arquivos para o Git apenas para esta atualização. As conclusões necessárias estão registradas aqui e nos congelados versionados.
- Código: `packages/core/src/config/paths.ts:54–78,120–140`; `db/sqlite.ts:27–46`; `db/repos/events.ts:90–144`; `raw/ndjson-recorder.ts:39–48,82–106`; `insights/metrics.ts:125–135`; `scripts-registry/registry.ts:297–300`; `rpc/methods.ts:502–510,553–560`; `packages/scripts/src/report-build/index.ts:102–109`; `apps/desktop/src-tauri/src/core_supervisor.rs:263–271,356–445`; `tools/bench/measure.ps1:18–23,208–233`.
- [Windows — informações de memória por processo](https://learn.microsoft.com/en-us/windows/win32/psapi/process-memory-usage-information), [SQLite VACUUM](https://www.sqlite.org/lang_vacuum.html) e [SQLite WAL](https://www.sqlite.org/wal.html): fundamentos da medição e recuperação física de espaço. A escolha de integração e política permanece do plano.

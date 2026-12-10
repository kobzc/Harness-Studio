# Gate v0.1-R — Estabilização após a auditoria independente

**Data** 2026-12-08

**Estado** Aberto. A rodada local valida as correções abaixo e deixa explícitos os critérios de aceite restantes.

**Base auditada** `6dfc9bd`. A branch local `v0.1-r/stabilize` partiu de `767bef9` e preserva os sete commits de encerramento da branch de workspace.

## Versão examinada

| Item | Evidência |
|---|---|
| Commit de código do build | 60c3667cec821c8e5424f477a8b98ed9413862e0 |
| NSIS | `apps/desktop/src-tauri/target/release/bundle/nsis/Harness Studio_0.1.0_x64-setup.exe` |
| SHA-256 do NSIS | E1743E3BBD957C557285BFFE1F809F5A58F7BDFC3F237290C397761D3D77BFB1 |
| SHA-256 do executável extraído | 62715013F06EF0A9200B3F974FCC89A7AFF819C53E7289E6AA11A6D025D76751 |
| SHA-256 do core extraído | `5684FF536D3FC886A50031A0C236CF5C81FDFF8C82E283448A1A5BA3322D6DDB` |
| Tamanho do NSIS | 5.343.715 bytes |
| Ambiente | Windows 11, Node 24.14.0, WebView2 158.0.4370.61 |
| Isolamento | Dados, perfil WebView2 e pipe temporários. Leitores de provedores desativados pelo processo de QA |

O executável e o core foram extraídos da carga LZMA do NSIS para uma pasta temporária. O core era idêntico ao recurso de build. O executável extraído diferia em três bytes do executável do diretório de build. Os fluxos abaixo foram repetidos diretamente com os arquivos extraídos. Os recursos PE do executável e do NSIS exibem HS. A instalação limpa segue pendente e a instalação existente foi preservada. O fluxo de interface usou o protocolo de teste da WebView2 no processo isolado. [Documentação da WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/debug-visual-studio-code)

## Correções e regressões

| Achado | Evidência |
|---|---|
| A-01 | Fixtures com duas raízes e o mesmo caminho reproduziram conteúdo e histórico de desfazer cruzados e salvamento indevido enquanto o layout carregava. Os testes permanentes cobrem documento, desfazer, buffer sujo e destino da gravação |
| A-02, A-06, A-07 | Edições posteriores, cancelamento de Salvar tudo, troca de projeto e respostas tardias de seleção e hidratação têm regressões permanentes. Cancelar encerra o pedido de fechamento e permite que a escrita já iniciada termine |
| A-03 | Regressões de pipe ocupado e arquivo de token compartilhado, com reconexão e reinício. Fora do Windows, uma saída abrupta pode deixar o caminho do socket e exigir limpeza |
| A-04 | Regressões de alteração externa após sync, substituição com hash idêntico, salvamentos internos simultâneos e recuperação de substituição tardia no Windows. A garantia de recuperação e a janela restante em Unix estão na [ADR-0017](../adr/0017-contrato-de-edicao-manual.md) |
| A-05, Q-01, Q-02 | Cinco gates obrigatórios separados. A simulação local de saída 23 em cada etapa interrompeu build e draft. O smoke executa o bundle com leitores injetados e a suíte não usa CLIs reais de provedores |
| B-01, B-02, B-04 | Plano explicitamente desconhecido deixa de herdar o anterior. Observações em desacordo com o catálogo continuam visíveis com motivo localizado. Deltas preservam as demais janelas e a apresentação indica o plano da leitura mais recente |
| B-03, B-05 | A RPC genérica de configurações rejeita cobrança adicional. A [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md) especifica o contexto corrente exigido antes de despacho real |
| U-01, U-02 | Marca HS nos recursos do executável e do NSIS. F11 nativo e comando localizado na paleta. Regressão mantém os três círculos ao lado da marca quando os painéis do Dock mudam |

## Fluxos verificados no executável de release

- Dois projetos temporários com nomes Unicode, sem Git e com `src/shared.ts` diferente. A troca pelo seletor da paleta manteve o rascunho do primeiro projeto e Ctrl+S gravou somente no segundo.
- Alteração externa produziu conflito e preservou o disco. Comparar mostrou as duas versões. Sobrescrever pediu confirmação antes de gravar. Recarregar do disco trouxe o conteúdo externo para o editor.
- O fechamento nativo pediu confirmação. Cancelar manteve a janela e o rascunho. Salvar tudo gravou o rascunho e fechou o aplicativo.
- A segunda abertura com o mesmo pipe encontrou `EADDRINUSE`. O token ativo ficou intacto e um cliente recém-conectado concluiu `core.hello` e `core.ping`.
- F11 ativou tela cheia nativa e restaurou posição, tamanho e estado de maximização, mantendo projeto e editor. Espanhol e, em outra inicialização, pt-BR foram restaurados com Midnight Violet claro, projeto e arquivo ativo. A troca de idioma foi exercitada em pt-BR, inglês e espanhol.
- O fluxo nativo completo de seleção de pasta ficou pendente. Os projetos de QA foram cadastrados via IPC local e operados pelo shell real. O recurso de automação do Windows retornou `GetCursorPos failed: Acesso negado. (0x80070005)`.

## Validação automatizada e medição

- `pnpm lint`, `pnpm typecheck`, `pnpm test` com 973 testes em 132 arquivos, `cargo test --offline --locked` com 75 testes e Clippy com avisos como erros.
- Medição de memória da árvore no mesmo build usando `tools/bench/measure.ps1`, com três execuções e 15 segundos de espera em cada amostra. Mediana de **232,60 MiB de memória privada** e 496,05 MiB de working set. Cada amostra registrou nove processos (shell, Node, seis WebView2 e conhost) e encerramento sem órfãos.
- O marcador oficial `first-useful-data` depende da primeira cota observada. Sem leituras live, as amostras ficaram sem esse marcador. O fluxo de abertura e restauração do documento é evidência de UI, sem valor de aceite para o tempo até a primeira cota real.

## Critérios ainda abertos

| Escopo | O que falta |
|---|---|
| Revisão independente | Editor, filesystem, IPC e autorização continuam com revisão pendente. Esta rodada também não substitui a revisão visual do Gate |
| R.6 | Implementar `dispatch.options` com disponibilidade e motivos e `dispatch.preview` com a decisão local da política, cobertura e guard. Medir p95 abaixo de 100 ms e confirmar zero despachos |
| R.8 | Implementar schema de roteamento v2, migração idempotente com backup, matriz papel × classe, orçamento, revisão, histórico e simulador usando a mesma `decideRoute` da execução. A matriz atual é a interface anterior |
| R.12 | Executar instalação NSIS limpa, diálogo nativo de pasta com caminho Unicode, suíte persistente de WebDriver do Windows e verificações do ícone na janela, taskbar e Alt+Tab. A rodada WebView2 atual é evidência parcial. Verificar também o Snap no modo normal |
| R.13 | Revisão visual independente em 1536×816, 1280×720 e 1600×852 no claro e no escuro. Medir primeira cota observada quando houver autorização para leituras live e confirmar a meta de RAM com o PO |
| Conta e proteção | Implementar descoberta e vínculo por geração de conta/workspace, cotas, lastValid, atestados, cobertura e autorização contextual antes do despacho real. S-01/S-02 continuam abertos. Foco da instância ativa na segunda abertura ainda pode ser acrescentado à UI |
| Escopo futuro | Sessões reais, Warm Chats operacionais, despacho real e suporte operacional a Fable. A direção e os critérios de R.6, R.8, R.12 e R.13 seguem vigentes |

Referências de aceitação: [auditoria independente](independent-audit-2026-12-08.md), [plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md), [ADR-0020](../adr/0020-e2e-empacotado-e-revisao-visual.md).

## Continuação após a revisão independente

**Rodada final** 2026-12-09, horário de São Paulo.

**Gate aberto.** A continuação partiu de `f6715fe` na branch `v0.1-r/stabilize`. A revisão dessa base foi recebida no artefato local `revisao-independente-sol-2026-12-08.md`. A instalação do usuário foi preservada. A carga do NSIS abaixo foi extraída, conferida e executada com dados, pipe e perfil WebView2 temporários. As leituras de provedores permaneceram desativadas nos processos de QA.

| Identificador | Evidência |
|---|---|
| Commit do candidato | `663ec8dca45d8909524361bda660f301f56bbd18` |
| NSIS | `Harness Studio_0.1.0_x64-setup-663ec8d.exe`, 5.355.417 bytes |
| SHA-256 do NSIS | `1153FFCC8769BC54935A10177457264CDCFCD2EA659AD5B8C5EF0211F5BB28DB` |
| SHA-256 do executável extraído | `246B36BB6EBCD1FC4F4D766CD78DA40B07E32E27A45A2B1DE292BA339E74BD85` |
| SHA-256 do core extraído | `B4200954DFC6DB836A4444D99DED7F80972F821577CB2CEDE73FB851A90C71B3` |
| Ambiente de execução | Windows 11, Node 24.14.0 e WebView2 158.0.4370.61 |

### CI e release

Os dois workflows usam `pnpm test`, que define `--maxWorkers=4`. A regressão do manifesto e do workflow verifica o comando compartilhado. A suíte final passou com **979 testes em 133 arquivos**. Lint, typecheck, **75 testes Rust** e Clippy com `-D warnings` passaram. Na rodada anterior, sete testes offline das CLIs M0 falharam porque o Node rejeitou uma propriedade de parâmetro no modo que só remove tipos. O construtor passou a declarar os campos separadamente em `b8a1674`. A suíte integral seguinte passou com o mesmo limite e os mesmos timeouts.

### R.12 — Verificação do app empacotado

O Edge WebDriver 158.0.4370.61, validado com assinatura da Microsoft, conectou-se ao próprio WebView2 da carga extraída. O runner está em [tools/e2e/release-webdriver.mjs](../../tools/e2e/release-webdriver.mjs). Ele usa o protocolo WebDriver diretamente e recebe os caminhos do executável empacotado e do driver. [Documentação da Microsoft](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webdriver)

- O Explorer abriu `amostra.ts` em uma pasta Unicode sem Git. O cadastro da fixture ocorreu pelo IPC local autenticado. O conflito exibiu as duas versões, manteve os bytes externos e preservou o rascunho quando o descarte foi cancelado. A confirmação carregou os bytes do disco.
- A troca de tema alterou a cor computada. O Routing Studio aplicou `routing.yaml` v2 e mostrou a simulação local. O Dispatcher preservou o rascunho ao encaixar e restaurar. Os quatro atalhos Zero-Cota produziram cartões de resposta após inicializar Git na fixture. A resposta de cota indicou que não havia leitura.
- O F11 entrou em tela cheia nativa, voltou a `x=160`, `y=8`, `1618×1072`, sem maximização, e preservou o rascunho. Os ícones de recursos do NSIS e do executável extraído renderizaram o mesmo HS.
- **Pendente:** instalação NSIS limpa em Windows isolado, seleção da pasta Unicode pelo diálogo nativo, ícone na janela, barra de tarefas e Alt+Tab, e Snap no modo normal. O único host Windows acessível contém a instalação atual. Ainda faltam o job de `tauri-driver` definido na ADR-0020 e o cenário de Radar com leitor de fixture injetado no app empacotado.

### R.13 — Revisão visual e medição

O manifesto da sessão registra 84 capturas do candidato, com viewport lógico de 1536×816, 1280×720 ou 1600×852, tema claro ou escuro, e DPR 1. A matriz cobre boas-vindas, Editor e Explorer com arquivo aberto, Alterações sem Git, Mapa, Paleta com foco, Configurações, Insights, Routing, os três modos do Dispatcher, Dispatcher encaixado, comparação e confirmação de descarte.

As regressões medem 3,8:1 ou mais para comentários sobre o fundo do editor e sobre os dois fundos de diff nos seis pares de tema e modo. O teste também exige 4,5:1 para a numeração. A revisão detectou e motivou os ajustes de alinhamento, contraste e largura do painel no candidato anterior. A confirmação de descarte preserva o rascunho ao cancelar.

A revisão visual independente confirmou contraste, cabeçalhos de comparação e largura de Insights/Routing em `89f26ff`. O achado do Dispatcher lateral foi reproduzido a 1280×720 nos dois modos. A área de conversa passou de cerca de 30 px para 94 px em `663ec8d`. A revalidação independente do candidato atual confirmou a instrução e os controles completos. A rolagem interna dá acesso à borda inferior do cartão.

**Pendências visuais** incluem carregamento, erros e recuperação além do conflito, Radar com leitura, última leitura, falha e popovers, percurso completo de foco e hover, limites de rolagem, Alterações com diff Git e conversa com histórico no Dock nos tamanhos da matriz. As capturas do encaixe correspondem ao Agent Dock lateral. A especificação de WS-05/06 descreve um painel inferior e a divergência de localização fica para decisão no Gate.

Três execuções do executável extraído registraram mediana de **236,71 MiB de memória privada** e **504,55 MiB de working set** após 15 segundos de espera. As três amostras registraram nove processos e encerramento sem órfãos. O NSIS tem 5,11 MiB. A meta de memória ainda depende de confirmação do PO. `first-useful-data` permaneceu ausente nas três amostras com leituras de provedores desativadas. O tempo até a primeira cota real continua sem validação.

### R.6, R.8 e proteção de despacho

- `dispatch.options` lista os alvos admitidos pela política do projeto. O compositor solicita `dispatch.preview` para a combinação escolhida. O core retorna disponibilidade e motivo. A prévia exige a célula do papel, classe e escopo. A sessão final mediu **p95 de 5,51 ms** em 25 requisições pelo IPC local. A fase operacional do despacho manual fora da preferência continua sujeita a autorização contextual.
- A migração v1→v2 é idempotente e salva os bytes da v1 em `routing.v1.bak.yaml`. A versão no SQLite é monotônica. A aplicação verifica concorrência de versão e alterações no YAML e no Markdown, com compensação em caso de falha na transação. O Studio edita modelos permitidos, papel × classe, alternativas, orçamento e revisão, exibe os invariantes com cadeado e compara versões. O simulador e o preview chamam `decideRoute`. Sessões, reuso de cache e aplicação operacional de orçamento continuam em fase posterior.
- A trava de cobrança vale mesmo com `allow_additional_billing=true` legado. A política de assinatura tem função de preferência. O protótipo da ADR-0024 aceita evidência por conta, workspace e geração, valida alvo efetivo, cobertura, janelas esperadas e atestados, e exercita as transições com fixtures. O adaptador nativo ainda precisa produzir identidade estável e provas vigentes. `dispatch.send` segue ausente. Suporte operacional a Fable continua condicionado à evidência e à aprovação. [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md)

### Revisão independente de segurança

A revisão estática confirmou as regressões da trava de cobrança, da migração v2 e da avaliação por geração após os ajustes. Continuam abertos S-01 e S-02, a autenticação do endpoint IPC e suas ACLs, e as janelas residuais de mudança de namespace ou encerramento abrupto entre gravações e SQLite. A aprovação de filesystem, IPC e autorização operacional depende da resolução e da verificação dessas fronteiras. Nenhuma reprodução ofensiva ou leitura live foi executada.

## S-01 — Revalidação da raiz nas novas operações de arquivo

Incremento `14e803750567124c7e53561622dc0e1321002b68` em `v0.1-r/stabilize`, a partir de `89e46c3`. A branch de planejamento `plan/neon-integrated-continuity-2026-12-09` foi consultada em `cda0a813`. A direção de implementação da v0.2 continua condicionada ao Gate.

- Listagem, busca, leitura, gravação e abertura de watcher consultam o cadastro do core a cada operação. A falha da consulta ou a ausência de cadastro recusam acesso com `E_NOT_REGISTERED`. O I/O usa a raiz canônica retornada e a canonicalização ocorre em tarefa bloqueante, fora do executor assíncrono.
- A revisão independente encontrou uma divergência entre a representação canônica do Windows e o `rootPath` comparado pela interface. O evento conserva o identificador de cadastro. O pedido de abrir o watcher reserva a geração antes de consultar o core. Uma resposta tardia de uma seleção anterior deixa a inscrição mais recente intacta.
- A regressão com consulta simulada falhou antes da correção. Após a alteração, os testes cobriram recusa após remoção, falha fechada quando o core está indisponível, novo cadastro, identidade no evento e ordem das inscrições. Lint, typecheck, Clippy, 979 testes JavaScript e 76 testes Rust passaram nesta rodada.
- A revalidação independente é estática e circunscrita às novas operações. Continuam em aberto a revogação e a retomada de watchers já ativos, operações em voo, S-02, identidade e ACLs do endpoint IPC e riscos residuais de concorrência no filesystem.

O candidato `14e8037` foi empacotado em `Harness Studio_0.1.0_x64-setup-14e8037.exe` com 5.354.702 bytes e SHA-256 `5D71174861CDAE96C2000213A34E07D06D397CAA1987147AF3701E8515E5DE2B`. O executável extraído tem SHA-256 `597B0B0D3F943A5FE078D0CB3ED7CBDBC4933000757A4E185F26786E665AE674`.

O WebDriver 158.0.4370.61 executou oito verificações sobre a carga extraída. O cenário novo aguardou a abertura do watcher nativo, alterou um arquivo de fixture e verificou a recarga automática do editor limpo. O teste usa dados, pipe e perfil temporários, com leituras de provedores desativadas. Instalação limpa, seletor nativo, ícones em janela/taskbar/Alt+Tab e Snap continuam pendentes.

O benchmark executou a mesma carga três vezes no Windows 11 com WebView2 158.0.4370.61. Após 60 segundos de espera em cada rodada, a mediana da árvore foi de **225,41 MiB de memória privada** e **497,89 MiB de working set**. Cada rodada registrou nove processos e zero órfãos no encerramento. Com leituras de provedores desativadas, as três amostras atingiram o limite de espera do marcador `first-useful-data` (5 segundos), sem valor registrado para a métrica. A primeira cota observada continua sem validação. O aceite da meta de memória depende do PO.

Os documentos 05 e 08 do planejamento em `cda0a813` confirmam o Dispatcher no painel inferior em WS-05/06. O candidato ainda usa encaixe lateral. O próximo incremento recomendado é invalidar watchers já ativos quando a raiz sair do cadastro e restabelecer a observação autorizada após a recuperação do core.

## S-01 — Revogação e retomada de watchers

O incremento `de7d0ba37208e4f95d1b5ec2aa17abc368c72f46` conclui o S-01 no escopo da revogação de cadastro. A base após a reescrita autorizada é `be790ab`, com `ecc79aa` como primeiro incremento. A referência vigente de planejamento é `8eff168` em `plan/neon-integrated-continuity-2026-12-09`.

- Remoção e limpeza da seleção persistida passam pela mesma transação. `projects.removed` chega aos clientes autenticados após o commit. O shell invalida a inscrição pelo ID de cadastro e pela conexão, descarta o índice e impede a publicação por callbacks atrasados. Uma autorização atravessada por remoção precisa ser refeita antes de instalar o watcher.
- EOF, falha de escrita e desconexão invalidam a autorização daquela conexão. O mesmo ID, raiz e seleção são revalidados para observar novamente. Um novo cadastro da mesma pasta tem outro ID. A geração da conexão impede que um handshake antigo volte a instalar o transporte. O contrato permite que operações individuais admitidas terminem e delimita eventos em fila e alterações durante a pausa. [ADR-0017](../adr/0017-contrato-de-edicao-manual.md)
- A revisão independente estática apontou a enumeração incompleta de notificações, a ausência de retomada se a conexão caísse antes da instalação e a possibilidade de o destrutor aguardar a própria thread. O diff corrigido foi reavaliado com parecer favorável. Pipe aberto e silencioso sem heartbeat, identidade e ACLs do IPC, S-02 e concorrência de namespace ficam fora desse parecer.
- O teste RPC falhou antes da correção por ausência da notificação. A rodada final passou com **982 testes JavaScript em 134 arquivos**, quatro workers, **80 testes Rust**, lint, typecheck e Clippy com `-D warnings`. As regressões cobrem remoção de outro cliente, cliente sem hello, transporte interrompido, handshake atrasado, troca de projeto, descarte de um lote em voo e leitura já admitida. São resultados locais.

| Evidência do candidato | Valor |
|---|---|
| NSIS | `Harness Studio_0.1.0_x64-setup-de7d0ba.exe`, 5.367.966 bytes |
| SHA-256 do NSIS | `0BA3196EED73A4CB926F6A269E65F86CD04713F72E96ED26469A278E5D973811` |
| SHA-256 do executável extraído | `3409137D518D8CCBC5AC43B011786558B253138C701A4DBFBCFA6287B5FD9BE9` |
| SHA-256 do core extraído | `DCEDFBD0AF7ABE6E0C7128D83DB1E22B45EDB3FE24F03E7289FF92218C68F9F3` |

O WebDriver 158.0.4370.61 passou em dez verificações na carga extraída, com pipe, dados e WebView2 temporários e leituras de provedores desligadas. Os dois novos cenários comprovaram retomada automática após `core_restart` e revogação após remoção por outro cliente, incluindo a exigência do novo ID no recadastro. O NSIS foi extraído para o teste e a instalação atual foi preservada.

O Gate segue aberto. Restam S-02, identidade e ACLs do IPC, segurança das operações concorrentes e autorização contextual antes de despacho real. R.12 ainda exige instalação limpa, diálogo nativo, ícones e Snap. R.13 exige nova matriz visual, medição reproduzível de inicialização e primeira cota observada, além do aceite da meta de memória. As medições anteriores pertencem aos candidatos registrados nas seções históricas e o timeout do marcador não constitui aceite. O fechamento visual separado usa as decisões em [DESIGN.md](../../DESIGN.md) e QA-02. O próximo incremento recomendado, após decisão do PO, é tratar o S-02 com regressões e revisão independente.

## S-02 — Fronteira entre WebView, shell e core

**Modelo de ameaça.** A auditoria considerou JavaScript não confiável executado no contexto da janela principal. A CSP nula deixava de restringir a origem de scripts e recursos. A ponte encaminhava o nome e os parâmetros de qualquer RPC registrada a um cliente autenticado no core. O diálogo da interface selecionava uma pasta, mas a chamada de cadastro não exigia vínculo com esse diálogo. A checagem de cadastro do S-01 restringia o filesystem ao conjunto de raízes cadastradas e dependia de manter esse conjunto protegido. O teste inicial reproduziu a ausência de CSP por inspeção automatizada da configuração. A hipótese de comprometimento da WebView permaneceu estática.

**Contratos.** O manifesto do Tauri limita os comandos à janela local `main`, com permissões explícitas. A CSP de release permite scripts e fontes locais, conexões de IPC e os estilos locais e em linha usados pelo workspace. A configuração de desenvolvimento admite seu servidor local para HMR. O Rust separa consultas, preferências, alterações de seleção e operações do workspace. Métodos e parâmetros adicionais são recusados na fronteira. O core continua validando os tipos de cada RPC e o registro do projeto. A configuração de cobrança tem leitura na WebView e permanece protegida no core. O getter de Routing Studio fica entre as operações de workspace porque pode persistir migração.

**Concessões nativas.** O seletor é dono da concessão para cadastrar uma raiz exata. A WebView recebe o projeto ou o cancelamento e não envia um caminho para cadastrar. As ações externas do editor validam raiz e caminho relativo no shell e usam destino local fixo. A execução de Verify mostra projeto, comandos, argumentos, diretórios e nomes das variáveis configuradas numa confirmação nativa. O shell valida a revisão de seleção e enfileira a chamada sob o mesmo lock. O core confere o projeto ativo e executa a mesma configuração normalizada que satisfaz o digest aprovado. [ADR-0016](../adr/0016-ciclo-de-vida-de-projetos.md) · [CSP no Tauri](https://v2.tauri.app/security/csp/) · [Capabilities no Tauri](https://v2.tauri.app/security/capabilities/)

**Revisão independente.** O revisor pediu que a confirmação de Verify cobrisse a configuração executável e que a fila preservasse a ordem da seleção. Também apontou o opener genérico, permissões de emissão de eventos e a classificação do getter de Routing. O diff reavaliado recebeu parecer favorável no escopo do S-02. A revisão foi estática.

**Limites.** A fronteira reduz o alcance da janela. Ações legítimas já expostas dentro de raízes cadastradas, operações já admitidas, mudanças concorrentes no namespace e identidade e ACLs do pipe continuam com os limites registrados. O digest cobre a configuração normalizada de Verify. Scripts e binários referenciados ainda dependem do estado do projeto e do ambiente. O login guiado futuro pode usar comandos nativos por provedor e destinos oficiais fixos em navegador externo, preservando a ADR-0005. Ele terá contrato próprio e permanece desabilitado nesta entrega.

**Validação local.** `pnpm test` com quatro workers passou em 976 testes JavaScript e 134 arquivos. `cargo test --offline --locked` passou em 84 testes. Lint, typecheck e Clippy com `-D warnings` passaram. Os testes exercitam recusa de cadastro na fronteira Rust, autorização da raiz exata no core, troca de seleção, método desconhecido, campos e preferências não permitidos, digest de Verify e projeto inativo. A autorização da ponte foi testada com fixtures e sem simular o comprometimento da janela.

| Evidência do S-02 | Valor |
|---|---|
| Commit de código empacotado | `a7b9d47b074149fa5e678dce92e03fe50e284402` |
| NSIS | `Harness Studio_0.1.0_x64-setup-a7b9d47.exe`, 5.407.442 bytes |
| SHA-256 do NSIS | `C8961BA19F3A4E91AB89450F90095B518BE5279D9CAB3B8217AA864C072D9350` |
| SHA-256 do executável extraído | `919F8FC614A94A8737488A99AD5867A9036346054626BF5DC1E573F921E61B18` |
| SHA-256 do core extraído | `6C487EC1E2E6B31F7D8C245B6D37E02B6A5524142A2BD83F1C04AEDBFC2289E1` |

**Executável empacotado.** O WebDriver 158.0.4370.61 passou em 12 verificações, incluindo política ativa no WebView2, bloqueio de um script de teste inofensivo sem hash autorizado, fonte local carregada, troca de tema, erros da ponte, Explorer, editor, Dispatcher, Routing Studio e Zero-Cota. Em outra instância da mesma carga extraída, o seletor nativo foi aberto pelo atalho. O cancelamento manteve zero projetos no banco isolado. A confirmação cadastrou e ativou a única pasta Unicode sem Git e o Explorer abriu `amostra.ts` com conteúdo verificado no editor. Os dois fluxos usaram dados, pipe e perfil temporários com leituras de provedores desligadas.

**Estado do Gate.** S-02 está entregue para avaliação do PO. A instalação existente foi preservada e a instalação limpa do NSIS ainda precisa ser homologada. Identidade e ACLs do IPC, concorrência de filesystem, autorização contextual de despacho, ícones/Snap, alterações visuais separadas e medições de inicialização e primeira cota observada permanecem pendentes.

## Identidade e segurança do IPC local

Base `a5def7e` em `v0.1-r/stabilize`. O PO aceitou tecnicamente o S-02 no escopo WebView → Tauri → core. A rodada atual preserva essa fronteira e endurece o endpoint de processos. [ADR-0025](../adr/0025-identidade-e-autorizacao-do-ipc-local.md)

### Auditoria no Windows

Com Node 24.14.0 e libuv 1.51.0, o pipe isolado de teste pertencia ao usuário corrente. A DACL inicial concedia controle total ao usuário, a `SYSTEM` e a `Administrators`, e leitura a `Everyone` e `Anonymous` (`0x120089`). Um arquivo vazio criado pelo Node com modo `0600` herdou seis ACEs do diretório temporário, incluindo três SIDs adicionais com máscara `0x1301bf`. Não houve teste de acesso com essas identidades.

Depois do endurecimento, o teste comparou proprietário, ACEs, tipo, ordem, flags e máscaras em quatro novas conexões ao processo Node. O pipe concede controle ao usuário e a `SYSTEM` e recusa `NETWORK` antes dos grants. O token tem DACL protegida contra herança com apenas os dois grants. O shell confere a ACL do pipe, o PID e o handle do filho antes de apresentar a credencial reservada ao desktop. Em Windows o libuv continua criando o primeiro handle com ACL padrão. O core mantém inativos os handshakes nessa etapa e descarta conexões aceitas antes da publicação. [Named Pipe Security](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights) · [Implementação Win32 do libuv](https://github.com/libuv/libuv/blob/v1.51.0/src/win/pipe.c)

### Autorização e ciclo de vida

O token para ferramentas tem escopo explícito e é distinto da credencial por inicialização entregue ao filho por stdin herdado. O rótulo `client` não atribui papel. `hs` mantém status, cotas, listagem e seleção de projetos cadastrados e relatórios. Cadastro e remoção, mudanças de preferências e atestados e operações que aplicam políticas ou executam Verify exigem o fluxo de desktop. O core confere a raiz exata, as chaves de configuração e os pares provedor/atestado admitidos. Os atestados manuais ainda não conferem despacho. Verify exige prova de confirmação para o projeto ativo, e `scripts.run` genérico fica fechado.

Na revisão independente, foi identificada uma corrida caso o pai renomeasse o arquivo após a morte do filho e a liberação da trava. Na correção, o shell prepara somente um arquivo temporário único e protegido. O filho faz a substituição atômica enquanto detém a trava. Estado `Ready` exige handshake privilegiado bem-sucedido. A revisão estática final confirmou a correção da publicação, o vínculo de processo e a proteção de conexões posteriores.

### Limites

A inspeção verificou o descritor efetivo. Testes de acesso sob outra conta local e via conexão SMB permanecem pendentes. A CLI ainda confia no caminho de pipe configurado e no token de ferramenta, sem autenticar o servidor como o shell. A fase de handshake do supervisor tem prazo próprio de três segundos. Um processo malicioso com a mesma identidade Windows pode ter acesso ao ambiente nativo, à memória ou ao banco, conforme as permissões do sistema. Após encerramento abrupto, um token antigo pode permanecer no disco e fica inválido na nova geração. Sob Unix permanecem as limitações de namespace e não houve homologação empacotada nesta rodada. A proteção de TOCTOU no filesystem e a autorização contextual antes de despacho real ficam fora deste incremento.

### Verificação automatizada e executável empacotado

`pnpm test` com quatro workers passou em **978 testes de 134 arquivos**. Os testes RPC também verificaram a recusa antes da publicação, o descarte pelo servidor de uma conexão aceita antes de liberar o endpoint, papéis distintos apesar de rótulos iguais, tokens vazios, incorretos e antigos, recuperação de falha na publicação e a notificação de revogação recebida pelo desktop. A suíte Rust executou **87 testes** incluindo auditoria Win32 de pipe Node e do arquivo de token, estágio abandonado e PID incompatível. Lint, typecheck e Clippy com `-D warnings` passaram.

| Evidência empacotada | Valor |
|---|---|
| Commit de código empacotado | `0fe43e22b6b82ae2ca6bb3f093002ee2c9cc9745` |
| NSIS | `Harness Studio_0.1.0_x64-setup-0fe43e2.exe`, 5.442.138 bytes |
| SHA-256 do NSIS | `33C118C302B350320EBE308806B2B4AFC1B14ADAF64787CDF7FFCC3DF55778F2` |
| SHA-256 do executável extraído | `984FB46B1D83CB3D442DD2A6F283250450C53394B623B60FC4A86A9B977C71E7` |
| SHA-256 do core extraído | `E972C80FCEBFD1232B1F5D6EF6700708035B1D24D3DAC5CCFD579DDF35697FDC` |

O WebDriver 158.0.4370.61 passou em 14 verificações sobre a carga extraída. Uma segunda instância empacotada recebeu `EADDRINUSE` e preservou o token e a resposta do core em uso. O reinício trocou a credencial de ferramenta, recusou a anterior, respondeu ao novo `core.ping` e rearmou automaticamente o watcher. A ferramenta leu o cadastro e teve a remoção recusada. O pacote também preservou CSP, tipografia, troca de tema, leitura e edição de pasta Unicode, Routing Studio, Dispatcher e Zero-Cota. As fixtures foram preparadas antes do lançamento, com banco, token, pipe, dados e perfil WebView2 isolados. As leituras de provedores permaneceram desativadas.

**Estado do Gate.** O incremento do IPC está entregue para decisão do PO. A instalação existente foi preservada. A instalação limpa do NSIS, a homologação visual e os demais critérios do Gate permanecem abertos.

## Concorrência do filesystem — criação exclusiva

O caminho de criação gravava diretamente no destino quando o hard link falhava por um erro diferente de arquivo existente. Isso expunha conteúdo parcial durante a gravação. A reprodução em NTFS manteve um handle de leitura aberto no temporário, sem compartilhamento de exclusão. A versão anterior ainda retornou sucesso. Com a correção, a movimentação retorna o erro de compartilhamento e o destino fica ausente. O teste de um destino criado por outra operação após a validação também passou e confirmou `E_EXISTS`, preservação dos bytes concorrentes e remoção do temporário.

O Windows publica o arquivo sincronizado por renomeação exclusiva no mesmo volume. Em Unix, a publicação usa hard link e retorna erro nos volumes que o recusam. A revisão independente por leitura deu parecer favorável ao diff. A limpeza do temporário é por melhor esforço. Continuam em aberto a corrida entre validação e operação por caminho, a durabilidade do nome publicado após encerramento abrupto e verificações em FAT, exFAT, SMB e Unix. [ADR-0017](../adr/0017-contrato-de-edicao-manual.md)

Passaram **992 testes JavaScript em 137 arquivos** com quatro workers, **88 testes Rust**, typecheck, lint, formatação Rust e Clippy com `-D warnings`. O teste WebDriver confirma a recriação pelo editor após remoção externa, com conteúdo idêntico ao buffer e confirmação explícita. O runner também abriu Configurações pelo menu da engrenagem da interface integrada. Passaram **15 verificações** sobre o executável extraído, incluindo conflito, CSP, watchers, concorrência e recuperação do core, Routing Studio, Dispatcher e Zero-Cota. O teste usou dados, pipe e perfil temporários, com leituras de provedores desativadas.

| Evidência empacotada | Valor |
|---|---|
| Commit de código empacotado | `583c2e5de26200846068d56b24d881523ffce520` |
| NSIS | `Harness Studio_0.1.0_x64-setup.exe`, 5.441.046 bytes |
| SHA-256 do NSIS | `BE6C808A23D7E70F451959EC43D7C8CEEBF13EA1A0A8F3F2FB28395B85D4C493` |
| SHA-256 do executável extraído | `7C9A138D4597A42556881090F7D38179FA4CEFBD7D138DC5BD61C343BD8DECEE` |
| WebView2 e WebDriver | `158.0.4370.61` |

**Estado do Gate.** O incremento fica para avaliação do PO. O NSIS foi extraído em diretório isolado e a instalação atual foi preservada. Ainda faltam a instalação limpa e a homologação nativa desse fluxo, a matriz visual final e as medições do Gate. O marcador `first-useful-data` depende de uma cota observada. A autenticação independente do servidor pela CLI e a autorização contextual antes de despacho real permanecem pendentes.

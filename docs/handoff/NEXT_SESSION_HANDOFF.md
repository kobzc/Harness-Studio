# NEXT SESSION HANDOFF — Harness Studio

**Atualizado em 12 de dezembro de 2026**, America/Sao_Paulo. **Gate v0.1-R aberto.**

## Studio local, edição visual e acesso privado

O candidato sobre o checkpoint `731410b` está no [relatório consolidado](../qa/Studio-local-2026-12-12.md). O NSIS x64 desta entrega começa com SHA-256 `9d324e8ebf`. O [guia local](../spec/Studio-local-guia.md) explica as telas, o formato do catálogo, o certificado e a ativação privada. A [ADR-0029](../adr/0029-studio-sdd-e-acesso-privado.md) registra as fronteiras do desktop e do acesso móvel. O [plano Grok, Cursor e OpenCode](../plans/Integracao-Grok-Cursor-OpenCode.md) não habilita os candidatos. Openbot e OpenCode são identidades distintas.

A homologação real de Codex, Claude e Antigravity continua sendo a do checkpoint anterior. Não houve turno novo. O saldo permanece esgotado. O serviço privado foi verificado em loopback com janela móvel emulada. Uso em outro aparelho, Computer Use com um harness real e instalação e desinstalação em Windows descartável continuam sem evidência.

## Direto com os três provedores reais em 12 de dezembro

O [relatório do candidato Windows x64](../qa/Direto-nativo-2026-12-12.md) identifica os pacotes e as evidências. O NSIS daquele checkpoint começa com SHA-256 `71b9c7506f`. A [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md) e o [diagrama](../architecture/permissoes-direto-zero-cota.html) descrevem as concessões por turno e a reserva opcional. O Direto inicia sem reserva. As proteções contra cobranças adicionais permanecem obrigatórias.

Os três harnesses leram o plano de uma pasta sem Git, criaram a Spec e executaram `node --test` com saída 0. Codex e Claude retomaram com acesso revogado. O Antigravity retomou com acesso à pasta após a correção de `call_mcp_tool`. O pacote final reabriu as três conversas sem enviar mensagens. As seis tentativas autorizadas foram registradas em SQLite, inclusive a falha inicial. **Saldo autorizado esgotado.** Qualquer novo ensaio com consumo exige nova autorização. O ciclo de instalação e remoção do NSIS continua pendente em Windows descartável.

## Histórico da auditoria inicial de 12 de dezembro

O candidato Windows x64 em `v0.1-r/stabilize` corresponde ao código de `3e2c2b5`, sobre `89ff282`. O [relatório consolidado](../qa/Auditoria-Funcional-2026-12-12.md) inclui os hashes, o resultado dos testes e os limites da validação. A [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md) e o [diagrama de permissões](../architecture/permissoes-direto-zero-cota.html) descrevem o comportamento atual.

O WebView empacotado passou 50 verificações amplas e quatro de migração. Com o App Server simulado, um projeto sem Git passou por leitura, discussão, criação de Spec, edição de código existente, teste aprovado, revogação, retomada e interrupção. O Antigravity 1.5.29 real carregou a ponte e negociou o perfil ACP sem prompt. Foram enviados **zero turnos reais**. Não há saldo de autorização anterior reutilizável.

O refinamento posterior documentado acima cobriu a gravação com os provedores reais. As seções abaixo registram os candidatos anteriores.

## Histórico de 11 de dezembro — permissões do Direto e assistente local

A [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md) detalha as permissões do Direto. Com uma pasta aberta, **Sem arquivos** mantém a leitura da pasta e indica que o turno segue sem anexos. **Aprovar cada edição** pede decisão a cada alteração. **Editar a pasta** confirma a concessão para a conversa. **Revogar acesso** retira a permissão e interrompe o turno ativo. Sessões e Agent Dock registram ferramentas, arquivos gravados, resultados e erros. A migração 016 adiciona o registro de atividade.

O Codex App Server carrega a ponte MCP com escopo por conversa. O Claude Code usa a ponte em modo estrito. O Antigravity 1.5.29 anuncia MCP HTTP e, com processo por sessão, lista as ferramentas do HS antes do prompt. A ponte exige caminho local válido e revisão atual para gravar. O terminal no Dispatcher é manual. A paridade de ferramentas e de permissões nativas permanece pendente.

O Zero-Cota consulta a pasta, os turnos, as tarefas, as entregas e as evidências de conexão da área de trabalho. As consultas sobre as pendências de uma Spec continuam lendo os itens da Spec. Perguntas sobre quais Specs e planos existem consultam os arquivos locais. A consulta funciona sem Git e usa zero turnos.

O candidato NSIS x64 tem SHA-256 `9a9a231ce944f65e7bb4f7edef5d678f278a7a756d3e8283f6afec3922485181`. Os ensaios usam o payload extraído e um perfil descartável. O original do PORTFÓLIO e a instalação do PO foram preservados.

O ensaio de atualização carregou um perfil criado pelo candidato anterior e passou cinco verificações, com zero turnos. O projeto existente sem Git e sem política abriu o plano local e chegou ao compositor apto a enviar. Depois do reinício, a tela inicial abriu uma conversa sem projeto com os três perfis detectados. O Antigravity exigiu uma atualização da conexão por estar inicialmente indisponível. A ponte rejeitou uma aprovação forjada. Evidência em `%TEMP%\hs-release-webdriver-YctqGo\upgrade-report.json`.

O payload final passou 32 verificações WebDriver com leitores de provedores desativados, incluindo Zero-Cota, reinício, Radar e execução governada por fixture. Evidência em `%TEMP%\hs-release-webdriver-zqMEzB\report.json`.

Na suíte ampla, 1.065 de 1.069 testes JS/TS passaram na primeira execução. Os dois arquivos com falhas de espera passaram os 28 testes no reensaio serial. Passaram também 93 testes Rust, typecheck, lint e a validação do [diagrama](../architecture/permissoes-direto-zero-cota.html) do Archify. O diagrama tem conteúdo em português e controles do visualizador em inglês.

| Perfil | Evidência de ensaio real |
| --- | --- |
| Codex `gpt-6-luna` / `low` | Leu o plano por MCP e devolveu o marcador. O diálogo da edição expirou. Foram iniciados três turnos, um acima do limite autorizado de dois. A bateria foi encerrada. |
| Claude Code `claude-sonnet-5-5` / `low` | Dois turnos leram o plano e devolveram o marcador. A automação da aprovação usava o rótulo incorreto. A gravação da Spec ficou sem homologação. |
| Antigravity `gemini-4-hydrogen` / `low` | Dois turnos foram enviados. A CLI listou as ferramentas do HS na segunda preparação. O segundo turno terminou sem resposta, leitura MCP ou Spec. O candidato registra esse encerramento como falha. |

Os relatórios locais de leitura ficam em `%TEMP%\hs-release-webdriver-EqCSoD\native-context-report.json`, `%TEMP%\hs-release-webdriver-NpBbIL\native-context-report.json` e `%TEMP%\hs-release-webdriver-hZ4UwM\native-context-report.json`. A edição com confirmação e a revogação passaram no teste integrado com transporte de fixture. O script do ensaio agora exige um comprovante exclusivo por tentativa de envio. Um novo ensaio real exige autorização específica.

## Contexto local dos agentes

A [ADR-0027](../adr/0027-contexto-local-e-worktrees.md) torna a pasta aberta a fonte do contexto de arquivos. **Sem arquivos** indica ausência de anexos. Conversas existentes passam a consultar a pasta no próximo turno. O core compartilha ferramentas de listagem, leitura paginada e escrita autorizada entre Direto, Orquestrador, delegados e sucessores. Em execução governada, alterações existentes da worktree prevalecem no mesmo caminho. É possível consultar a versão local atual separadamente. Em pastas sem Git ou sem primeiro commit, as worktrees usam Git privado para a base de auditoria.

O `PLANO_PORTFOLIO.md` real estava na raiz ativa, não rastreado e tinha 29.234 bytes. O teste de diagnóstico reconstituiu o documento integralmente em duas páginas pela mesma implementação de leitura, em modo somente leitura e com zero turnos consumidos.

O NSIS x64 tem SHA-256 `d1a3ab4cc6599f3d73a037656a1a61fdd7959105021d2b74080727c496471b2c`. Passaram 1.066 testes JS/TS, 93 Rust, typecheck, lint, 46 verificações do payload extraído e quatro verificações de atualização. Os testes integrados cobriram retomada de uma conversa anterior em **Sem arquivos**, leitura atualizada por delegados e sucessores, edição aprovada de arquivo sem commit e isolamento em pasta sem Git ou sem histórico. A atualização preservou o perfil anterior e leu o plano não rastreado em Zero-Cota. Evidências em `%TEMP%\hs-release-webdriver-8QknSX\upgrade-report.json` e `%TEMP%\hs-release-webdriver-2xBkJT\report.json`.

O [diagrama](../architecture/contexto-local-worktrees.html) fixa as referências ao código em `83add8d` e passou pela validação automatizada do Archify. O conteúdo usa pt-BR e os controles do visualizador usam inglês. A inspeção da pasta real e os ensaios do desktop consumiram zero turnos. A leitura em resposta de um provedor autenticado fica para o aceite real. A instalação atual foi preservada.

## Histórico · conversas diretas

**Conversar** abre o Dispatcher Direto a partir da tela inicial. A seleção de harness, modelo e esforço usa a conta autenticada na CLI oficial e os perfis homologados. O envio funciona sem projeto ativo e com pastas sem Git. O Direto tem histórico e retomada próprios. O histórico operacional anterior continua disponível em **Sessões**. O Orquestrador permanece regido pela política de roteamento.

Uma conversa começa em **Sem arquivos**. Com uma pasta aberta, **Ler a pasta** e **Editar a pasta** pedem confirmação nativa uma vez para a conversa e usam ferramentas com escopo limitado à pasta. A edição grava no projeto real, confere a revisão lida e dispensa Git. O acesso é a arquivos de texto elegíveis. A conversa usa o sandbox do provedor e ferramentas da ponte MCP para os arquivos autorizados. [Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Permissões do Claude Code](https://code.claude.com/docs/en/permissions) · [Antigravity via ACP](https://antigravity.google/docs/ide/extensions/acp/)

O clique em **Enviar** autoriza um turno com o perfil escolhido. O core revalida cobertura, identidade, versão e cota antes do envio e aplica o piso de 15% no Direto. O atestado de cobrança é vinculado à conta no Direto. O Antigravity continua exigindo a declaração atual de mesma conta e saldo zero. Quando a pasta e a declaração precisam de confirmação no mesmo envio, o desktop usa um único diálogo. A migração 015 adiciona as conversas, os turnos e os atestados do Direto.

O NSIS x64 tem SHA-256 `efde709bb4e0c29a7ecd7918f25dd4eba3c0f5f162eba4e6168ab9c55ff3f551`. Passaram 1.063 testes JS/TS, 93 Rust, typecheck e lint. O payload extraído passou 46 verificações WebDriver. O ensaio de atualização abriu um projeto existente sem Git e sem política usando um perfil criado pelo candidato anterior. Preservou os arquivos, abriu o Direto sem projeto após reiniciar, exibiu os três perfis autenticados e rejeitou uma aprovação forjada. As evidências estão em `%TEMP%\hs-release-webdriver-1IZ1wm\upgrade-report.json` e `%TEMP%\hs-release-webdriver-T55I3g\report.json`.

O teste de integração retomou a mesma sessão após recriar o serviço e editou um arquivo real em pasta sem Git por meio da ponte MCP, com transporte de fixture. Codex, Claude Code e Antigravity chegaram à fronteira nativa de envio com as contas existentes. O Claude Code também confirmou a conexão MCP e listou uma ferramenta da ponte em `mcp_status`. Os ensaios consumiram zero turnos. O aceite do novo envio pelo desktop e das ferramentas de arquivo pelos agentes reais fica para a próxima sessão autorizada. A instalação e os dados do PO foram preservados.

## Histórico · configuração inicial de projetos existentes

O cadastro instalado do PORTFÓLIO foi consultado em modo somente leitura. O projeto tinha a lista de provedores vazia, nenhuma política salva ou arquivo de roteamento no projeto e nenhuma raiz Git. O Dispatcher agora oferece **Configurar harnesses neste projeto** no modo Direto. A consulta mostra a assinatura observada pela CLI e indica a combinação homologada. O usuário seleciona os perfis e salva a política ali. Uma política que já existe no disco pode ser importada. Acrescentar um perfil a uma política salva preserva as rotas anteriores, o orçamento e o piso de cota.

Para uma pasta sem Git ou um repositório ainda sem commit, **Criar base Git vazia** solicita confirmação nativa. A ação cria um commit local com árvore vazia e preserva os arquivos e o índice. A partir dessa base, o usuário pode conversar sem fornecer arquivos. Os agentes veem arquivos do projeto depois que o usuário os inclui na base commitada.

**Verificar assinatura e cota** consulta o alvo com a CLI oficial e apresenta o resultado no compositor. Atestados continuam ligados à conta e ao projeto. O Antigravity ainda exige confirmação atual de saldo zero e mesma conta no envio. O despacho mantém a confirmação nativa e revalida a cobertura, o perfil e a cota antes de transmitir o prompt.

O código em `0755dbe` foi validado no payload do NSIS. O ensaio `--setup-upgrade` abriu um banco criado pelo core anterior, com pasta sem Git, projeto cadastrado e uma tarefa preexistente. A UI confirmou a base vazia, consultou as três CLIs e salvou o Codex Team com `gpt-6-luna`/`low`. O compositor chegou à revisão nativa e o reinício preservou o projeto, a tarefa e a política. O ensaio consultou as contas existentes e não enviou turnos. O relatório está em `%TEMP%\hs-release-webdriver-g0ETAN\upgrade-report.json`.

Passaram 1.059 testes JS/TS, 93 Rust e 46 verificações de regressão WebDriver no pacote final, além do fluxo de atualização. O ensaio separado com fixtures recuperou o checkpoint `01M9K84B6A1VYCW2KZ977ZGYVC` e regenerou o relatório depois de reiniciar. O relatório da regressão está em `%TEMP%\hs-release-webdriver-Q12zBC\report.json`.

O NSIS x64 tem SHA-256 `52a19c0b4d95d5229ebabc98b8aa7973eb223faa1956fbe2c00ca6c494b328ec`. A instalação do PO e o cadastro do PORTFÓLIO foram preservados.

## Ativação dos três harnesses

O candidato habilita os três perfis de leitura aceitos pelo PO no Dispatcher Direto. Codex App Server `0.173.0` usa `gpt-6-luna`/`low`. Claude Code `2.1.334` usa `claude-sonnet-5-5`/`low` em `plan`. Antigravity CLI/ACP `1.5.29` usa `gemini-4-hydrogen`/`low` em `plan`. Esses perfis entram na classe N1 da política inicial. Projetos com políticas salvas mantêm o conteúdo existente.

O Antigravity exige atestado de cobrança e confirmação nativa atual de conta e zero créditos no Google One a cada turno. O Claude exige o atestado de uso extra desligado. O core confere versão, perfil, cobertura e cota antes de cada envio. Os pisos excepcionais de 5% (Claude) e 10% (Codex) foram autorizados e usados só no QA descartável. [Perfis, evidências e instruções](../qa/Ativacao-Harnesses-2026-12-11.md)

O código em `a9a41ff` passou 1.056 testes JS/TS, 93 Rust e 46 verificações WebDriver no NSIS final. Os três perfis concluíram turnos reais pelo compositor. Claude e Antigravity retomaram as conversas no desktop após encerrar e reabrir o candidato. O envio real Codex durou um turno no desktop, com retomada coberta pelo teste de contrato. O NSIS x64 tem SHA-256 `3626aafd143ba602cb085010ab33933b95429ac3d89790406ea6a7e0818e2db0`. A instalação existente foi preservada. O próximo marco é o aceite do fluxo Direto pelo PO nos seus projetos e a matriz de instalação, atualização e desinstalação em Windows descartável.

## Preparação da homologação real

X1 passou no Codex App Server `0.173.0` com o par estável e plano Team. A sessão efêmera confirmou `gpt-6-luna` com esforço `low`, tier padrão, sandbox somente leitura e rede desligada. X2 está preparado em pasta temporária com revalidação na mesma conexão e exige autorização do PO para um turno. A versão, o modelo e o esforço ficam bloqueados no produto até o aceite independente.

C1 passou no Claude Code `2.1.334` com `orgId` estável no plano Pro. `claude-sonnet-5-5` em `plan` é candidato a C2. O ensaio depende de atestado, cota vigente e autorização. Para o Antigravity, A1 histórico de `1.5.23` virou fixture. CLI e ACP `1.5.29` confirmaram cota e negociaram `gemini-4-hydrogen`/`low`/`plan`. O painel atual exibiu créditos desativados, sem saldo numérico. O envio aguarda prova financeira vigente, confirmação de conta e A2/A3. [Evidências e procedimento](../qa/Homologacao-Operacional-2026-12-11.md)

## Integração operacional e continuidade durável

A migração 014 mantém o vínculo de identidade, consentimentos de um único turno futuro, referência de sessão nativa, planos estruturados e journal de worktrees. A fila prova novamente a cobertura e consome a autorização no início do envio. A confirmação de conta do piloto Antigravity é separada no desktop. As cápsulas levam o plano, evidências da linhagem e referências MCP para conteúdo que excede o orçamento. Agent Dock expõe as proteções de retenção. Prompt Lab reutiliza a preparação de turno e a confirmação do Dispatcher.

O próximo passo é executar somente as capturas X1, C1 e A1 nas contas já autenticadas e guardar os resultados expurgados. A liberação no aplicativo exige aceite independente por provedor. Os ensaios X2, C2, C3, A2 e A3 exigem autorização específica. Escrita, continuidade por regra e modo semiautônomo têm critérios próprios de ativação. [Procedimentos, evidências e condições de aceite](../plans/Integracao-Operacional-Continuidade-2026-12-11.md)

`fe359c5` passou em 1.053 testes JS/TS, 93 testes Rust e 46 verificações WebDriver com leituras de provedores desativadas. O candidato NSIS x64 tem SHA-256 `42441193fb1352c3c0fbcf562288c724486eac5b2801ee4090dba585b4448b7f`. O relatório WebDriver está em `%TEMP%\hs-release-webdriver-H9b6EW\report.json`. A instalação existente permanece intacta.

## Correções operacionais e emenda à ADR-0024

Direto e Orquestrador preparam o envio pelo compositor com confirmação nativa por turno. O histórico persiste prosa expurgada e vínculos de conversa. O Agent Dock recebe detalhes do resultado, ferramentas, erro e Verify. O core usa watchdog de inatividade, identifica esgotamento confirmado e prepara o checkpoint e a transferência manual. Após queda, a evidência da árvore isolada fica disponível para reconciliação.

A migração 013 salva a composição da prova contextual, a origem dos sinais e atestados de cobrança de 30 dias. Codex combina sinais da mesma conexão com catálogo versionado. Claude exige captura de identidade em `auth status` e par modelo/modo comprovado. Antigravity usa as consultas locais `/usage` e `/credits` e a descoberta ACP, com identidade declarada.

O lote operacional está em `d96daf0`. O próximo marco é a homologação independente, começando pela estabilidade do par de identificadores do Codex e por um turno de leitura autorizado. Claude e Antigravity têm as condições específicas registradas na emenda. [Matriz de correções e condições de aceite](../plans/Correcao-Fluxos-Operacionais-2026-12-11.md)

Passaram 1.052 testes JS/TS, 93 Rust e 44 verificações WebDriver no payload do candidato com leituras de provedores desativadas. O SHA-256 do NSIS x64 é `bdb7dde1fb606bdae98dbacfb8fe3b1dede1a44bfea9dca996c6e7c2dcbaf3d0`.

## Incrementos A4–A8 e F1–F3 do Neon

A migração 012 adiciona o inventário de artefatos, as referências de proteção e o journal. Em Configurações, Armazenamento e memória separa inventário físico, RAM, contexto e cache. A prévia mostra proteções e permite arquivar, restaurar ou limpar classes reconstruíveis com confirmação nativa. Expiração exige adesão e duas confirmações. O core recupera operações interrompidas no startup, segmenta NDJSON e bloqueia gravações pesadas sob pressão de disco. A manutenção completa do SQLite exige espaço livre e ausência de sessões ativas. Zero-Cota consulta o inventário local com fonte e data.

O registro de provedores alimenta cotas, Insights e prévias de roteamento. A barra mantém os três círculos e expõe `+N` para cadastros adicionais validados. A suíte e o mini-Gate ficam disponíveis para novos adaptadores. Openbot, Grok e Cursor permanecem em pesquisa. A autorização de provedores segue em frente independente.

O código está em `965112b`. Passaram 1.047 testes JS/TS, 93 Rust e 43 verificações WebDriver com o conteúdo extraído do NSIS. O candidato x64 tem SHA-256 `ab08a3927c5302aeb09626a737db0a2ae5a7db3f4fa72c24bb5fec853a197e07`. A instalação existente foi preservada. Ainda faltam a revisão independente do Neon e a matriz de instalação, atualização e desinstalação em Windows descartável. [Rastreabilidade, reprodução e evidências do lote](../plans/Conclusao-Planejamento-Neon-2026-12-11.md)

## Conclusão do backlog de implementação

O Orquestrador usa o coordenador exato da política com qualquer um dos três harnesses. ACP recebe o bridge MCP por stdio com escopo de turno e negocia o perfil de escrita isolada. A permissão de edição ou exclusão exige confirmação nativa e evidência vinculada à revisão autenticada do lançamento. A migração 011 registra turnos atribuídos pelo usuário, seu estado Git e as provas de Verify. O Agent Dock recupera arquivos selecionados após rewind com outra worktree e checkpoint novos. O inventário mostra alertas e prévia do arquivamento reversível.

O teste real de provedor e a matriz de instalação continuam pendentes. O candidato é extraído para QA sem substituir a instalação atual. Nenhum turno real, login ou alteração financeira foi realizado. [Rastreabilidade e roteiro do candidato](../plans/Conclusao-Backlog-Implementacao-2026-12-10.md)

O código está em `6407061`. Passaram 1.029 testes JS/TS, 93 Rust e 41 verificações do aplicativo empacotado. O turno interativo de fixture `01M9HACJQKA8RB3J5CVCFXHEDA` manteve a prova Verify `01M9HACMMXR90P15G4KJAYK5AR` no relatório após reiniciar. O NSIS x64 do kit tem SHA-256 `842de3956735e9f32bc35d6c8f0a53736312bcc905bc0900791deafa638b7f2d`.

## Encerramento da implementação funcional

A migração 010 preserva o histórico anterior e acrescenta o registro de rewind, falhas recorrentes e sessões interativas. Orquestrador aceita propostas de escrita isolada com confirmação individual e entrega ferramentas MCP de revisão e de resumo N0 do diff. Claude tem caminho de aprovação de edição pelo desktop dentro do perfil isolado. Após três falhas de mesma assinatura, o Agent Dock oferece rewind assistido a uma base limpa com checkpoint novo. A worktree anterior permanece disponível para recuperação.

O Terminal abre manualmente os CLIs permitidos pelo projeto após confirmação nativa, com registro em Sessões e coleta local de statusLine Claude por adesão. O Gemini Dock usa o atalho PWA reconhecido quando disponível. O catálogo consulta fontes públicas e mantém snapshots de preços para rollback. Warm Chats limita o uso da calibração ao contexto autenticado e ao runtime que produziram as amostras. [Escopo, fontes, requisitos restantes e roteiro de homologação](../plans/Encerramento-Funcional-2026-12-10.md)

O próximo passo é homologar o NSIS em Windows descartável com o perfil de QA. O primeiro ensaio real de provedor pertence à frente independente de autorização e exige autorização explícita. Nenhum login, turno real ou alteração financeira foi realizado neste lote.

O código está em `d69fb69`. Passaram 1.025 testes JS/TS, 93 Rust e 40 verificações WebDriver do payload extraído do NSIS. A execução `AC-1` gerou Verify, recuperou o checkpoint `01M9H4WP8R5DZCRK6SRANE1KPP`, continuou em outro harness de fixture e regenerou o relatório após reiniciar. O NSIS x64 do kit tem SHA-256 `0e03073e2595a09cc2a89f026df21a28f1c864013d999ca2a949b662f2cef3ce`.

## Backlog funcional BYO-CLI

O lote está em `45bb01b`. A migração 009 preserva os dados existentes e acrescenta a fila de delegações, versões de preço e a versão fixada por tentativa. O Orquestrador usa um bridge MCP local de vida curta para receber pedidos do coordenador Codex. O core vincula os pedidos à tarefa, à sessão e à revisão da política. No modo copiloto a confirmação é individual. No modo semiautônomo o consentimento vale por dez minutos no processo que iniciou o coordenador e se limita a leitura, rota e orçamento. A fila e a relação com o peer persistem no banco.

O Terminal manual usa ConPTY, xterm.js e Job Object. Gemini Dock posiciona a janela externa Chromium com Win32/DWM e mantém o fluxo de clipboard explícito. O Prompt Lab monta contexto a partir de arquivos selecionados. A aba de Roteamento permite calibrar os pares de cache e ativar afinidade como último desempate. Configurações exibe o snapshot de preços ativo, permite verificar a fonte pública e reativar um snapshot anterior. A transferência manual também recebe a cápsula verificada e a preparação da retomada nativa indica quando a política mudou.

O executável Windows passou 40 verificações no WebDriver 158.0.4370.61 com leituras dos provedores desativadas. O fluxo da Spec `AC-1` criou a tarefa `01M9H20S8F63HT5N9YT73SSRMZ`, executou Verify e recuperou o checkpoint `01M9H216W8D3C678F03ETWDSW4` antes da continuidade em outro harness de fixture. A mesma rodada abriu e fechou um ConPTY após confirmação nativa, montou o pré-voo com um arquivo escolhido, recusou aprovações forjadas e verificou a preferência de captura global e o estado offline do catálogo. O relatório fica em `%TEMP%\hs-release-webdriver-wvZOjP\report.json`. SHA-256 do executável `321dad36e0b035952c8caa9682b593a84681a46c60f5e6ad43dd58e5516a1192`.

Passaram 1.018 testes JS/TS em 144 arquivos, 91 testes Rust, build, typecheck, lint, Clippy, formatação Rust e `git diff --check`. Os testes de core confirmaram o turno MCP por transporte simulado, os limites da fila, o vínculo pai–filho, a recusa de duplicatas, a validação e o rollback de preços e a reprodutibilidade da calibração. O teste nativo confirmava a saída do processo filho ao fechar o Job Object do terminal.

O despacho de produção segue fechado até existir prova oficial de identidade vinculada, inclusão do alvo exato e uso ordinário sem excedente. O caminho de reconciliação usa um produtor local de evidência autenticada e a revalidação do alvo na mesma CLI. O PO precisa decidir a conta e a fonte oficial do piloto. A tabela de requisitos registra os itens que ainda dependem de implementação e os critérios de homologação. Nenhum turno real, login ou alteração financeira foi realizado. [Plano, contrato de evidência e reprodução](../plans/Fechamento-Backlog-BYO-CLI-2026-12-10.md)

## Continuação funcional BYO-CLI — entrega anterior

O lote está em `05542b4` e mantém Codex App Server, Antigravity ACP com consultas complementares e Claude Code stream-json. O PO descartou abrir uma integração por Sign in with ChatGPT neste momento. Nenhum login, turno real ou alteração financeira foi executado. A migração 008 é aditiva e acrescenta vínculos de autorização, consentimento revogável da fila, catálogo, feedback e Prompt Lab.

- **Operação.** O núcleo distingue retomada nativa de transferência por cápsula. O perfil de escrita isolada exige prova específica e aprovação nativa. Uma execução concluída pode ser adotada na revisão de worktree e publicada em uma branch local. Ajustes de sandbox, escritas e efeitos ambíguos mantêm o checkout original protegido.
- **Continuação.** O core reavalia a fila no projeto ativo. Um único turno somente leitura pode ser pré-autorizado em diálogo nativo para um alvo e pacote exatos. O relógio apenas abre a reavaliação. Troca de conta, workspace, geração, política ou conteúdo da cápsula impede uso da autorização anterior.
- **Experiência.** Configurações oferece descoberta, login externo oficial de Codex/Claude após confirmação e atualização do catálogo por adesão. O app guarda votos sobre contribuições com modelo efetivo observado. O Prompt Lab oferece pré-voo e armazenamento local. A inbox importa texto sanitizado e só o coloca no compositor sob ação explícita. O Orquestrador prepara delegações manuais de leitura com validação de papel e orçamento. Sessões e Insights separam contadores de cache observados da temperatura ausente.

Os três adaptadores ainda mantêm o despacho de produção fechado. Falta prova pré-turno da origem, do alvo efetivo e da cobertura sem excedente. Mantêm-se os requisitos de homologação da M0 para ACP, Claude e escrita. O quadro rastreia os itens do plano v3 e da visão v4 que continuam pendentes. [Continuação BYO-CLI e reprodução](../plans/Conclusao-Funcional-BYO-CLI-2026-12-10.md)

O executável Windows passou 39 verificações no WebDriver 158.0.4370.61 com leituras dos provedores desativadas. A tarefa `01M9GWNYF6SWTVRW0BED2368HQ` percorreu a Spec `AC-1`, o Verify autorizado, o relatório, o handoff para Codex e a continuidade por Claude após a recuperação do checkpoint `01M9GWPA9R8VRP7V27CE84A3D3`. Os três turnos vieram de fixtures. O teste também exercitou a revisão por branch local, o Prompt Lab e a recusa de consentimento forjado. O relatório da rodada fica em `%TEMP%\hs-release-webdriver-N4Akbn\report.json`. O SHA-256 do executável é `8a9404606729d3b03e34a4fb351296bf4f1517fded1ad227c4ceb3cfe4fec393`.

Passaram 1.012 testes JS/TS em 141 arquivos, 89 testes Rust, typecheck, lint, Clippy, formatação Rust e `git diff --check`. Os testes de contrato cobrem a configuração ACP gravada pela M0, a ordem das verificações de autorização e a distinção entre modelo escolhido e consumido. Os testes operacionais usam evidência injetada para verificar escrita isolada, adoção na revisão e uso único do consentimento de transferência por cota.

## Inteligência, continuidade e recursos — entrega anterior

A implementação está em `9a8bad7`. A migração 007 adiciona contexto versionado por projeto, tarefa e sessão, retenção configurável e rascunhos duráveis em worktrees. O Dispatcher e o Routing Studio consultam as recomendações locais. Configurações e Insights mostram métricas de RAM, banco/WAL, contexto e arquivo. O Agent Dock apresenta a fila de cota e o contexto preparado para o sucessor. Revisões de escrita criam uma branch local a partir do commit aprovado em diálogo nativo. O checkout original é preservado.

O uso do Codex App Server continua condicionado à evidência nativa de vínculo ao workspace e de cobertura do alvo antes do turno. A documentação oficial de Sign in with ChatGPT abre uma alternativa de identidade e consentimento para avaliar com o PO. Ela documenta um caminho próprio via Responses API e não autoriza o App Server nem prova que cada solicitação usará somente a franquia incluída. Claude Code e Antigravity mantêm bloqueios de admissão. Nenhum login, turno real ou uso de créditos adicionais foi executado.

O recorte DP-C09 permite arquivamento manual reversível de notas elegíveis. Decisões, dependências, evidências e contexto necessário à continuidade ficam protegidos. A fila calcula a janela e prepara a proposta localmente. Nenhuma retomada é disparada pelo relógio. A escrita por agentes, a atualização automática de pesquisa e os votos de recomendação seguem pendentes.

O executável Windows passou 37 verificações WebDriver 158.0.4370.61 com leitores de provedores desativados. O runner comprovou o uso da política e de preços versionados em recomendações, a preservação de revisões de contexto, a proteção de decisões e a criação de uma branch para o commit revisado após confirmação nativa. Também repetiu o fluxo de fixtures, Verify, checkpoint após reinício e relatório. A tarefa de QA foi `01M9GJ1XR8XW5K69Q1VPC4WAW2` e o checkpoint recuperado foi `01M9GJ2A3QK9CHCVPVVRVM8TFD`. O relatório está em `%TEMP%\hs-release-webdriver-DjYqO0\report.json`. O SHA-256 do executável é `34b3bfb7fd9ae04f02d67abdd26b54815c43bd360d2f9f491d4dcba0963c201c`.

Passaram 1.009 testes JS/TS em 141 arquivos, 89 testes Rust, typecheck, lint, Clippy, formatação Rust e `git diff --check`. Os testes do core cobrem fila persistida, janela de reset, recusa de retomada precoce, transferência de decisões vigentes, arquivamento com restauração verificada e rejeição de um digest de revisão divergente.

[Contratos, fontes verificadas, alternativas para o PO e passos de reprodução](../plans/Inteligencia-Continuidade-Recursos-2026-12-10.md)

## Infraestrutura operacional e primeiro teste real

O lote parte de `55e444d` e a implementação está em `ec7d5a8`. A migração 006 mantém o histórico de fixtures e registra tentativas operacionais no mesmo banco de tarefas, runs, sessões, eventos e verificações. O Dispatcher prepara uma tentativa de leitura com tarefa, prompt e alvo explícito. A tentativa só pode receber confirmação nativa com evidência vigente. A aprovação fica vinculada ao projeto ativo e à proposta de uso único. Antes de enviar o turno, o core confere novamente a política, o modelo, esforço, tier, conta, workspace, geração, capacidade, cobertura e cota. Os adaptadores de produção ainda não produzem a evidência contextual exigida. O despacho real permanece bloqueado.

- **Codex.** Usa App Server por stdio, com `account/read`, `model/list` e `account/rateLimits/read`. O adaptador exercita `thread/start`, `turn/start`, `turn/completed` e `turn/interrupt` sobre um par de teste. A versão de contrato em escopo é 0.173.0, com leitura, tier padrão e rede do sandbox desativada. Nome de workspace, usuário, conta de cota e lista de modelos são observações distintas. Falta provar o identificador estável do workspace e a inclusão da combinação exata na assinatura. [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- **Claude e Antigravity.** As conexões leem, respectivamente, `claude auth status` e `agy usage --json` quando o usuário solicita descoberta. Há transportes de turno JSON por stdin/stdout. Os adaptadores mantêm a admissão desabilitada até confirmar contrato, identidade, cobertura e isolamento. A UI indica ausência de dados e orienta a entrada pelo cliente oficial. [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) · [Antigravity CLI](https://antigravity.google/docs/cli/reference/) · [Antigravity headless](https://antigravity.google/docs/cli/headless/)
- **Worktree, fila e evidências.** A tentativa parte de um commit em worktree gerenciada, com hooks e filtros de checkout desativados. Alterações locais do checkout principal ficam no lugar. O core registra um checkpoint com HEAD, hash, objetivo, Spec, resultado parcial disponível e evento de evidência quando o desfecho é conhecido. Mudança na árvore ou interrupção ambígua exige reconciliação e preserva a worktree. A fila persiste o vínculo de conta, workspace e geração e informa a janela para nova consulta. A continuidade exige evidência vigente e nova aprovação explícita. Não há retomada automática. Os testes usam uma fonte de evidência injetada e transferem um checkpoint entre dois adaptadores simulados. Os eventos ficam em Sessões, Agent Dock, tarefas e relatórios. Verify tem confirmação nativa vinculada à worktree registrada.
- **CLI Windows.** O supervisor publica um registro de endpoint com PID, FILETIME de criação, geração e credencial de ferramenta. O transporte Win32 valida arquivo, DACL, processo e o mesmo handle usado no handshake e nos RPCs. A distribuição privada produz `apps/cli/dist/hs.mjs` e um transporte com manifesto SHA-256 via `pnpm --filter @hs/cli build:native`. Use `node apps/cli/dist/hs.mjs status --json` contra o desktop supervisionado. Ausência ou divergência do transporte impede a conexão. O instalador NSIS e o processo de atualização/rollback do par seguem para homologação.

Para o primeiro teste real:

1. Use uma sessão Codex já autenticada e um projeto Git descartável. No Codex 0.173.0, confirme quais campos oficiais permitem vincular a conta e o workspace por identificadores estáveis. Use somente observações expurgadas de credenciais.
2. Prove a inclusão do modelo, esforço e tier padrão e que o uso ordinário está disponível com créditos adicionais bloqueados. A fonte precisa retornar essa evidência ao core. Se continuar indisponível, encerre a homologação antes do turno.
3. Após aprovação explícita do PO, confirme no Dispatcher um único turno Codex somente leitura. Valide o resultado, o evento Verify, o consumo no contexto aprovado e a integridade do checkout original.

Escrita por agentes e continuidade real entre provedores seguem pendentes de autorização e homologação. Nenhum login ou turno real foi executado neste lote.

### Validação operacional

- Passaram 1.007 testes JS/TS em 141 arquivos, 89 testes Rust, typecheck, lint, Clippy, formatação Rust e `git diff --check`.
- O executável Windows de produção passou 34 verificações WebDriver 158.0.4370.61 em perfil temporário, com leitores de provedores desativados. O teste repetiu o ciclo de tarefas, checkpoints, reinício, Verify e relatórios por fixtures. Também verificou a indisponibilidade exibida nas conexões, o bloqueio do preparo sem cobertura autenticada e a rejeição de consentimento forjado. O SHA-256 do executável é `7c9dcd0e9d33d8fe20da9f13120a780140e3dfa87e1e8d7f8cd82942825543a5`.
- A CLI empacotada localmente aceitou o pipe supervisionado e recusou o pipe divergente e o registro sem a proteção exigida. O arquivo gerado por `pnpm --filter @hs/cli pack` contém o bundle, o helper Windows e o manifesto. Execute `node tools/e2e/release-webdriver.mjs <harness-studio.exe> <msedgedriver.exe> --fixture-runs --radar --operations` após `pnpm --filter @hs/cli build:native` e `pnpm --filter desktop tauri build --no-bundle`.
- No host de QA, o relatório da rodada final está em `%TEMP%\hs-release-webdriver-xeSgQW\report.json`. A tarefa `01M9GF9934S2WKHQSF3JXM09EK` foi vinculada à Spec `AC-1`, recuperou o checkpoint `01M9GF9HBV2AW59WNANG9CKV6A` após reiniciar o core e terminou na execução `01M9GF9J1RXRHAB2GB5NJRVNWG`.

## Motor de execução por fixtures e continuidade

O lote funcional parte de `849d969` e completa o fluxo local da T2.3 do [plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md). A prioridade do PO é concluir o desenvolvimento funcional até 31/12/2026, com refinamentos preferencialmente em janeiro. A migração 005 preserva os dados da 004 e reutiliza `runs`, `sessions`, `events`, `task_transitions` e `handoffs`. O plano integrado do Neon em `8eff168` orientou o registro operacional, a continuidade e a vinculação contextual. As propostas 0025 e 0026 do Neon mantêm sua numeração na branch de planejamento. As ADRs com esses números na branch de trabalho tratam de IPC e autenticação da CLI.

- **Executar.** Em um projeto Git cadastrado, abra Tarefas e relatórios, crie uma tarefa e vincule uma Spec, se aplicável. Execute a fixture pela tarefa ou pelo modo Direto do Dispatcher. Cenários disponíveis: sucesso, falha simulada e estendido. O Agent Dock mostra executor, versão do runtime, modelos solicitado e efetivo, progresso, resultado e eventos paginados. O histórico está na atividade Sessões.
- **Verificar.** A fixture concluída deixa a tarefa em `done_unverified`. Execute Verify pela própria tarefa e aprove os comandos no diálogo nativo. Um Verify que passa para a execução concluída mais recente move a tarefa para `completed_verified`. O relatório da tarefa inclui a execução, a política, os checkpoints e o evento Verify. O status da Spec continua vinculado às evidências Git do Verify e à marcação do checklist.
- **Pausar e continuar.** Num cenário estendido, use **Pausar e salvar checkpoint** no Dock. Se o core parar durante a execução, a inicialização seguinte registra a interrupção e gera o checkpoint. Escolha outro adaptador na tarefa ou no modo Direto e use **Continuar do checkpoint**. O core compara HEAD, índice e conteúdo registrado da árvore, avança a partir da etapa registrada e consome a cápsula uma única vez. Uma árvore diferente exige restaurar o estado capturado. **Cancelar execução por fixture** encerra a tentativa sem criar checkpoint.
- **Consultar.** O Routing Studio mostra as decisões e versões de política registradas. O Radar mostra execuções recentes junto das leituras de cota existentes. Zero-Cota consulta o mesmo histórico em **Última tarefa** e **Erros recentes**. As execuções locais ficam fora do ledger de consumo.

Há no máximo uma fixture ativa por tarefa. Início, transições e checkpoint compartilham transações SQLite. A posse do banco impede outro core de recuperar trabalho em execução mesmo com um token ou pipe diferente. A cápsula v2 mantém objetivo, referência de Spec, progresso, resultado parcial, evento de evidência, HEAD, hash da árvore e os vínculos de sessão. O hash cobre índice, arquivos rastreados e não rastreados fora de exclusões do Git. Submódulos contribuem com o gitlink do índice. A transferência usa a cápsula local entre adaptadores do mesmo core.

Os adaptadores Antigravity, Codex e Claude normalizam cenários locais com os formatos de eventos das versões de fixture. O vínculo para futura autorização de leitura usa projeto, conta, workspace, geração, revisão e alvo exato, com reavaliação da evidência. O caminho de despacho real, login, leitura autenticada de conta/workspace, retomada nativa, fila automática por janela de cota e execução em worktree de escrita continuam pendentes. O próximo marco é validar, com autorização do PO, a descoberta nativa e a revalidação no lançamento para um único harness em leitura, com créditos adicionais bloqueados.

### Evidência de `c613bf3`

- Passaram 1004 testes JS/TS em 140 arquivos, 89 testes Rust, typecheck, lint, Clippy, formatação Rust e `git diff --check`.
- O executável Windows de produção (`tauri build --no-bundle`) passou 32 verificações WebDriver no WebView2 158.0.4370.61. O teste criou uma tarefa vinculada à Spec `AC-1` com a política v1, completou Antigravity, registrou Verify com confirmação nativa, pausou outra tentativa, continuou no Codex, reiniciou o core durante a execução e continuou no Claude a partir do checkpoint recuperado. Após reabrir o aplicativo, Verify e o relatório ainda exibiam as evidências persistidas. O teste também verificou as projeções de Zero-Cota, Routing Studio e Radar.
- A tarefa de QA foi `01M9GCQ84XWNR7BEHV3GYTJXT5`. O checkpoint manual foi `01M9GCQFQ88BN04J6GBW3RA9FY` e o checkpoint recuperado foi `01M9GCQHT76DKY9JV0FT3113Q4`. A execução final foi `01M9GCQJNCQ3D7TZY86SKCW8BR`. O relatório e as capturas ficam em `%TEMP%\hs-release-webdriver-WHAG3j`.
- Reproduza com `node tools/e2e/release-webdriver.mjs <harness-studio.exe> <msedgedriver.exe> --fixture-runs --radar`. O runner cria um projeto Git, banco, pipe e perfil WebView2 temporários, desativa leitores de provedores e usa uma etapa Verify local e determinística. A instalação, atualização e desinstalação NSIS permanecem critérios separados do Gate.

As evidências do primeiro lote de sessões (`3b5e521`) permanecem no histórico Git. Os critérios anteriores do Gate estão registrados abaixo.

## Checkpoint de encerramento da homologação

O PO encerrou antecipadamente esta missão em favor da implementação funcional. O HEAD técnico do checkpoint é `eedeeb4`. O commit seguinte registra a situação do Gate. A nova missão prioriza autorização contextual e proteção contra cobrança, acompanhamento de execuções, sessões, tarefas e transferência de contexto, com integração entre Routing, Radar, Zero-Cota e relatórios. O despacho real segue bloqueado. Nenhum login ou turno de provedor foi executado.

- `1416a41` aplica a expiração de janelas observadas nas leituras de cotas e na projeção de eventos do Radar. A revisão encontrou risco de repetição de IPC após falha e o temporizador voltou a ficar desativado. Expiração enquanto a tela permanece inativa, cache separado dos indicadores de Insights e consistência das respostas brutas de `quota.refresh` e `quota.updated` seguem pendentes.
- `1f00046` preserva os runners de diálogo nativo, matriz e lançamento pelo intermediário Tauri, além do procedimento NSIS em Windows descartável.
- `eedeeb4` registra a proposta de autenticação do servidor na CLI. A revisão independente sustentou a proposta de verificar a identidade no handle do pipe. A implementação da verificação e o aceite seguem pendentes.
- No checkpoint passaram 106 testes direcionados em 10 arquivos, typecheck, lint, checagem sintática dos runners e `git diff --check`. A suíte já executada passou 997 testes em 137 arquivos antes da remoção do temporizador. A instalação e os dados do PO foram preservados.

| Critério | Situação transferida |
|---|---|
| R.12 e NSIS | Parcial. O executável extraído de `22e9a42` passou 29 verificações WebDriver, incluindo a escolha positiva de uma pasta Unicode sem Git e a seleção da raiz já registrada. A execução separada pelo `tauri-driver` observou prontidão, Explorer e encerramento. Instalação limpa, atualização e desinstalação estão bloqueadas até existir Windows descartável. Suite completa pelo intermediário, job de CI e validação de Snap/ícones no aplicativo instalado continuam pendentes. |
| R.13 e QA-02 | Parcial. 30 capturas WebView2 de `22e9a42` em 1280×720, 1440×900 e 1920×1080 nos temas claro e escuro. A revisão independente registrou compositor cortado no Dispatcher inferior em 1280×720. Aceite visual, Snap e arraste nativos seguem pendentes. |
| QA-03 e Radar | Parcial. A evidência de inicialização e RAM continua vinculada a `22e9a42`. A rodada empacotada `--radar` com fixture e a medição com uma primeira cota efetivamente observada seguem pendentes. A leitura real depende da autorização do PO. |
| CLI e autorização contextual | Pendentes. A ADR-0026 é uma proposta. A descoberta nativa de conta/workspace, capacidades, cobertura e a revalidação vinculada ao lançamento precisam de implementação e auditoria antes de qualquer despacho real. |

As evidências novas usam o mesmo NSIS arquivado de `22e9a42`. No host de QA, os relatórios são `%TEMP%\hs-release-webdriver-z0geWa\report.json`, `%TEMP%\hs-release-webdriver-z0geWa\qa02-matrix.json` e `%TEMP%\hs-tauri-driver-release-4yVBZF\tauri-driver.json`. Nenhum pacote foi gerado a partir dos commits do checkpoint. Os registros abaixo preservam o histórico anterior a este encerramento.

## Estado corrente

- Repositório: `C:\Users\PrgLu\Projetos\Harness Studio`.
- Branch de estabilização `v0.1-r/stabilize`. A base do lote funcional foi `8ad2d89`, com a interface integrada de `49170c1`. A branch de planejamento `plan/neon-integrated-continuity-2026-12-09` está em `8eff168`.
- `origin`: `https://github.com/kobzc/Harness-Studio.git`.
- Candidato empacotado `22e9a420fd91366dca93bc77f32dbb48b633337f`. SHA-256 do NSIS `D446430F39593F11FB776152A96693AFEFB3E2A692DF886EB76ACBE899F2F668`. Use a matriz do [lote funcional](../qa/gate-v0.1-r-lote-funcional-2026-12-10.md) para os critérios vigentes.
- A instalação existente do usuário foi preservada. O candidato foi testado por extração do NSIS, não por instalação limpa.
- Use `v0.1-r/stabilize` como base das próximas tarefas. `main` corresponde à integração histórica da M0.

O histórico vigente passou pela remoção de prompts operacionais. Use somente os commits vigentes como base de trabalho. Preserve prompts operacionais nas mensagens da sessão e registre evidências técnicas no repositório.

## Leitura inicial

1. `AGENTS.md`; carregar somente skills relevantes ao trabalho.
2. [Gate atualizado](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md), especialmente “Identidade e segurança do IPC local”. As seções anteriores registram candidatos históricos.
3. [Plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md), requisitos/arquitetura v4, `DESIGN.md` e [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md).
4. [Decisões consolidadas do PO](../plans/Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md), [brief de continuidade por cota](../plans/Continuidade-por-Cota-brief-2026-12-09.md), [política de armazenamento/memória/retenção e inventário original](../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md).
5. Auditoria original e revisão Sol de 2026-12-08 como evidência histórica; as correções posteriores estão no Gate e no Git.

## Entrega atual e pendências

O lote funcional revalidou a criação quando um alias muda de destino, mitigou entradas inválidas na CLI e vinculou o pré-despacho à revisão corrente das evidências. Passaram 996 testes JS, 89 Rust e 26 verificações empacotadas, incluindo cancelamento do seletor, Verify local, reinício e recuperação do core. As três rodadas offline deram medianas de 46,9 ms para a primeira janela nativa, 237,22 MiB de memória privada e 499,00 MiB de working set. Pendências centrais: instalação e atualização isoladas, confirmação positiva da pasta Unicode via diálogo no candidato, revisão visual final, identidade do servidor da CLI e fontes nativas de autorização. [Resultados e limites](../qa/gate-v0.1-r-lote-funcional-2026-12-10.md)

O incremento de filesystem corrige a publicação exclusiva de arquivos novos. A revisão independente deu parecer favorável ao diff. Passaram 992 testes JS, 88 Rust e 15 verificações WebDriver no executável extraído, incluindo recriação com confirmação após remoção externa. A corrida residual de namespace e a verificação em volumes além do NTFS local continuam pendentes. [Registro do Gate](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md#concorrência-do-filesystem--criação-exclusiva)

O PO aceitou tecnicamente S-01 e S-02. O incremento de IPC foi entregue para avaliação com 978 testes JS, 87 Rust, lint, typecheck, Clippy e 14 verificações WebDriver no executável extraído. A [ADR-0025](../adr/0025-identidade-e-autorizacao-do-ipc-local.md) registra o modelo de confiança e a separação do token de ferramenta. `pnpm test` fixa quatro workers e o smoke do bundle usa leitores injetados.

`dispatch.options` e `dispatch.preview` locais e o Routing Studio com schema v2 estão implementados. O protótipo de autorização possui fixtures por conta/workspace/geração/alvo. Descoberta nativa confiável e revalidação no lançamento permanecem necessárias. Não existe despacho real habilitado; tabelas e contratos de sessões/handoffs não equivalem ao runtime pronto.

Pendências do Gate incluem instalação limpa isolada, ícones na janela/taskbar/Alt+Tab, Snap, job `tauri-driver`, Radar com fixture, revisão visual final, medição de inicialização a frio, primeira cota observada e parecer sobre a meta de RAM. O seletor nativo foi exercitado numa carga extraída anterior. A direção visual atual está em [DESIGN.md](../../DESIGN.md), nas especificações WS-01/05/06/11 e em QA-02. Refinamentos estéticos foram adiados pelo PO.

Na rodada de empacotamento anterior, três amostras com 60 s de espera deram medianas de 225,41 MiB de memória privada e 497,89 MiB de working set. `first-useful-data` ficou sem amostra com leituras de provedores desativadas. Essas medições pertencem ao pacote anterior. Os detalhes estão no [relatório do Gate](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md).

O S-01 cobre a revalidação de novas operações, a revogação de watchers e a retomada após a recuperação do core. O limite para operações já admitidas está na [ADR-0017](../adr/0017-contrato-de-edicao-manual.md). O S-02 restringe a WebView e exige seleção nativa para cadastrar novas raízes. O incremento do IPC cobre ACLs Win32, identidade do core para o shell e autorização de ferramentas. Concorrência residual do filesystem, autenticação independente do servidor pela CLI e autorização contextual antes de despacho real permanecem fora do aceite desta rodada.

## Entrega de interface (Opus, 2026-12-09)

Incremento só de interface sobre `c4f2f32`, na mesma branch. Não toca IPC, filesystem, autorização nem Rust além da janela. O Gate continua aberto e isto não inicia a v0.2.

**O que mudou**

- **Barra de título integrada:** `decorations: false` no `tauri.conf.json`. O cabeçalho é região de arraste nativa (`data-tauri-drag-region="deep"`), com marca HS e círculos à esquerda, busca no centro geométrico e minimizar/maximizar-restaurar/fechar à direita. Arquivos: `TopBar.tsx`, `WindowControls.tsx` e `lib/windowControls.ts`.
  - Durante o F11, o botão do meio sai da tela cheia.
  - Fechar chama `window.close()`, então a proteção de edições não salvas (`useAppCloseGuard`) continua decidindo.
  - Permissões novas, só de janela: `minimize`, `toggle-maximize`, `internal-toggle-maximize` (duplo clique na região de arraste), `is-maximized` e `start-dragging`.
- **Controles de layout recolhíveis:** preferência “Mostrar na barra superior”, desligada por padrão. Fica em Configurações › Layout e no próprio menu.
  - Recolhidos, os controles ficam num menu acima da engrenagem da Activity Bar (`LayoutFlyout.tsx`). O menu abre no hover, fixa com clique e funciona por teclado (Enter/Espaço/↑, setas, Home/End, Esc). “Abrir Configurações” é o último item.
  - Com a preferência ligada, o grupo vai para a barra superior e a engrenagem volta a abrir as Configurações com um clique.
  - **Ruling:** a preferência fica em `localStorage` (`hs.layoutControlsInTopBar`), não no core. Persistir no core exigiria incluir a chave na allowlist Rust de `desktop_access.rs`, e o brief limitou o Rust à janela. Custo se estiver errado: a escolha não acompanha um novo perfil de WebView2. Para mover ao core, basta adicionar a chave nas duas allowlists (Rust e `KNOWN_SETTING_SCHEMAS`).
- **Dispatcher no painel inferior:** terceira posição `panel` no store de layout (`DispatcherPanel.tsx`), persistida por projeto com altura e estado maximizado.
  - A mesma instância é re-parentada pelo `DispatcherHost`, preservando conversa, rascunho e modo.
  - Redimensiona por arraste, ↑/↓ e duplo clique (300 px), maximiza, recolhe e volta ao centro ou vai ao Agent Dock pelo cabeçalho. A paleta oferece as duas posições ausentes.
  - No painel, o ChatCentral usa cabeçalho compacto.
  - **Ruling:** `Ctrl+J` alterna o painel só enquanto o Dispatcher está nele; nas outras posições continua alternando o Agent Dock. Os rótulos mostram o atalho correto em cada estado.
- Textos novos em pt-BR, en e es. `DESIGN.md` foi atualizado.

**Validação**

- `pnpm test`: 992 testes em 137 arquivos. 14 testes novos em `IntegratedTitleBar.test.tsx`, `LayoutFlyout.test.tsx` e `DispatcherPanel.test.tsx`; dois testes do shell foram ajustados ao menu da engrenagem.
- `pnpm typecheck` e `pnpm lint` limpos. `cargo test`: 87. Clippy limpo.
- O build `pnpm tauri build` foi executado com dados, pipe e perfil WebView2 temporários e com as leituras de provedores desativadas. Verificado na tela:
  - arrastar pela barra;
  - duplo clique para maximizar e restaurar;
  - botões minimizar/maximizar/restaurar;
  - F11 entrando e saindo;
  - Win+← (Snap e Snap Assist) e Win+Z;
  - redimensionar pela borda até a largura mínima;
  - busca centrada a 1456, 728 e 640 px, sem sobreposição;
  - hover da marca sem deslocar a busca;
  - menu da engrenagem por hover e clique;
  - painel com rascunho, conversa e Ctrl+J, ida e volta ao centro;
  - fechar com edição não salva abrindo Salvar/Descartar/Cancelar.
- Capturas em [docs/qa/capturas/2026-12-09-barra-integrada](../qa/capturas/2026-12-09-barra-integrada/). O NSIS deste build não foi instalado nem extraído.

**Pendências**

- **Snap Layouts no hover do botão maximizar não aparece.** O Windows só mostra o menu para um botão nativo reconhecido como `HTMAXBUTTON`. Win+Z, Win+setas e arrastar às bordas funcionam. Solução proposta: janela nativa transparente sobre o botão com hit-test no Rust (abordagem do `tauri-plugin-decorum`), o que exige dependência ou código Win32 próprio e uma decisão do PO.
- O teclado no menu foi validado em testes de componente. No pacote, a validação foi por mouse.
- Validação visual só no tema Midnight escuro e só a 1456×819 (escala 105 %). Ainda faltam os temas claros e as resoluções 1280×720 e 1920×1080 da homologação.
- O painel inferior, na altura padrão, ainda mostra alguns pixels de rolagem na seção quando a conversa está vazia; refinar o estado vazio compacto.
- Na largura mínima com barra lateral e Agent Dock abertos, o editor some (comportamento anterior, fora deste incremento).
- **Incidente de QA:** um `open_application` da automação abriu por engano uma segunda instância do build novo, sem as variáveis de isolamento. Ela rodou cerca de 10 s sobre `%LOCALAPPDATA%\HarnessStudio`, gerando as gravações normais de inicialização (rotação de `core.token` e WAL do banco), e foi fechada pelo botão Fechar sem nenhuma outra ação. Nenhum processo ficou órfão. Se o PO notar algo na instalação, a causa provável é essa.

## Distribuição histórica do trabalho em 2026-12-09

- **Sol:** continuar pendências de estabilização já aprovadas; não assumir o desenho da nova automação por quota nem remover critérios por ruling.
- **Neon xhigh:** planejar continuidade entre harnesses, registro de plano/etapas e projeções para usuário/agente, gestão de armazenamento/memória/retenção, recomendação de modelos, custos/catálogo atualizáveis e onboarding de assinaturas. Usar os documentos consolidados em branch/worktree de documentação separada; entregar ADRs propostas, contratos, UX, testes e tarefas. Não implementar o runtime nesta sessão.
- **Revisor independente:** identidade/autorização, efeitos ambíguos, exclusividade de escrita, persistência e cancelamento. Astra/Opus podem revisar um pacote delimitado; não precisam reabrir toda a investigação.

## Publicação e comandos

O PO autorizou em 2026-12-09 o push do histórico e entregas normais por feature. Fazer commits coerentes, validar o escopo alterado, enviar a branch de trabalho ao origin existente e verificar o SHA remoto. A autorização não inclui force push, merge em `main`, tag, release nem mudança de visibilidade. Conferir o estado remoto: o commit de um documento não demonstra que seu próprio push aconteceu.

O workflow atual de CI dispara em push para `main` ou pull request para `main`; enviar somente a branch de estabilização não demonstra execução de CI no GitHub. Eventual ampliação dos gatilhos deve ser uma alteração própria, preservando os gates. O workflow de release não deve ser disparado para fazer backup do código.

```powershell
git status --short --branch
git log --oneline -8
pnpm test
pnpm typecheck
pnpm lint
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --offline --locked --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
```

Não é preciso repetir a suíte inteira para alterações só de documentação. Antes de testes com execução, usar dados/pipe/perfil temporários e leitores de fixture. As variáveis corretas incluem `HARNESS_STUDIO_DATA_DIR` e `HARNESS_STUDIO_PIPE`; não apontar o QA para a instalação do usuário.

## Direção e restrições preservadas

Três círculos de cota junto de HS, busca centralizada na janela e controles operacionais no rodapé. Contexto por sessão, cota compartilhada por conta/pool. Temas Midnight, Midnight Violet, Neon Abyss e Ice `#F3F3F3`, com pt-BR, en e es. As três posições do Dispatcher e as demais decisões vigentes constam em [DESIGN.md](../../DESIGN.md).

Conta, assinatura, capacidade e cobertura são conceitos separados. Não fixar o plano pessoal do PO, liberar Fable por nome de plano nem ativar créditos adicionais. Retomar sessão não implica cache quente. Sem keep-alive/prewarm, mudanças globais, atualização de CLIs ou probes/turnos live para testar o app sem autorização aplicável.

O esclarecimento do PO prioriza transferência Antigravity → Codex/Claude e contexto mínimo suficiente para o sucessor. Zero-Cota/Tarefas devem derivar do registro operacional comum, sem LLM oculto. O HS deve recomendar modelos homologados, distinguir estimativa de cobrança real e conduzir login oficial sem exigir conhecimento de terminal. Atualizar catálogo não concede cobertura nem atualiza a CLI. Openbot/Grok/Cursor são candidatos futuros a pesquisa, não integrações prontas.

A DP-C09 exige gestão visível de recursos por projeto/tarefa. RAM, disco, contexto e cache são distintos. Fase concluída não autoriza apagar dependências ou provas; checkpoints de espera/transferência ficam protegidos. Usar rotinas N0 e arquivo reversível antes de descarte elegível. AI Memory é auxiliar restrito, CodeGraph e Self Learning continuam nos gates experimentais originais; as skills visuais locais não são um motor de memória instalado. Nesta rodada não executar limpeza, compactação do banco ou instalação de MCPs.

Skills reais já versionadas ficam nas árvores canônicas. Junctions, configurações pessoais, binários de build e evidências em `.codex/visualizations` não entram no push do código. Recriar junctions com `tools/agent-skills/setup-links.ps1` quando necessário; preservar as skills do PO.

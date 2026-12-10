# Gate v0.1-R · Lote funcional de 2026-12-10

**Status: aberto para decisão do Product Owner.** O lote partiu de `8ad2d89` em `v0.1-r/stabilize`. O candidato empacotado contém o código de `22e9a420fd91366dca93bc77f32dbb48b633337f`.

## Integridade e autorização

| Bloco | Resultado | Limites que permanecem |
|---|---|---|
| A · Filesystem | Uma recriação antes publicava na pasta antiga se um alias interno mudasse de destino após sincronizar o temporário. A fixture reproduziu sucesso indevido em NTFS. A criação agora resolve a raiz e o caminho relativo novamente, detecta a divergência, devolve `E_CONFLICT` e deixa as duas pastas intactas. A revisão independente deu parecer favorável. | Resolução por nome mantém uma janela entre validação e operação nativa. O S-01 permite terminar I/O já admitido e recusa novas operações após revogação observada. Alterações de namespace podem deixar temporários sem limpeza. Permanecem pendentes a verificação em FAT, exFAT, SMB e Unix e a durabilidade após perda abrupta de energia. |
| B · CLI, IPC | A CLI Windows recusa formato de pipe remoto antes de ler a credencial. Arquivo de token inválido e resultado de handshake malformado falham antes das operações. Os testes locais cobrem token ausente, malformado e antigo, token atual após reinício e consultas legítimas. A revisão independente confirmou o alcance da mitigação. | A CLI ainda não autentica o servidor no handle da sessão. Um registro de geração e um transporte nativo que mantenha o handle autenticado são uma opção. Um preflight separado deixa uma corrida. A verificação do resultado de `hello` não autentica o peer. Processos com o mesmo SID continuam sujeitos ao modelo de confiança da ADR-0025. |
| E · Pré-despacho | O teste reproduziu aceite indevido na redescoberta da mesma identidade, antes de vincular evidências à nova revisão. O guard recusa até a publicação do snapshot corrente. O IPC confirma a reavaliação da política persistida, o piso de cota e a troca de workspace. | Falta fonte nativa confiável para IDs estáveis, capacidades e cobertura por alvo efetivo. A produção permanece com cobertura desconhecida. O futuro adaptador precisa revalidar seleção, consentimento, contexto e alvo imediatamente antes do lançamento. `dispatch.send` continua ausente, com cobrança adicional bloqueada no core. |

A revisão E identificou que horários inválidos podiam sobrescrever `lastValid`, que o retrocesso do relógio podia relaxar a comparação e que a omissão de uma janela podia perder o histórico. O patch valida horários com fuso, rejeita observações futuras ou regressivas, resets inválidos e chaves duplicadas, conserva histórico sem dar autoridade a janelas omitidas e impede a regressão do horário de revogação de atestados. A revisão final deu parecer favorável ao fluxo offline. [ADR-0017](../adr/0017-contrato-de-edicao-manual.md) · [ADR-0025](../adr/0025-identidade-e-autorizacao-do-ipc-local.md) · [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md)

## Candidato e verificações automatizadas

| Artefato | SHA-256 |
|---|---|
| NSIS, 5.443.667 bytes | `D446430F39593F11FB776152A96693AFEFB3E2A692DF886EB76ACBE899F2F668` |
| Executável extraído | `012E00AF66148CA162F8B0AB6E0173D2B2C1105E5124B51FD428852C81A43D98` |
| Core extraído | `45508FFF33C43A7A5676CD6A783BE9D50A762193919EF75A9768F86CE35FA660` |

Passaram 996 testes JS em 137 arquivos com quatro workers, 89 testes Rust, typecheck, lint, rustfmt e Clippy com `-D warnings`. O pacote foi construído com `pnpm --filter desktop tauri build`. O executável e o recurso `core/main.mjs` foram extraídos do NSIS e comparados com os artefatos do build. A instalação atual foi preservada.

## Matriz funcional · Bloco C

O WebDriver 158.0.4370.61 passou em **26 verificações** no executável extraído, com a opção `--native`. Os testes usam dados temporários, perfil WebView2, token e pipe próprios. O driver e a WebView2 pertenciam aos processos iniciados pela rodada. A configuração de Verify da fixture executa um comando Node determinístico, sem modelo ou rede.

| Fluxo | Resultado deste candidato |
|---|---|
| Abertura, IPC, isolamento | **Verificado.** Interface renderizada, core e ferramenta responderam, a instância concorrente preservou o endpoint e a credencial, e o cliente de ferramenta leu o cadastro com remoção recusada. CSP bloqueou script inline e carregou as fontes locais. |
| Seletor nativo | **Parcial.** Cancelamento preservou o cadastro e o projeto ativo. A automação inicial confirmou a pasta padrão em vez da fixture em um banco temporário. O caminho de confirmação automática foi removido do runner. O cadastro positivo pelo diálogo precisa ser repetido com a pasta Unicode correta no candidato. |
| Projetos, Explorer, editor e watcher | **Verificado.** Fixtures Unicode sem Git e Git com o mesmo caminho relativo. A troca preservou rascunhos e destinos de gravação separados. Conflito preservou disco e rascunho, recarga restaurou os bytes externos e criação após remoção reproduziu o buffer. O watcher observou alterações e retomou após reinício. |
| Recuperação | **Verificada.** O reinício trocou a credencial do core e recusou a anterior. A interrupção de um Node comprovadamente supervisionado pelo shell isolado levou à recuperação automática, com novo handshake e resposta. |
| Dispatcher e Zero-Cota | **Verificados.** A mesma instância do compositor preservou rascunho, histórico local e modo nas três posições. Quatro consultas Zero-Cota renderizaram as respostas de cada intenção, com leituras de provedores desativadas. |
| R.6 e R.8 | **Verificados no escopo offline.** Aplicação e simulação da política v2 no Routing Studio. O shell consultou opções e a prévia recusou o alvo padrão sem cobertura autenticada. O teste RPC cobre reavaliação da política persistida com evidência de fixture. |
| Tarefas, relatórios e Verify | **Verificados.** O runner criou uma tarefa no projeto Git, conferiu o comando da fixture no diálogo nativo e acionou OK, observou o passo passar e gerou o relatório associado à tarefa. |
| Janela, temas, fechamento | **Verificado no executável.** Maximização e restauração nativas, F11 nos dois sentidos, mudança de tema, cancelamento de fechamento mantendo rascunho, descarte mantendo o disco e relançamento com projeto restaurado. Os filhos diretos observados encerraram nos dois ciclos. A credencial anterior não serviu no relançamento, mesmo quando o encerramento do shell deixou o arquivo de token temporário no disco. |
| Ícone HS | **Verificado nos recursos PE.** Ícones HS de 32×32 extraídos e conferidos no instalador e no executável. Ainda falta observar janela, taskbar e Alt+Tab após instalação. |
| R.12, instalação limpa e atualização | **Bloqueado por ambiente.** O host usa Windows Home e não tem Windows Sandbox disponível. Nenhum desktop descartável online foi identificado. O NSIS foi extraído. Instalação, atualização, Snap em janela instalada e job `tauri-driver` permanecem abertos. Snap por hover ficou fora deste lote. |
| R.13 e Radar | **Parcial.** Benchmark offline feito abaixo. Revisão visual final em 1280×720, 1440×900 e 1920×1080 nos dois temas e cenários do Radar no pacote permanecem pendentes. A primeira cota real depende de acesso autorizado a provedores. |

A revisão independente do runner apontou que o vínculo dos listeners, a reanexação após relançamento e a identidade do processo a ser interrompido precisavam ser verificados. O runner final valida esses vínculos antes das operações e fecha o shell nos dois ciclos. O benchmark também passou a rejeitar amostras sem shell, Node e WebView2. No encerramento forçado, o benchmark age somente sobre o objeto do shell que ele lançou. A observação de órfãos vale para os processos identificados nos snapshots.

| Marco observado pelo WebDriver | ms |
|---|---:|
| Barra renderizada | 1.203 |
| Consulta local ao cadastro respondida | 1.241 |
| Conteúdo do primeiro arquivo local lido no Explorer | 1.687 |
| Watcher retomado após reinício solicitado | 1.366 |
| Core disponível após interrupção controlada | 1.699 |

## Medições · Bloco D

KobzBook4, Windows 11 Home Single Language build 26300, Intel Core 5 120U, 15,69 GiB de RAM visível, Node 24.14.0 e WebView2 158.0.4370.61. Três rodadas com 60 s de espera por processo. A RAM da árvore inclui o shell, o core Node, WebView2 e seus filhos observados.

| Rodada | Primeira janela (ms) | Working set (MiB) | Memória privada (MiB) |
|---|---:|---:|---:|
| 1 | 48,3 | 499,32 | 239,31 |
| 2 | 46,9 | 499,00 | 237,22 |
| 3 | 31,0 | 496,14 | 233,94 |
| **Mediana** | **46,9** | **499,00** | **237,22** |

Nas três rodadas o shell saiu normalmente e nenhum processo observado permaneceu aberto. O relatório registra os PIDs monitorados, o tamanho do instalador e os hashes do instalador, shell e core. Cada rodada deixou zero marcadores `first-useful-data` com leituras desativadas. A primeira cota real segue sem amostra, e a meta de RAM privada permanece para decisão do PO. As medianas são específicas deste host e método. Nas rodadas anteriores, o benchmark esperava um marcador de cota que não podia ocorrer offline, o que também alterava o momento em que a memória era amostrada.

## Método de reprodução

1. Gerar o NSIS do commit de código, identificar o SHA-256 e conferir o executável e o core no diretório de teste. Usar Windows descartável para a rodada de instalação.
2. Rodar `node tools/e2e/release-webdriver.mjs <executável do pacote> <msedgedriver.exe> --native` em desktop interativo para incluir cancelamento nativo e Verify. O runner prepara as fixtures, banco, token, pipe e perfil WebView2 exclusivos e desativa leituras de provedores. O relatório JSON identifica o binário, os fluxos verificados e a versão de WebView2. Usar WebDriver com a versão correspondente à WebView2. [Automação do botão da caixa de confirmação](https://learn.microsoft.com/windows/win32/controls/tdm-click-button)
3. Rodar `./tools/bench/measure.ps1 -Runs 3 -IdleSeconds 60 -InstallerPath <NSIS> -AppExePath <executável do pacote> -OutJson <relatório>`. Cada execução parte de um processo, diretório de dados e perfil WebView2 novos. O Windows permanece com seus caches de sistema. O script observa a janela nativa, amostra a árvore de processos após 60 s e tenta encerrar normalmente antes de recorrer ao encerramento do shell de teste. Uma amostra válida de RAM inclui shell, Node e WebView2. O JSON distingue fechamento normal, término forçado e processos ainda presentes.

O instante da primeira janela nativa mede a criação da janela. Os tempos WebDriver são limites superiores observados, que incluem o polling e a automação. A interface renderizada, o core respondendo, a primeira leitura local pelo Explorer e a primeira cota de provedor são marcos distintos. O tamanho do NSIS é conhecido. O custo do download do bootstrapper depende de uma instalação nova e ainda não foi medido.

## Decisões pendentes

1. Executar instalação e atualização em um Windows descartável, repetir a seleção Unicode nativa e fechar os critérios de ícones, Snap e matriz visual. [Windows Sandbox e edições compatíveis](https://learn.microsoft.com/windows/security/application-security/application-isolation/windows-sandbox/)
2. Decidir a arquitetura da CLI para autenticar o processo servidor. A proposta de transporte Win32 precisa de um contrato de distribuição e de testes com a conexão e a geração efetivamente verificadas.
3. Deliberar sobre a meta de RAM e sobre como medir a primeira cota autorizada. Integrar uma fonte de conta, workspace e evidências nativas confiáveis antes de considerar despacho real.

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

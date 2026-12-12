# Auditoria funcional do Harness Studio · 12 de dezembro de 2026

> Este relatório registra o primeiro candidato do dia. O [refinamento posterior](Direto-nativo-2026-12-12.md) inclui o ensaio com os três provedores reais e identifica o instalador mais recente.

**Candidato de validação para Windows x64. O gate v0.1-R continua aberto.** Na branch `v0.1-r/stabilize`, a implementação parte de `89ff282` e corresponde ao commit [3e2c2b5](https://github.com/kobzc/Harness-Studio/commit/3e2c2b547427bd837975add53713072c8df18159). Os commits seguintes de QA e documentação não alteram os binários.

No aplicativo empacotado, a conversa percorreu um plano local, uma Spec, uma edição de código e um teste, com continuidade após a revogação das permissões da pasta. O App Server do Codex foi simulado. O desktop, o core, o sistema de arquivos, os diálogos de aprovação e o processo de teste foram reais. **Nenhum prompt foi enviado aos provedores nesta auditoria.**

## Como reproduzir a experiência

1. Abra a pasta desejada e escolha **Direto**. Selecione o harness, o modelo e o esforço oferecidos pela conexão. Para conversar sem projeto, use **Conversar** na tela inicial.
2. Em **Ler a pasta**, peça a leitura de um plano salvo no disco. A pasta pode estar sem Git e conter arquivos sem commit. O Direto dispensa tarefa, Spec, política de roteamento e configuração de economia.
3. Use **Aprovar cada edição** para revisar o destino e o conteúdo da Spec e do código. **Editar a pasta** concede escrita à conversa. Permitir comandos é uma decisão separada por envio. Confira o projeto e cada comando no diálogo do Windows.
4. Em **Sessões** ou no **Agent Dock**, use **Retomar conversa**. **Revogar acesso** encerra o acesso à pasta e interrompe o turno ativo. O histórico que já existe permanece na conversa.

## Achados e correções

| Área | Problema observado | Mudança e limite |
| --- | --- | --- |
| Identidade e modelos | A seleção restrita ao perfil do roteamento ocultava opções da assinatura. | O Direto cruza identidade, versão, opções da conta, cobertura do plano e nível de serviço. O alvo exato é conferido de novo antes do envio. A atualização da conexão alcança os seletores e o login do Antigravity abre o fluxo oficial. |
| Conversa | O limite global do histórico prejudicava consultas antigas. Respostas vazias e interrupções eram difíceis de distinguir. | Índice de conversas separado, páginas de 30 turnos por conversa, limite de tamanho por resposta, acompanhamento do streaming e preservação do texto parcial. O usuário pode rolar para trás, retomar ou iniciar outra conversa. Há estados próprios para ausência de resposta e inatividade. |
| Pasta e edição | O rótulo “Sem arquivos” escondia a leitura disponível. Mensagens de texto com muitos caracteres multibyte podiam exceder o limite de transporte. | “Ler a pasta”, árvore do Explorer quando Git está indisponível, páginas de texto e transporte ajustado. A ponte confere o caminho, a concessão e a revisão do arquivo novamente após a aprovação. O diálogo nativo mostra uma prévia e o HS exibe a proposta. |
| Execução | Não havia fluxo para o agente solicitar testes no projeto. No ensaio empacotado, a conversão de caminhos do Windows em JSON impedia a aprovação. | O HS passou a mostrar o caminho original, o comando e o executável no pedido. Cada execução exige confirmação. Há 19 opções de teste, compilação e verificação, com limite de três minutos. O terminal interativo continua manual. |
| Antigravity | O ACP podia terminar sem resposta, perder eventos de ferramenta com conteúdo em lista ou cancelar o turno ao negar uma operação. | O cliente trata as listas, negocia o modo de edição, reconfirma a configuração, prefere recusar só a operação e integra leitura e escrita ACP às proteções da ponte. O HS identifica término sem texto. Ainda falta comprovar que a CLI real completa o cenário anterior. |
| Zero-Cota | Perguntas sobre arquivos de nome específico, modelos, conexão e permissões exigiam procurar dados em outras telas. | Consulta local dos dados disponíveis, leitura de documentos entre aspas e continuação por páginas. A busca de documentos é limitada a 30 diretórios e a até 2.000 entradas por diretório. A resposta depende das fontes locais. |
| Estabilidade | Testes dependiam de janelas curtas de espera e da liberação instantânea de arquivos pelo Windows. | Espera específica para o teste de dois turnos, novas tentativas na limpeza temporária e verificação do texto renderizado após a interrupção. O ensaio de escrita diferencia a proposta, o consentimento e o resultado no disco. |

O [diagrama de permissões](../architecture/permissoes-direto-zero-cota.html) e a [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md) detalham as fronteiras entre o desktop, o core, os harnesses e a pasta.

## Evidência do cenário de aceite

A execução `AXvPlc` usou o WebView2 empacotado, um perfil descartável e uma pasta Unicode sem Git. O [registro das verificações](capturas/2026-12-12-direto/verificacoes.json) reúne os resultados de três execuções e omite os caminhos de perfil e os identificadores de projeto.

| Etapa | Evidência verificada |
| --- | --- |
| Localizar e discutir | O Zero-Cota encontrou o plano. A primeira mensagem no Direto leu duas páginas, identificou a referência aleatória após 25 mil caracteres e explicou o pedido. As ferramentas de escrita e execução estavam ausentes. |
| Criar e implementar | Na segunda mensagem, a mesma conversa pediu duas aprovações. O desktop criou `SPEC-HS-QA-codex.md` com a referência e o critério AC-1. Após ler a versão existente de `somar.cjs`, trocou a subtração pela soma. [Captura da proposta](capturas/2026-12-12-direto/direct-code.png) |
| Testar | A terceira aprovação autorizou `node --test` no projeto. O teste conferiu a referência da Spec e o resultado de `somar(2, 3)`. O processo retornou código 0. A comparação confirmou que o plano original ficou intacto. |
| Continuar e interromper | Após revogar o acesso e alternar entre Zero-Cota e Direto, a terceira mensagem usou a mesma sessão sem ponte da pasta. O core persistiu a interrupção. O Dispatcher e o Agent Dock exibiram a resposta parcial e o estado final. [Captura da conversa](capturas/2026-12-12-direto/direct-interrupted.png) |

## Validação técnica

| Verificação | Resultado |
| --- | --- |
| `pnpm test` | 1.075 de 1.075 testes em 156 arquivos, em execuções completas consecutivas. Inclui aprovação, gravação Unicode e revogação para os três perfis com transportes simulados. |
| `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked` | 93 de 93 testes Rust. |
| `pnpm typecheck`, `pnpm lint`, `cargo fmt --check` no projeto Rust e `git diff --check` | Aprovados. |
| Archify | Validação, geração, verificação do artefato e navegador aprovados. O diagrama está em português e os controles do visualizador em inglês. |
| Desktop amplo `3MGv8J` | 50 verificações com leituras de provedores desativadas. Cobriu Explorer, conflitos de arquivo, reinício após falha, troca de projeto, Dispatcher, permissões, terminal, planejamento, Routing Studio, Radar, execução simulada, transferência, Verify e restauração de relatórios. |
| Matriz visual | 30 capturas em temas claro e escuro a 1280 × 720, 1440 × 900 e 1920 × 1080. Sem transbordamento do documento nas seis combinações medidas. |
| Migração `9lPCSH` | Quatro verificações. Um perfil descartável do pacote anterior preservou o projeto e o plano sem Git. A tela inicial ofereceu os três perfis autenticados. A ponte recusou um consentimento inválido. |
| CLIs instaladas | Codex 0.173.0, Claude Code 2.1.334 e Antigravity 1.5.29. O ensaio ACP real permitiu somente inicialização, abertura de sessão e configuração, com bloqueio de `session/prompt`. A sessão listou a ponte MCP HTTP e negociou `gemini-4-hydrogen/low` em modo `default`. |

O ambiente usou Node 24.14.0, pnpm 12.26.0 e WebView2 158.0.4370.61. Em uma amostra da rodada ampla, o Explorer ficou legível em até 3.296 ms e o core voltou a responder após falha em até 3.000 ms. São limites observados por sondagem nessa execução. Não representam percentis de desempenho.

Para repetir os ensaios do desktop, use a carga extraída com todos os arquivos auxiliares e o Edge WebDriver correspondente. O segundo comando abaixo requer que `HARNESS_STUDIO_UPGRADE_FROM_EXECUTABLE` aponte para a carga anterior extraída. As opções abaixo não enviam mensagens aos provedores reais.

```powershell
node tools/e2e/release-webdriver.mjs $app $driver --direct-fixture
node tools/e2e/release-webdriver.mjs $app $driver --setup-upgrade
node tools/e2e/release-webdriver.mjs $app $driver --native --matrix --radar --fixture-runs --operations --intelligence --planned
```

## Cota e permissões

O limite de ensaios reais desta rodada foi **zero**. O incidente anterior de excesso de tentativas permanece no histórico. O [controle de QA](../../tools/e2e/live-budget.mjs) usa o SQLite em `%LOCALAPPDATA%\HarnessStudio-QA\live-turns.sqlite`, fora dos perfis descartáveis. O WebDriver reserva cada tentativa real em uma transação antes de clicar em enviar. Erro, interrupção ou reinício não devolvem a reserva.

Uma autorização específica do PO deve identificar o lote, a validade, o limite total e os tetos de cada provedor. O executor usa esses dados em `HS_QA_AUTHORIZATION` nos campos `id`, `expiresAt`, `total` e `limits`. O mesmo ID acompanha todos os cenários e reensaios. Alterações nos limites do mesmo lote, validade vencida e esgotamento bloqueiam a tentativa. A contagem vale para esse executor WebDriver na máquina. A emissão do identificador continua sob controle humano. Não há um contador global de uso das CLIs fora do executor.

O piso de cota de 15%, os bloqueios de divergência de alvo e as declarações financeiras continuam vigentes. O Antigravity exige atestação atual da mesma conta e de créditos zerados. Scripts autorizados pelo usuário podem acessar a rede e gravar fora da pasta com seus privilégios. O [catálogo de comandos](../../packages/core/src/bridge/project-command.ts) restringe as invocações, sem isolar o código dos scripts de projeto.

## Pacote e limites de homologação

O comando `pnpm --filter desktop tauri build --bundles nsis` gerou o instalador de **6.189.808 bytes**. A versão permaneceu em 0.1.0. O empacotamento emitiu avisos de tamanho de blocos JavaScript e de identificador de pacote para macOS. O Node avisou que SQLite é experimental.

| Artefato | SHA-256 |
| --- | --- |
| NSIS x64 atual | `3be4f830c9af73fa478032227bcf8aba8d0340075dce3622dd3365eb698f33ac` |
| Desktop extraído | `986a74d224dd142fc0dd1b41f1ab52c5c319264268982dfac5cacb41ec930c03` |
| Core extraído | `48f87f51cf7535c80de3dab6e059e334b88b50905302c5ec0bfbb389760c65cf` |
| NSIS anterior usado como origem da migração | `9a9a231ce944f65e7bb4f7edef5d678f278a7a756d3e8283f6afec3922485181` |

- **Provedores reais.** A discussão, a geração de código e a gravação por cada CLI autenticada ainda requerem autorização de cota. A negociação ACP não comprova uma resposta real do Antigravity. As falhas anteriores de escrita e resposta permanecem abertas para homologação.
- **Paridade nativa.** O HS integra ferramentas delimitadas. Pedidos fora desse escopo continuam recusados. O Claude Code expõe apenas o par verificado `claude-sonnet-5-5/low`. A conta não forneceu uma enumeração dos demais pares. O contexto de arquivos corresponde ao conteúdo salvo e respeita as restrições de caminho, formato e tamanho.
- **Instalação.** O desktop testado saiu do NSIS. A instalação, a atualização entre versões e a desinstalação exigem a [rodada de Windows descartável](homologacao-nsis-windows.md). A instalação e os projetos originais do PO foram preservados.

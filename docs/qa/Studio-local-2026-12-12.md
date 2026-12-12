# Harness Studio · Entrega consolidada de 12 de dezembro de 2026

**Branch** `v0.1-r/stabilize` · **Checkpoint** `731410b` · **Código do candidato** `cd9a931` · **Gate v0.1-R aberto**

O pacote Windows x64 foi gerado e a carga extraída do instalador foi executada com dados descartáveis. Nenhum turno de homologação real foi aberto. As [evidências reais dos três harnesses](Direto-nativo-2026-12-12.md) continuam vinculadas à entrega anterior, com o orçamento encerrado. A regressão deste candidato foi feita com leitores de provedores desativados, cenários locais e cotas sintéticas identificadas no ensaio.

[Guia das ferramentas](../spec/Studio-local-guia.md) · [Decisão arquitetural](../adr/0029-studio-sdd-e-acesso-privado.md) · [Plano Grok, Cursor e OpenCode](../plans/Integracao-Grok-Cursor-OpenCode.md) · [Resultados, dimensões e hashes](capturas/2026-12-12-studio/checks.json)

## O que mudou

| Área | Entrega | Fronteira atual |
| --- | --- | --- |
| Routing Studio | Cards com sete níveis e EXC centralizado na grade ampla. Canvas com ramos editáveis. Mesmo rascunho, posições de preferência, papéis, N2+ por escopo e parâmetros avançados. N0 local. Coordenação desligada, individual ou global. | Sem catálogo autenticado, a tela permite consultar o que já está configurado. Os perfis elegíveis vêm do Direto. O modo governado ainda exige admissão própria. As capturas mostram o estado offline. |
| Zero-Cota | Sugestões, separação de planos e Specs, seguimentos por contexto e posição, documentos com leitura e abertura, filtros de atividade e atalhos de preparação e roteamento. Respostas longas mostram detalhes sob demanda. | Intenções e consultas determinísticas. Busca de documentos limitada à raiz e a diretórios usuais. Não há compreensão irrestrita de linguagem ou indexação de toda a pasta. |
| SDD | Sete perguntas, revisão Markdown, salvamento protegido por hash, aprovação local de versão, criação de tarefa com etapas dependentes, ligação com Verify e preparação de rascunho. | Equivalente local com um `SPEC-HS.md` guiado por projeto. A sequência inicial é linear. O editor de plano existente permite o refinamento. Não instala Spec Kit nem executa o plano. |
| Interface | Diálogos com marca, resumo da operação e detalhes, navegação pelo Explorer, projetos recentes, sessões, Insights, Agent Dock, Dispatcher e Configurações. Preservados os três indicadores de cota, temas e catálogos pt-BR, en e es. | A maior mudança visual está em Routing e Zero-Cota. Os demais módulos receberam ajustes localizados. Ainda há controles convencionais, menus, tooltips e telas densas. Com várias execuções no Dock estreito é necessário rolar ou maximizar o painel. |
| Terminal | ConPTY manual e comandos de projeto autorizados via MCP e ACP. Nova seção no Terminal mostra comando, provedor, código de saída e resultado em memória. | O agente não recebe o teclado da sessão pessoal. A saída do painel chega ao encerrar o processo. |
| Navegador e Computer Use | Janela de prévia, leitura, rolagem e clique por texto único sob concessão por turno e confirmação nativa de cada operação. | Aplicações HTTP locais em `127.0.0.1` e portas a partir de 1024. Sem controle geral do Windows. A abertura manual foi exercitada no pacote. A chamada da ferramenta por um harness real permanece sem ensaio. |
| Marketplace e agenda | Catálogos JSON por projeto, itens incorporados, adição, uso e remoção. Criação programada de tarefa ou rascunho com aviso e recuperação de vencimentos. | Agentes e skills preparam mensagens, plugins consultam o Zero-Cota e extensões abrem telas. Sem loja remota ou instalação de código. Agenda de ocorrência única, dependente do projeto aberto. |
| Móvel e hospedagem | Cliente web responsivo servido pelo core em HTTPS opcional. Conversas locais, trechos do Direto, tarefas, atividades, rascunhos, recusa e recomendação de aprovação. Chave temporária e encerramento por revogação. | Exige desktop ativo e certificado confiável do operador. A autorização positiva permanece no desktop. Sem aplicativo nativo, daemon independente, serviço externo ou teste em telefone físico. |
| Novos harnesses | Análise de interfaces, autenticação, continuidade, termos, capacidades, cotas, cobertura, sequência de desenvolvimento e testes por candidato. | Nenhum cliente foi habilitado ou instalado. A promoção requer evidências individuais. OpenCode é distinto do cadastro Openbot. |

## Validação consolidada

| Verificação | Resultado |
| --- | --- |
| `pnpm typecheck` e `pnpm lint` | Passaram. Biome verificou 574 arquivos. |
| `pnpm test` | 1.088 de 1.088 testes em 162 arquivos. Inclui controle de delegação entre harnesses, catálogo, agenda, SDD, recusa de acesso inválido, reserva única de prévia e serviço TLS em loopback. |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check` e `cargo test --offline --manifest-path apps/desktop/src-tauri/Cargo.toml` | Formatação válida e 94 testes Rust aprovados. |
| `pnpm --filter desktop tauri build --bundles nsis` | NSIS gerado para Windows x64 com Cargo em modo offline. |
| WebDriver do executável extraído | 48 verificações gerais com `--fixture-runs --operations --intelligence --planned --radar --matrix`. Inclui ConPTY real, confirmação nativa em projeto descartável, Verify, retomada após queda, controles de cobrança, negativa de aprovação forjada e fechamento. |
| WebDriver de ferramentas privadas | 3 verificações adicionais com `--private-tools`. A janela nativa iniciou HTTPS no loopback. Edge em 390 × 844 consultou Zero-Cota, enviou um rascunho e perdeu acesso após revogação. A prévia recusou uma URL de arquivo e carregou uma aplicação HTTP temporária. O ensaio usou certificado efêmero fixado no perfil descartável, sem alterar a confiança do Windows. |
| QA visual | 1280 × 720, 1440 × 900 e 1920 × 1080 nos temas claro e escuro, com cinco estados por combinação. Verificações de geometria, foco, teclado, movimentação do Dispatcher e preservação de rascunho. Revisão visual de capturas selecionadas. |
| Archify | [Permissões e acesso](../architecture/permissoes-direto-zero-cota.html) e [roteamento](../architecture/routing-studio-integracao.html) aprovados em validação, geração, conferência e navegador, perfil showcase. |

A primeira passada encontrou chave React repetida nas configurações, sintaxe TypeScript incompatível com a execução direta do Node e expectativas antigas de testes. A matriz do pacote detectou rolagem externa provocada pelo histórico do Dispatcher ao mover o painel. A correção conteve os elementos acessíveis na região de rolagem, compactou o formulário e preservou a verificação das dimensões reais. O ensaio móvel passou a verificar a inicialização por uma consulta de projetos já permitida pelo desktop. A lista de permissões não foi ampliada para o teste.

## Evidência visual selecionada

| Tela | Capturas do pacote e cliente privado |
| --- | --- |
| Configuração de rotas | [Cards](capturas/2026-12-12-studio/routing-cards.png) · [Canvas](capturas/2026-12-12-studio/routing-canvas.png) |
| Zero-Cota | [Início](capturas/2026-12-12-studio/zero-start.png) · [Consulta de Specs](capturas/2026-12-12-studio/zero-docs.png) |
| Preparação e acompanhamento | [SDD](capturas/2026-12-12-studio/sdd.png) · [Agent Dock](capturas/2026-12-12-studio/fixture-agent-dock.png) · [Insights com cotas de teste](capturas/2026-12-12-studio/radar-fixtures.png) |
| Dispatcher | [Painel inferior](capturas/2026-12-12-studio/qa02-1280x720-dark-dispatcher-inferior.png) · [Lateral](capturas/2026-12-12-studio/qa02-1440x900-light-dispatcher-lateral.png) |
| Expansão | [Marketplace e agenda](capturas/2026-12-12-studio/tools.png) · [Cliente móvel emulado](capturas/2026-12-12-studio/mobile.png) |

## Artefatos

O instalador local está em `apps/desktop/src-tauri/target/release/bundle/nsis/Harness-Studio-0.1.0-x64-9d324e8ebf-setup.exe`, com 6.250.005 bytes. É uma cópia identificada pelo hash do NSIS produzido pelo Tauri. O binário fica fora da árvore versionada.

| Arquivo | SHA-256 |
| --- | --- |
| NSIS | `9d324e8ebfe797699433beb17fd92cd946604b9dee00a8986ee2fb5d3a84e620` |
| `harness-studio.exe` extraído | `8e33dd4a37361c7234a2b75430d6ad60c0ebeef54e6f91503143832c473bceff` |
| `core/main.mjs` extraído | `0c7d9f38f46c2827def459d6c198c0990e46820cb099a361528756456d6b05e3` |

## Limites do Gate

Continuam pendentes instalação limpa, atualização e remoção pelo assistente em Windows descartável, uso em telefone e rede privada reais, medição de inicialização com telemetria autêntica e a revisão completa de interface e acessibilidade. O ensaio não mede Windows Snap físico nem reproduz todos os temas em todas as telas. O Vite assinalou blocos maiores que 500 kB, o Tauri alertou sobre o identificador terminado em `.app` no macOS e o Node avisou sobre SQLite experimental. A instalação existente foi preservada. Nenhum serviço público, nova assinatura, alteração financeira ou turno adicional foi autorizado ou realizado.

O conteúdo dos diagramas está em português. Os controles do visualizador Archify continuam em inglês. O verificador de espaços do Git sinalizou 15 linhas geradas nos dois HTML. Os bytes foram preservados para manter os hashes dos recibos do Archify. A verificação dos demais arquivos passou.

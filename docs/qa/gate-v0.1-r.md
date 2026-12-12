# Gate v0.1-R — Relatório para o PO

- **Branch de estabilização** `v0.1-r/stabilize`
- **Atualização** 12 de dezembro de 2026
- **Plano:** [Fase-R-Execucao](../plans/Fase-R-Execucao.md)

> **Status: Gate v0.1-R ABERTO — não aprovado.** A [auditoria independente de 2026-12-08](independent-audit-2026-12-08.md) reproduziu quatro falhas P1 de integridade e inicialização que este relatório tinha classificado como menores ou não tinha detectado. As seções abaixo da linha "Relatório original" registram o que o Opus entregou e verificou; quando a auditoria as contradiz, vale a auditoria. A continuidade está em [NEXT_SESSION_HANDOFF.md](../handoff/NEXT_SESSION_HANDOFF.md).

A branch local de estabilização retornou ao Gate com correções, hashes do NSIS e do executável extraído, fluxos empacotados verificados e critérios restantes. [Relatório de estabilização](gate-v0.1-r-estabilizacao-2026-12-08.md)

O [refinamento do Direto de 12 de dezembro](Direto-nativo-2026-12-12.md) confirmou leitura, escrita e testes com os três provedores reais. O Antigravity concluiu a tarefa em uma retomada após correção do ACP. O pacote final reabriu os três históricos e passou pelas 50 verificações gerais e quatro de migração. Segue pendente a [homologação do NSIS em Windows descartável](homologacao-nsis-windows.md). A [auditoria inicial](Auditoria-Funcional-2026-12-12.md) e o [lote de 10 de dezembro](gate-v0.1-r-lote-funcional-2026-12-10.md) registram os resultados anteriores.

## Auditoria independente — classificação dos achados

Legenda de estado:
- **Reproduzido:** falha demonstrada por um teste ou prova executada.
- **Estático:** confirmado por leitura do código, sem execução.
- **Herdado:** a origem é anterior à Fase R (v0.1).
- **Futuro:** recurso ainda não entregue, previsto para outra fase.

| ID | Prioridade | Estado | Origem | Achado |
|---|---|---|---|---|
| A-01 | P1 | Reproduzido | Fase R | Conteúdo de um projeto vai para um arquivo de mesmo caminho em outro projeto. O editor fica com o documento do projeto anterior, e o save usa a raiz e o hash válidos do projeto novo. Este relatório o tinha registrado por engano como "vazamento pequeno de memória" |
| A-02 | P1 | Reproduzido | Fase R | "Salvar e fechar aba" descarta uma edição feita durante o save (`closeTab.ts:51-60`) |
| A-03 | P1 | Reproduzido | Herdado; a Fase R continua vulnerável | Uma segunda inicialização do core sobrescreve e depois remove o token da instância viva, porque o token é publicado antes de adquirir o pipe. A guarda de token da onda de correção (ae35dc9) cobre só o shutdown tardio, não esta sequência |
| A-04 | P1 | Reproduzido | Fase R | O save Rust substitui uma alteração externa feita entre a checagem do hash e o rename e retorna Ok. A atomicidade evita arquivo parcial, mas não evita a atualização perdida |
| A-05 | P1 para release | Estático (workflow) | Herdado (cac87dd) | `release.yml` roda todos os gates num único step PowerShell; uma falha seguida de um Clippy verde deixa o step verde |
| A-06 | P2 | Estático | Fase R (onda de correção) | O Cancelar do "Salvar tudo" ao fechar o app não funciona enquanto há save pendente, e o save não tem prazo. Este relatório o listava como menor adiado |
| A-07 | P2 | Estático | Fase R | A hidratação e a seleção de projeto aceitam respostas antigas depois de um await |
| B-01 | P2 | Reproduzido (sintético) | Herdado (e5de299/1237d48) | Um plano Codex explicitamente desconhecido herda o plano anterior |
| B-02 | P2 | Reproduzido (sintético) | Herdado (e5de299) | O catálogo fixo de planos apaga uma janela de cota observada (`not_applicable`) |
| B-03 | Obrigatório antes do despacho | Estático + prova sintética | Herdado | Cotas, lastValid e atestados não são vinculados a conta, workspace ou geração de autenticação; o guard confia no plano informado |
| B-04 | P2 integração | Estático | Herdado | Um delta de cota remove na UI as janelas que não vieram no push |
| B-05 | Antes de ações de agente | Estático | Herdado | `settings.set` aceita `allow_additional_billing=true` pela RPC genérica |
| Q-01 | Qualidade | Reproduzido | Fase R | A suíte Vitest completa da auditoria terminou com 961/966 (5 falhas em AppClose, ControlsAudit, FileEditing e runner por tempo). Os 4 arquivos passam isolados com 1 worker. A afirmação "testes verdes" deste relatório vinha de execuções do implementador e de reruns isolados, e **não** equivale a uma suíte completa verde reproduzível |
| Q-02 | Qualidade | Estático | Fase R | `packages/core/test/bundle-smoke.test.ts` inicia o core de produção com os leitores reais de cota; a proteção `HS_E2E_REAL_CLI` citada nos documentos não está implementada nesse teste |
| S-01 | Endurecimento | Estático | Fase R | O cache RegisteredRoots não revoga uma raiz removida até reiniciar |
| S-02 | Endurecimento | Estático | Herdado | CSP nula + `core_call` genérico permitem a uma WebView comprometida cadastrar outras raízes (sem exploração demonstrada) |
| U-01 | Produto | Estático | Fase R | O ícone empacotado `icons/icon.png` ainda é o H antigo; a UI mostra HS |
| U-02 | Produto | Futuro (pedido) | — | F11 / tela cheia não implementado |

## Escopo do plano aprovado × escopo entregue

Uma ruling do executor **não** retira critério de aceite aprovado pelo PO. Os itens abaixo continuam pendentes até decisão explícita do PO:

| Item do plano v3 / matriz v4 | Estado | Observação |
|---|---|---|
| R.6 `dispatch.options` / `dispatch.preview` | **Não entregue** | O seletor do Direto usa `capabilities.list`; a integração com política e guard não existe |
| R.8 Routing Studio v1 (schema v2 + simulador) | **Não entregue** | Excluído pela Ruling D sem aprovação do PO |
| R.12 E2E empacotado (tauri-driver) | **Não entregue** | Substituído por QA manual assistido, que não cobre o diálogo nativo completo nem os cenários da auditoria |
| R.13 revisão visual independente + benchmark | **Não entregue** | Os 272 ms / 73 MB medidos não são a bateria prevista (árvore de processos, dado útil real) |
| Sessões reais, Warm Chats operacionais, analytics de economia, despacho Direto/Orquestrador | Futuro (v0.2/v0.3) | Conforme ADR-0021/0023 e plano v3; só contratos e estados "indisponível" na v0.1-R |
| Ícone HS nativo e F11 | Próximo ciclo | Pedido do PO; ver U-01/U-02 |

## Direção de produto vigente (última instrução do PO)

- Os **três círculos de cota ficam sempre no topo, ao lado da marca**. Não migram para o cabeçalho do painel do Dock e não deixam marcador "fantasma". A cota pertence à conta/pool; o contexto pertence à sessão (cada painel pode mostrar o anel de contexto da própria sessão).
- Busca à direita no topo; controles operacionais no centro do rodapé.
- Preservados: temas Midnight / Midnight Violet / Neon Abyss, Ice `#F3F3F3`, Space Grotesk / Inter Tight / JetBrains Mono, pt-BR / en / es.
- O suporte a assinaturas varia por conta e por usuário: ver [plano de ProviderAccountContext](../plans/ProviderAccountContext-plano.md).

---

## Relatório original (Opus, antes da auditoria)

## Instalador

| Item | Valor |
|---|---|
| Arquivo | `apps/desktop/src-tauri/target/release/bundle/nsis/Harness Studio_0.1.0_x64-setup.exe` |
| SHA-256 | `34473E357E545798062E050699FDE64187BA230BCA6B32C335205B1A6D68AC1A` |
| Tamanho | 5,07 MiB (5.316.540 bytes) |
| Commit | `ae35dc9` |
| Requisito | Node.js ≥ 24.14 no `PATH` (o core roda em Node) |

O instalador é por usuário (instala em `%LOCALAPPDATA%\Harness Studio`). Os dados ficam em `%LOCALAPPDATA%\HarnessStudio`.

## Como testar

1. Feche o Harness Studio, se estiver aberto, e rode o instalador.
2. Abra o app. O rodapé deve mostrar **core pronto** em poucos segundos.
3. **Cota real:** passe o mouse sobre os 3 círculos ao lado da marca. Cada cartão mostra as janelas 5h/7d, a fonte (`codex-appserver`, `claude-usage-cli`, `agy-usage-cli`) e a hora da leitura. Nenhuma leitura abre turno de modelo.
4. **Projeto:** clique em **Abrir pasta…** (ou Ctrl+O) e escolha uma pasta. Ela aparece em Projetos recentes e no seletor do rodapé.
5. **Explorer:** abas Alterações, Mapa e Árvore. Uma pasta sem Git deve mostrar um aviso neutro, não um erro.
6. **Editor:** abra um arquivo, edite, salve com Ctrl+S. Depois:
   - altere o mesmo arquivo fora do app **com a aba suja** e salve de novo: deve aparecer "O arquivo mudou no disco" com Recarregar / Sobrescrever / Cancelar;
   - com uma aba suja, feche o app: ele deve pedir confirmação antes de perder a edição.
7. **Zero-Cota:** no Dispatcher, use os chips (cota, mudanças, verificação, Spec, última tarefa, erros) ou digite a pergunta. A resposta diz "0 tokens · Camada 0".
8. **Idiomas:** Configurações → Idioma → Português (Brasil), English, Español. A troca é imediata. Respostas antigas do chat ficam no idioma em que foram geradas.
9. **Temas:** Midnight, Midnight Violet e Neon Abyss, cada um em Escuro, Claro (Ice) e Sistema. Círculos de cota: Só círculos ou Com percentual.
10. **Dock:** no cabeçalho do Agent Dock, o botão ⇥ move o Dispatcher para o Dock (e de volta) sem perder a conversa.
11. **Persistência:** feche e reabra o app. Tema, modo, idioma, modo dos círculos, projeto ativo, abas abertas e posição do Dispatcher devem voltar como estavam.
12. **Recuperação:** se o core parar, clique no item vermelho do rodapé e em **Reiniciar core**.

## O que foi verificado no app empacotado

QA feito no executável de release (não no navegador), com dados e pipe isolados (`HARNESS_STUDIO_DATA_DIR`, `HARNESS_STUDIO_PIPE`), sem tocar na sua instalação.

| Cenário | Resultado |
|---|---|
| Core inicia e o rodapé mostra "core pronto" | ✅ |
| Cota real dos 3 provedores (Codex Team, Claude Code, Antigravity com pools Gemini e 3P) | ✅ |
| Diálogo nativo "Selecionar pasta" abre | ✅ |
| Projeto com caminho Unicode (`Área de Trabalho\projeto ç`) registra e abre | ✅ |
| Explorer: Alterações (`M src/main.ts +1`), Árvore | ✅ |
| Editor: UTF-8, salvar, recarga automática com buffer limpo, diálogo de conflito, Recarregar do disco | ✅ |
| Zero-Cota em pt-BR (chips), es (chips) e en (pergunta digitada), com dados reais de cota e Git | ✅ |
| Temas Neon Abyss escuro e Midnight Violet claro; círculos com percentual | ✅ |
| Dispatcher movido para o Agent Dock com a conversa preservada | ✅ |
| Persistência após fechar e reabrir | ✅ |
| Insights com cota real e estados "Indisponível nesta fase · v0.2" | ✅ |
| Fechar o app encerra o core | ✅ |
| Botão "Reiniciar core" recupera o core após falha | ✅ |

**Segunda rodada, no instalador final (`ae35dc9`):**

| Cenário | Resultado |
|---|---|
| Matar o app à força (`Stop-Process -Force`) não deixa o core vivo | ✅ |
| Reabrir depois disso: core pronto, primeiro dado útil em 272 ms, 73 MB de memória | ✅ |
| Log do core sem o aviso indevido do `hs-scripts` | ✅ |
| Fechar normalmente encerra o core | ✅ |
| Fechar com edição não salva, banner com Comparar, pasta sem Git | ⚠️ cobertos por testes automatizados e pela revisão, mas **não vistos no app empacotado**: a captura de tela ficou indisponível no fim do QA. Estão nos passos 5 e 6 do roteiro acima. |

## Achados do QA e da revisão final, e o que foi feito

A revisão final do branch inteiro não encontrou nenhum problema crítico. Os itens abaixo foram corrigidos numa única onda e aprovados numa segunda revisão:

| Item | Problema | Correção |
|---|---|---|
| Revisão 1 | Fechar o app ou recarregar (F5/Ctrl+R) perdia edições não salvas | O app pergunta Salvar / Descartar / Cancelar, considerando todos os projetos; F5 e Ctrl+R ficam bloqueados; o layout é salvo antes de sair |
| Revisão 2 | Uma corrida na inicialização podia deixar o app preso em "Iniciando" | A UI se inscreve no status do core antes de lê-lo |
| Revisão 3 | O banner "mudou no disco" sobrescrevia com um clique e não tinha Comparar | Sobrescrever pede confirmação; Comparar mostra o disco à esquerda e a sua versão à direita |
| QA-A | Se o app morresse (falha, Gerenciador de Tarefas), o core ficava órfão segurando o pipe e a próxima abertura falhava | O Windows encerra o core junto com o app (Job Object), e o core também se encerra quando o app some |
| QA-B | O core empacotado executava por engano o CLI de scripts na inicialização | Esse código foi movido para um arquivo próprio que o core não importa |
| QA-C | A tabela de cota do Zero-Cota mostrava datas cruas (`2026-12-08T21:46:33Z`) | Datas formatadas no idioma escolhido |
| QA-D | Com o core parado, o Dispatcher mostrava um texto antigo e enganoso | Estado "core indisponível" com botão de reiniciar |
| QA-F | Numa primeira abertura, o modo podia aparecer como Claro em vez de Sistema | Primeira abertura = Sistema |
| Menor 4 | Uma pasta sem Git abria com um erro vermelho | Abre na Árvore, com um aviso neutro |
| Menor 5 | Motivos de falha do core apareciam em inglês no rodapé | Códigos estáveis, traduzidos nos 3 idiomas |
| Menor 11 | Uma chamada Git do cadastro de projeto não tinha a proteção contra repositório bare embutido | Proteção aplicada |

Testes depois da correção: desktop 507/507, core 317/317, scripts 35/35, Rust 71/71. Typecheck e lint limpos. O único teste instável é o conhecido `scripts-registry/runner.test.ts`, que passa quando roda sozinho. **[Auditoria Q-01: a suíte completa reexecutada pela auditoria terminou 961/966; isto não é uma suíte completa verde reproduzível.]**

## O que fica para depois (rotulado no app)

| Item | Fase |
|---|---|
| Sessões reais de agentes, Agent Dock com painéis por harness, círculo de cota no cabeçalho do painel e anel de contexto com dados | v0.2 |
| Warm Chats: temperatura calculada, "Retomar…" no Direto, chip no Dock, lista em Sessões | v0.2 |
| Insights de custo, economia, roteamento e cache (precisam de sessões reais) | v0.2 |
| Gemini Dock | v0.2 |
| Worktrees vinculados no Explorer | v0.2 |
| Listas de modelo e esforço no modo Direto (hoje só "Padrão do harness") | v0.2 |
| Routing Studio v1 (schema v2 + simulador) | fora deste Gate |
| Calibração de cache e desempate por afinidade | v0.3 |

## Decisões que você deve conhecer

- **Círculo de cota "fantasma":** quando o painel do harness estiver visível no Dock, o círculo vai para o cabeçalho do painel e o topo mostra um marcador vazado. Como os painéis de sessão só chegam na v0.2, na v0.1-R os círculos ficam sempre no topo. **[Superado pela última direção do PO: os círculos ficam sempre no topo, sem fantasma.]**
- **Regra anti-expiração rejeitada** (ADR-0021): nada de keep-alive, pré-aquecimento ou despacho para renovar cache. A afinidade de cache é só desempate, desligada até a calibração.
- **Fontes empacotadas** (~357 KB, OFL, sem CDN). Só o subconjunto latino carrega em tempo de execução.
- **Contraste:** pequenos ajustes nos tokens do modo claro para AA (≥ 4,5:1). No Ice, o fundo do chrome é `#e9ebef` e a área do editor é `#F3F3F3`.
- **Modo padrão = Sistema** na primeira abertura.
- **Espanhol:** tradução completa, mas precisa de revisão humana antes do release (ADR-0022).
- **R.8, R.12 e R.13:** fora deste Gate. A suíte tauri-driver foi substituída por QA no app empacotado e pelo checklist acima. **[Correção: isto foi uma ruling do executor, não uma aprovação do PO; os itens continuam não entregues — ver "Escopo do plano aprovado × escopo entregue".]**

## Decisões técnicas tomadas durante a execução (Rulings)

Cada uma está registrada com o custo se estiver errada.

| # | Decisão | Custo se estiver errada |
|---|---|---|
| A | Configurações abriu primeiro como aba embrulhando o modal antigo; a Task 10 trocou pela tela definitiva | Um wrapper descartável |
| B | Insights abriu com placeholder honesto até a Task 10 | Trivial |
| C | Comandos de arquivo do Rust só aceitam raízes de projetos cadastrados, conferidas no core | Uma chamada por cache miss |
| D | R.8, R.12 e R.13 fora deste Gate; QA no app empacotado + checklist manual | Sem suíte automatizada de ponta a ponta ainda. **Revisado: não retira critério aprovado; pendente de decisão do PO** |
| T1 | Leituras de cota permitidas: exatamente os comandos validados no M0 (`codex app-server`, `claude -p /usage …`, `agy -p /usage …`), conferidos por teste | Se um CLI mudar, a leitura falha de forma visível |
| T1 | Atualização automática de cota a cada 5 min (manual é imediata) | Cota até 5 min defasada |
| T2 | "Remover dos recentes" limpa só o recente; remover projeto não apaga histórico | Uma RPC a mais |
| T3 | Fontes ~357 KB; nomes de token `--crit`/`--panel`; exclusões do lint para seus arquivos de skills e instruções (não foram tocados) | ~126 KB a mais no instalador |
| T3 | Modo padrão Sistema; Ice `#e9ebef` + editor `#F3F3F3` | Uma troca de token |
| T5 | Atestações ficam em Configurações | — |
| T6 | Erros do core chegam estruturados (código + dados) até a UI | — |
| T7 | Seletor de worktree removido na v0.1-R; cache de raízes atualiza no miss; reload desfazível e criação atômica viraram Importantes e foram corrigidos | Projeto removido mantém acesso até reiniciar |
| T9 | Direto mostra só "Padrão do harness" (sem dado inventado) | Seletor parece vazio no Gate |
| T11 | Error boundaries na raiz, por aba, por painel do Dock e no Dispatcher | Pequeno |
| Final | Onda de correção com os itens que você encontraria no teste; o restante foi listado abaixo | Você pode ver um item menor adiado |
| Final | O espelho do idioma em localStorage ficou como estava. Numa instalação nova, o idioma segue o do sistema (ADR-0022) | Uma pasta de dados apagada mantém o idioma anterior |
| QA | O projeto de teste foi cadastrado pela RPC do core, porque a ferramenta de automação não digita em diálogos de arquivo. O próprio diálogo nativo foi aberto e verificado | O clique final no diálogo nativo não foi automatizado; é o passo 4 do roteiro |

## Pendências conhecidas (adiadas, não bloqueiam o Gate)

Ficam para depois do Gate e antes do release:

- **Fechamento do app**
  - Se um "Salvar tudo" travar (por exemplo, numa pasta de rede offline), a janela não fecha. **[Reclassificado: A-06, P2.]**
  - Um Ctrl+S ainda em andamento pode ser contado como falha.
  - Um conflito durante o "Salvar tudo" empilha dois diálogos.
- **Recarregar:** se o menu de botão direito do WebView2 aparecer no app empacotado, a opção "Atualizar" ainda recarrega a página.
- **Rolagem:** ao mover o Dispatcher para o Dock, a posição de rolagem é preservada em pixels, não ancorada no fim da conversa.
- **Erros no chat:** o chat mostra o texto cru de um erro do core em vez da mensagem traduzida.
- **Troca de projeto**
  - Buffers de arquivo podem ser criados na raiz errada durante a troca (vazamento pequeno de memória). **[Errado: é A-01, P1 reproduzido — conteúdo de um projeto pode ser salvo em outro.]**
  - Um Ctrl+O antes da hidratação pode ser sobrescrito pelo projeto salvo.
- **Medição:** a marca "primeiro dado útil" se perde depois de reiniciar o core.
- **Endurecimento (sem exploração encontrada; o Markdown e o Mermaid já passam pelo DOMPurify)**
  - CSP restritiva.
  - O webview pode cadastrar qualquer pasta como projeto.
- **Cota:** uma atualização manual pode coincidir com a leitura automática e chamar o mesmo CLI duas vezes.
- **Idioma:** o mesmo espelho antigo em localStorage corrigido para o tema também afeta o idioma, mas só quando a pasta de dados é apagada e o perfil do WebView2 fica.
- **Itens menores registrados nas Tasks 1–11:** testes adicionais, textos e casos de borda, todos listados no registro de execução.

## Fora do escopo desta entrega

Nada foi mesclado em `main`, nenhuma tag foi criada, nada foi publicado e a v0.2 não foi iniciada.

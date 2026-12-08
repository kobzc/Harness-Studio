# Gate v0.1-R — Relatório para o PO

- **Branch:** `v0.1-r/workspace` (sem merge em `main`, sem tag, nada publicado)
- **Data:** 2026-12-08
- **Plano:** [Fase-R-Execucao](../plans/Fase-R-Execucao.md)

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

Testes depois da correção: desktop 507/507, core 317/317, scripts 35/35, Rust 71/71. Typecheck e lint limpos. O único teste instável é o conhecido `scripts-registry/runner.test.ts`, que passa quando roda sozinho.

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

- **Círculo de cota "fantasma":** quando o painel do harness estiver visível no Dock, o círculo vai para o cabeçalho do painel e o topo mostra um marcador vazado. Como os painéis de sessão só chegam na v0.2, na v0.1-R os círculos ficam sempre no topo.
- **Regra anti-expiração rejeitada** (ADR-0021): nada de keep-alive, pré-aquecimento ou despacho para renovar cache. A afinidade de cache é só desempate, desligada até a calibração.
- **Fontes empacotadas** (~357 KB, OFL, sem CDN). Só o subconjunto latino carrega em tempo de execução.
- **Contraste:** pequenos ajustes nos tokens do modo claro para AA (≥ 4,5:1). No Ice, o fundo do chrome é `#e9ebef` e a área do editor é `#F3F3F3`.
- **Modo padrão = Sistema** na primeira abertura.
- **Espanhol:** tradução completa, mas precisa de revisão humana antes do release (ADR-0022).
- **R.8, R.12 e R.13:** fora deste Gate. A suíte tauri-driver foi substituída por QA no app empacotado e pelo checklist acima.

## Decisões técnicas tomadas durante a execução (Rulings)

Cada uma está registrada com o custo se estiver errada.

| # | Decisão | Custo se estiver errada |
|---|---|---|
| A | Configurações abriu primeiro como aba embrulhando o modal antigo; a Task 10 trocou pela tela definitiva | Um wrapper descartável |
| B | Insights abriu com placeholder honesto até a Task 10 | Trivial |
| C | Comandos de arquivo do Rust só aceitam raízes de projetos cadastrados, conferidas no core | Uma chamada por cache miss |
| D | R.8, R.12 e R.13 fora deste Gate; QA no app empacotado + checklist manual | Sem suíte automatizada de ponta a ponta ainda |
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
  - Se um "Salvar tudo" travar (por exemplo, numa pasta de rede offline), a janela não fecha.
  - Um Ctrl+S ainda em andamento pode ser contado como falha.
  - Um conflito durante o "Salvar tudo" empilha dois diálogos.
- **Recarregar:** se o menu de botão direito do WebView2 aparecer no app empacotado, a opção "Atualizar" ainda recarrega a página.
- **Rolagem:** ao mover o Dispatcher para o Dock, a posição de rolagem é preservada em pixels, não ancorada no fim da conversa.
- **Erros no chat:** o chat mostra o texto cru de um erro do core em vez da mensagem traduzida.
- **Troca de projeto**
  - Buffers de arquivo podem ser criados na raiz errada durante a troca (vazamento pequeno de memória).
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

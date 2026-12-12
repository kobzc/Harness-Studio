# Harness Studio — Visão de Produto e Requisitos (v4)

> **Status:** direção visual e arquitetura do workspace **aprovadas pelo PO** (Gate visual de 2026-12-07), com os ajustes da §4 · **Data:** 2026-12-07
> **Relação com documentos anteriores:** complementa e, onde indicado, substitui partes do [Relatório Mestre v3](Harness-Studio-Relatorio-Mestre-Consolidado-v3.md), que fica preservado como histórico. Princípios inegociáveis, conformidade legal, guard de cobrança, matriz N0–N3 e ressalvas do Gate M0 **continuam em vigor sem alteração**.
> **Documentos irmãos:** [Arquitetura do Workspace v4](Harness-Studio-Arquitetura-Workspace-v4.md) · [Diagnóstico v0.1](../diagnostico/v0.1-diagnostico-funcional.md) · [Plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md) · ADRs 0014–0023.
> **Revisão do PO (2026-12-08):** os três círculos de cota ficam **sempre** no topo, ao lado da marca; não migram para o Agent Dock e não há marcador vazado/fantasma. Busca à direita; controles operacionais no centro do rodapé. Ver [DESIGN.md](../../DESIGN.md) e [gate-v0.1-r.md](../qa/gate-v0.1-r.md).

## 1. Visão

O Harness Studio é uma **IDE de agentes de IA**: um workspace local em que você conversa com agentes, delega trabalho entre três assinaturas (Codex, Antigravity e Claude Code), acompanha cada sessão em tempo real e revisa o resultado no próprio código.

Ele não é um painel administrativo de páginas isoladas. A organização estrutural vem do VS Code (barra de atividades, barra lateral, área de editores com abas, painel inferior, barra de status), com identidade visual própria e centro de gravidade diferente: **a conversa e os agentes**, e não o arquivo.

### 1.1 O que muda em relação à v3

| Tema | v3 (plano v2) | v4 |
|---|---|---|
| Navegação | Menu lateral com 7 visões, uma por vez | Workspace composto: activity bar, barra lateral, editores com abas, painel inferior, Agent Dock e barra de status |
| Tela inicial | Visão Geral (radar) | **Dispatcher** |
| Dispatcher | Chat Camada 0 (v0.1); despacho na v0.2 | Compositor com 3 modos explícitos (Direto, Orquestrador, Zero-Cota) e escolha de harness, modelo e esforço na própria caixa |
| Acompanhamento | "Cockpit de Sessões" como visão separada (v0.3) | **Agent Dock** à direita com até 3 sessões simultâneas; arquitetura desde já, funcionamento na v0.2 |
| Explorer | Página somente leitura | Barra lateral + editor com abas e **edição manual pelo usuário** (contrato de escrita próprio) |
| Orquestrador | v0.3, configurado no Routing Studio | Modo do Dispatcher com plano de delegação visível. Copiloto somente leitura na v0.2; escrita e semi-autônomo na v0.3 |
| Routing Studio | Matriz por classe N0–N3 | Matriz **papel × classe** com esforço, alternativas autorizadas, orçamento, piso de cota, revisão independente, restrições de escrita e simulador de decisão |
| Tema | Classe no `<html>` sem efeito real | Tokens semânticos em toda a UI, incluindo CodeMirror e Mermaid |

### 1.2 Público e cenário de uso

- Uma pessoa desenvolvedora, no Windows 11, com até três assinaturas e sessões longas de trabalho.
- Tela de referência: **KobzBook4**, 1920×1080 físico a 125% (área útil lógica de **1536×816**), e um segundo monitor de 1600×900 lógico. Também janelas menores, até 1280×720.
- Uso diurno e noturno: os temas claro e escuro precisam ser igualmente cuidados.

## 2. Princípios de experiência

1. **Fluxo real antes de decoração.** Cada região do workspace serve a uma tarefa: conversar, delegar, acompanhar, revisar, editar ou governar.
2. **Uma fonte de verdade.** Existe um único Dispatcher, uma lista de sessões e uma política de roteamento. Mudar algo de lugar não cria cópias.
3. **Nada aparenta funcionar sem funcionar.** O que não existe nesta fase aparece rotulado como "Indisponível nesta fase · vX.Y" e não pode ser acionado.
4. **Honestidade observável.** O app mostra apenas eventos emitidos pelo adaptador e pelo core: não inventa progresso nem raciocínio interno. Ausência de dado nunca vira 0%.
5. **Nenhuma troca silenciosa.** Harness, modelo, esforço e modo só mudam por ação explícita. Uma alternativa de roteamento sempre aparece com o motivo.
6. **Leveza.** Mesmo stack (Tauri v2 + React 19 + CodeMirror 6), três famílias tipográficas empacotadas (ADR-0015) e nenhuma dependência pesada nova sem ADR.
7. **Três idiomas desde o início.** Todo texto de interface vem dos catálogos pt-BR, en e es (ADR-0022).

## 3. Requisitos

Legenda de fase: **R** = correção e reformulação v0.1 (Gate v0.1-R) · **0.2** · **0.3**. Prioridade: **M** = obrigatório · **D** = desejável.

### 3.1 Workspace (WS)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| WS-01 | Barra superior com logo HS e três círculos de cota à esquerda, busca global centralizada na janela e controles de minimizar, maximizar/restaurar e fechar à direita. O nome aparece no hover do logo sem deslocar a busca | R | M | `Ctrl+K` abre a paleta. Integrar a barra de título apenas após comprovar arraste, duplo clique, F11 reversível, acessibilidade, teclado e Snap Layouts no Windows 11 no pacote |
| WS-02 | Activity bar com Dispatcher, Explorer, Insights e cotas, Roteamento, Tarefas e Relatórios, Prompt Lab, Sessões e Configurações; clicar na atividade ativa recolhe a barra lateral | R | M | Estado ativo visível; `Ctrl+B` alterna; itens futuros mostram "Indisponível nesta fase" |
| WS-03 | Barra lateral redimensionável (200–460 px) e recolhível, com conteúdo da atividade | R | M | Largura persiste por projeto; divisor operável por teclado |
| WS-04 | Área de editores com abas: Dispatcher (fixa enquanto estiver no centro), arquivos, diffs, relatórios, Routing Studio e Radar | R | M | Trocar de aba não reinicia o conteúdo das outras; `Ctrl+W` fecha a aba (exceto a do Dispatcher) |
| WS-05 | Painel inferior com Dispatcher (quando encaixado), Verificação, Eventos do core e Terminal (v0.3, rotulado) | R | M | Expandir, recolher, redimensionar e maximizar; `Ctrl+J` alterna |
| WS-06 | Dispatcher em aba central, painel inferior horizontal ou Agent Dock à direita. A posição persiste por projeto | R | M | Teste de componente comprova a mesma instância React com rascunho, histórico, modo, estado da conversa, foco e rolagem preservados entre as posições |
| WS-07 | Agent Dock à direita, redimensionável e recolhível, com até 3 sessões visíveis | R (estrutura) / 0.2 (dados reais) | M | `Ctrl+Alt+B` alterna; abrir a 4ª sessão substitui a mais antiga visível sem encerrar nenhuma |
| WS-08 | Rodapé = **centro operacional**: projeto atual (com seletor e "Abrir pasta…"), branch/worktree, estado do core, modo do Dispatcher, sessões ativas (e quentes), posição do cursor, codificação, linguagem, Zero-Cota e alternância de tema | R | M | Valores vêm do core; sem repetir o que está no topo |
| WS-09 | Persistência de layout, dimensões, abas abertas, preferências, projeto ativo, rascunhos e sessões identificadas | R | M | Reiniciar o app restaura tudo; estados isolados por projeto |
| WS-10 | Funcionar de 1280×720 até 1920×1080 lógicos, incluindo 1440×900 | R | M | Revisão visual de QA-02 sem sobreposição nem rolagem da janela inteira |
| WS-11 | Preferência **Mostrar controles de layout na barra superior**, desligada por padrão. Desligada, a engrenagem da Activity Bar oferece flyout acima do botão para os painéis esquerdo, inferior e direito. Ligada, o grupo fica no topo | R | M | Flyout operável por hover, clique para abrir ou fixar, teclado, foco e leitor de tela. O grupo do topo mantém a busca centralizada. Uma única engrenagem, na Activity Bar. Controles fora das abas do editor |

### 3.2 Projetos (PJ)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| PJ-01 | Abrir pasta pelo seletor nativo do Windows, cadastrá-la e torná-la ativa | R | M | E2E: diálogo → `projects.add` → `projects.setActive` → Explorer lista arquivos |
| PJ-02 | Projetos recentes no seletor e na tela inicial | R | M | Ordem por último uso (migration `002` com `last_opened_at`) |
| PJ-03 | Caminhos com espaços e acentos | R | M | Teste de integração com `C:\…\Portfólio Pessoal` |
| PJ-04 | Erros claros: sem permissão, pasta inexistente, pasta já cadastrada | R | M | Mensagem diz o problema e a saída; nada é cadastrado parcialmente |
| PJ-05 | Pastas sem Git ou sem primeiro commit fornecem contexto e permitem execução | R | M | O agente lê arquivos locais. Execuções governadas usam base Git privada sem inicializar o projeto. |
| PJ-06 | Trocar de projeto isola layout, abas, rascunhos, sessões e consultas | R | M | Nenhuma resposta de um projeto aparece no outro (regressão do fix `d11bdd1`) |

### 3.3 Explorer e editor (ED)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| ED-01 | Árvore real do projeto na barra lateral, com filtro, modos Mudanças/Mapa/Árvore e selos de agente | R | M | Reaproveita `fs_list_files`, `git.status` e `groupByRole` |
| ED-02 | Editor CodeMirror com abas, realce, números de linha, busca (`Ctrl+F`), ir para linha e desfazer | R | M | Bundle do editor carregado sob demanda |
| ED-03 | Edição manual pelo usuário com salvamento explícito (`Ctrl+S`) e indicador de alteração não salva | R | M | Fechar aba ou app com alterações pede confirmação |
| ED-04 | Contrato de escrita próprio (`fs_write_file`): validação de caminho, limite de tamanho, escrita atômica e hash esperado | R | M | Testes Rust: travessia de caminho, junction, ADS, limite e conflito |
| ED-05 | Detecção de alteração externa e conflito: comparar, recarregar ou manter a minha | R | M | Salvar sobre versão alterada no disco nunca sobrescreve em silêncio |
| ED-06 | A edição manual **não** autoriza escrita por agentes; permissões separadas | R | M | O comando só existe no shell Tauri, sem método RPC equivalente no core |
| ED-07 | "Abrir no VS Code" funcional via `tauri-plugin-opener` | R | D | E2E confirma a abertura do URI |
| ED-08 | Contexto de agentes acompanha a pasta local, incluindo arquivos não rastreados e modificações sem commit | R | M | Direto, Orquestrador, delegado e sucessor leem o arquivo salvo no disco quando necessário. O Direto indica **Ler a pasta** mesmo sem anexos. [ADR-0027](../adr/0027-contexto-local-e-worktrees.md) |
| ED-09 | Permissões nativas de arquivo, terminal e ferramentas são configuráveis no HS | R | M | Codex, Claude Code e ACP exibem pedidos nativos, aprovações e revogação no Agent Dock. [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md) |

### 3.4 Dispatcher (DP)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| DP-01 | Tela inicial; boas-vindas sem projeto com "Abrir pasta…" e recentes | R | M | Primeira abertura não mostra painéis vazios sem propósito |
| DP-02 | Modos explícitos: Direto, Orquestrador e Zero-Cota; a troca nunca consome cota | R | M | Teste: trocar de modo não dispara RPC de despacho |
| DP-03 | Escolha de harness, modelo e esforço na caixa de mensagem | R | M | O Direto cruza as opções observadas na CLI autenticada com a versão aceita, o plano e o tier padrão. A admissão revalida o alvo exato. O Orquestrador aplica a política de roteamento. Bloqueios indicam a condição e a ação possível. |
| DP-04 | Nenhuma troca silenciosa de modelo ou provedor | R | M | O envio usa exatamente o modelo escolhido ou é recusado com motivo |
| DP-05 | Prévia local (0 tokens) do guard, permissão, worktree e cota antes de enviar | R (prévia) / 0.2 | M | `dispatch.preview` p95 < 100 ms |
| DP-06 | O Direto conversa com ou sem projeto e mantém a sessão no Dispatcher | R | M | Uma pasta aberta habilita leitura. **Editar a pasta** pede permissão de escrita real por conversa. Comandos são opcionais por turno e exigem confirmação por execução. A reserva é configurável e começa desligada. As proteções contra cobrança extra e cota esgotada permanecem ativas. |
| DP-07 | Modo Orquestrador: coordenador escolhido, plano de delegação com responsáveis, dependências, estados e motivos | 0.2 (copiloto, somente leitura) / 0.3 (escrita) | M | Cada delegação passa pelo core (ADR-0019) |
| DP-08 | O Zero-Cota responde com dados locais e consulta os arquivos da pasta aberta | R | M | As quatro perguntas do Gate v0.1 continuam disponíveis. Listar e ler um arquivo local no desktop consomem zero turnos. |
| DP-09 | Desativação de envio no Direto e no Orquestrador durante a revisão inicial | R | Histórico | DP-03, DP-06 e DP-07 registram os critérios vigentes de despacho. |
| DP-10 | Zero-Cota reconhece perguntas naturais sobre arquivos, planos, Specs, sessões, agentes, entregas, tarefas, configuração e bloqueios | R | M | Responde com dados locais atuais e indica indisponibilidade quando não há evidência. |

### 3.5 Agent Dock e sessões (AD)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| AD-01 | Painel por **sessão real** (id do core), não por provedor | 0.2 | M | Dois painéis do mesmo harness coexistem |
| AD-02 | Exibir harness, modelo solicitado, modelo efetivo, papel, estado, eventos, ferramentas e resultados, arquivos e diffs, aprovações, progresso verificável, consumo, cota, erros e bloqueios | 0.2 | M | Só eventos normalizados de `run.event`; modelo efetivo diferente do solicitado é destacado (ressalva #2 do Gate M0) |
| AD-03 | Redimensionar, recolher, maximizar e reorganizar (arrastar ou menu) | R (estrutura) | M | Ordem e tamanhos persistem |
| AD-04 | Fechar o painel não encerra a sessão; interromper é ação separada com confirmação | R (estrutura) / 0.2 | M | Aviso "a sessão continua" com ação "Reabrir" |
| AD-05 | Sessões além das 3 visíveis ficam numa lista, sem render simultâneo | 0.2 | M | 20 sessões abertas não renderizam 20 painéis |
| AD-06 | Lista de eventos virtualizada | 0.2 | M | 10.000 eventos com menos de 200 nós no DOM (T2.3) |
| AD-07 | Nada de janelas proprietárias via Win32; terminal PTY só na v0.3 | 0.3 | M | — |

### 3.6 Routing Studio e governança (RT)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| RT-01 | Harnesses e modelos autorizados por projeto | R | M | Desmarcar um harness o remove das opções do Dispatcher |
| RT-02 | Preferências por papel (planejamento, análise, pesquisa, implementação, testes, revisão) × classe (N1–N3), com modelo, esforço e alternativas autorizadas | R | M | Schema `routing.yaml` v2 com migração automática da v1 |
| RT-03 | Orçamento e limites: sessões simultâneas, profundidade, delegações por tarefa, piso de cota | R (política) / 0.2 (aplicação) | M | O core recusa delegação fora do orçamento |
| RT-04 | Revisão independente: sessão nova sempre; harness diferente quando configurado | R (política) / 0.2 | M | Invariante da spec preservado |
| RT-05 | Restrições de escrita: 1 escritor por worktree e aprovação humana; invariantes com cadeado | R (exibição) / 0.3 | M | A política não consegue afrouxar invariantes |
| RT-06 | Motivo explícito de cada decisão, na ordem pronta → permissão → cota/cobrança → adequação → cache | R (simulador) / 0.2 | M | Simulador e motor usam a mesma função pura |
| RT-07 | Políticas versionadas, com histórico e diff | R | M | `policy_version` monotônico; histórico legível |
| RT-08 | Diferenciar despacho manual de decisão automática; ambos sob as mesmas restrições obrigatórias | 0.2 | M | O despacho manual pode escolher fora da preferência, nunca fora da allowlist ou do guard |

### 3.7 Cotas, contexto e insights (QR)

> Iteração 2 do protótipo: o "Radar de cotas" virou **Insights e cotas**. QR-01 a QR-04 continuam valendo; QR-05 a QR-09 descrevem a nova apresentação.

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| QR-01 | Cadeia completa ligada em produção: descoberta do CLI → autenticação → leitura sem turno → `quota_snapshots` → `quota.updated` → UI | R | M | Teste de integração com a raiz de composição real; E2E opcional com CLIs reais (`HS_E2E_REAL_CLI=1`) |
| QR-02 | Valores reais, hora da leitura, renovação, última leitura válida, erro e motivo | R | M | Os 3 estados preservados |
| QR-03 | `quota.refresh` falha alto quando não há agendador | R | M | Retorna erro tipado em vez de lista vazia |
| QR-04 | Somente leituras sem turno comprovadas na M0 | R | M | Teste de guarda impede qualquer caminho que abra turno |
| QR-05 | Círculos de cota, um por harness, **ao lado da marca na barra superior** (releitura dos 3 círculos do macOS). Núcleo na cor do harness, arco externo com a cota da janela de 5 h na cor de saúde (≥ 40% folga, 20–39% atenção, < 20% crítico com pulsação). Sem leitura = trilha tracejada e núcleo vazado, nunca 0%. A cota é compartilhada pela conta do provedor | R (UI) / 0.2 (painéis reais) | M | Teste de componente: os três círculos permanecem ao lado da marca ao abrir, recolher, maximizar, ocultar e fechar painéis. Os três estados de QR-02 aparecem |
| QR-06 | Modos compacto (só círculos) e expandido (círculo + %), persistidos e válidos no topo e nos painéis; alternância ao lado dos círculos, nas Configurações e na paleta | R | D | A preferência sobrevive ao reinício |
| QR-07 | Cartão ao passar o mouse ou focar: nome, estado, % nas janelas 5 h e semanal, renovação, ritmo e previsão de esgotamento, último erro e última leitura válida, contexto do alvo do Dispatcher e das sessões ativas daquele harness, hora e fonte | R | M | Acessível por teclado (foco abre, Esc fecha); clique abre Insights |
| QR-08 | Cada painel exibe o **anel de contexto da sessão**. A cota da conta permanece nos círculos globais do topo. O compositor do Dispatcher tem o anel do alvo atual. Quatro estados de contexto: confortável (< 60%), atenção (60–79%), próximo do limite (80–89%) e crítico (≥ 90%). Recolher ou estreitar o painel mantém o anel de contexto | R (UI) / 0.2 (dados reais) | M | Janela de contexto vem de `capabilities` e da telemetria do modelo/sessão, sem limite fixo por harness; sem dado, "sem leitura" ou "janela desconhecida", nunca 0% |
| QR-10 | Metodologia de economia documentada (ADR-0023): origem única por token (script N0 → Zero-Cota → roteamento → cache), selo "estimada" ou "demonstrada" (experimento pareado), custo equivalente de API como estimativa comparativa, nunca cobrança | R (contratos) / 0.2 | M | Teste de atribuição sem dupla contagem; cartões mostram o selo e a amostra |
| QR-09 | Dashboard de insights operacionais (inclui cache: acertos, tokens lidos/escritos, sessões reaproveitadas): economia por roteamento, custo equivalente de API, Zero-Cota, taxa verificada (com período e tendência); cotas agora com risco; gasto por dia e harness; última tarefa; roteado × manual; origem da economia; operação (sessões, concluídas, bloqueadas, eficiência); modelos mais usados; risco de estouro de contexto; saúde do app | R (layout com dados disponíveis) / 0.2 (custo, economia, contexto) | M | Cada cartão nomeia a fonte; métrica sem fonte real fica marcada "Indisponível nesta fase", nunca com número inventado |

### 3.8 Tema e design system (DS)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| DS-01 | Tokens semânticos (superfícies, texto, bordas, estados, editor, painéis, menus, diálogos, harness) | R | M | Teste estático falha se houver classe de paleta crua (`slate-900` etc.) em `apps/desktop/src` |
| DS-02 | Claro, escuro e sistema em toda a aplicação, incluindo CodeMirror e Mermaid | R | M | Capturas comparativas dos 3 modos em todas as visões |
| DS-03 | Preferência persistida e aplicada antes do primeiro paint | R | M | Sem flash de tema errado na abertura |
| DS-04 | Contraste AA: texto ≥ 4,5:1, texto grande ≥ 3:1, foco visível | R | M | Verificação automatizada dos pares de tokens |
| DS-05 | Temas aprovados: **Midnight** (oficial), **Midnight Violet** e **Neon Abyss**, cada um com escuro próprio e claro **Ice** (fundo `#F3F3F3`, nada `#FFFFFF`). A, B e C saem do catálogo | R | M | Editor, terminal, dashboard, menus, diálogos e diagramas acompanham os 3 temas × 2 modos; contraste AA verificado por teste |
| DS-06 | Paleta de realce de sintaxe sem laranja: palavras-chave violeta, strings verde, números e constantes rosa, funções azul, tipos ciano, propriedades água, operadores azul-claro; comentários legíveis (≥ 3,8:1) | R | M | Mesmos papéis nos temas claro e escuro, via variáveis CSS no CodeMirror |
| DS-08 | Tipografia: Space Grotesk (marca, títulos, abas), Inter Tight (interface), JetBrains Mono (código, terminal, métricas), empacotadas localmente | R | M | Fontes carregadas offline no app empacotado; fallback declarado |
| DS-07 | Cores de identidade dos harnesses validadas para daltonismo (ΔE ≥ 8 entre pares adjacentes) e distintas das cores de estado | R | M | Validador de paleta roda nos dois temas |

### 3.9 Auditoria de UI (UX)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| UX-01 | Inventário de todos os botões, menus, atalhos e formulários com estado real | R | M | Planilha de auditoria anexada ao Gate |
| UX-02 | Itens futuros rotulados "Indisponível nesta fase · vX.Y" e não acionáveis | R | M | Nenhum item sem ação |
| UX-03 | Mensagens de erro dizem o problema e a saída | R | M | Revisão de copy |
| UX-04 | Estados completos: hover, foco, desativado, carregando, vazio e erro | R | M | Revisão visual independente |

### 3.11 Warm Chats e afinidade de cache (WC)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| WC-01 | Temperatura por sessão: quente, resfriando, fria ou sem dado, com fonte (informado pelo provedor × estimativa heurística), TTL restante (≈ quando heurístico), taxa de acerto e tokens de cache lidos/escritos | R (contrato) / 0.2 | M | Sem telemetria = "sem dado", nunca "fria"; heurística sempre rotulada |
| WC-02 | Distinguir **retomável** de **cache disponível**; nunca presumir cache quente numa sessão aberta | 0.2 | M | Os dois campos aparecem separados em todas as superfícies |
| WC-03 | Seletor "Nova sessão (padrão) ▸ Retomar…" no compositor (modo Direto) com última atividade, projeto/tarefa, harness, modelo, contexto e temperatura | R (UI rotulada) / 0.2 | M | O padrão é sessão nova; retomar exige escolha explícita |
| WC-04 | Sessões inadequadas para reaproveitamento aparecem com o motivo: revisão independente, contexto ≥ 70%, outro worktree ou fase, política | 0.2 | M | Revisão independente nunca é oferecida como "retomar" |
| WC-05 | Temperatura visível no Agent Dock (chip por painel), na atividade Sessões (lista agrupada) e ao Orquestrador (`hs_peers_status` + faixa no plano) | 0.2 | M | Mesmos dados em todas as superfícies |
| WC-06 | Ordem de roteamento preservada; afinidade de cache só como 5º critério (desempate), desligada até a calibração empírica (T3.6: ≥ 10 pares, IC 95%) | 0.3 | M | Teste de `decideRoute`: cache nunca supera critérios 1–4 |
| WC-07 | Proibido keep-alive, pré-aquecimento ou qualquer turno para manter cache sem pedido do usuário | todas | M | Teste de guarda: nenhum caminho de código despacha por causa de TTL |
| WC-08 | Insights: acertos de cache, tokens lidos/escritos, despachos que retomaram sessão e economia de cache (estimada/demonstrada) | R (contrato) / 0.2 | M | Métrica sem fonte = indisponível com motivo |

### 3.12 Internacionalização (I18N)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| I18N-01 | Catálogos completos pt-BR, en e es para toda a interface: menus, botões, configurações, Dispatcher, Agent Dock, estados, alertas, erros, Insights, gráficos, Routing Studio, Explorer, editor, sessões, tooltips e textos de acessibilidade | R (fundação + telas da Fase R) | M | Teste de paridade de chaves e placeholders; guarda contra texto literal fora dos catálogos |
| I18N-02 | Formatação por idioma de números, porcentagens, moedas, datas, horários, tempos relativos e plurais via `Intl` | R | M | Testes por idioma |
| I18N-03 | Seleção de idioma em Configurações, aplicada na hora e persistida; padrão vindo do sistema | R | M | Reinício mantém o idioma; `lang` do documento acompanha |
| I18N-04 | Inglês como fallback em tempo de execução; paridade 100% exigida para a release | R | M | Gate de release falha com chave faltando |
| I18N-05 | Não traduzir código, identificadores, nomes de modelos, comandos, caminhos nem mensagens originais dos agentes; erros do core trafegam como código + parâmetros | R | M | Revisão de catálogos + teste dos erros tipados |
| I18N-06 | Chat Zero-Cota funcional nos 3 idiomas (perguntas sugeridas e reconhecimento de intenção) | R | M | As 4 perguntas do Gate respondem em pt-BR, en e es |

### 3.10 Qualidade e medição (QA)

| ID | Requisito | Fase | Prio | Critério de aceite |
|---|---|---|---|---|
| QA-01 | Testes de integração e E2E no app desktop **empacotado** | R | M | Suíte E2E (ADR-0020) roda no instalador NSIS |
| QA-02 | Revisão visual do pacote como etapa independente dos testes automatizados | R | M | Relatório com capturas em 1280×720, 1440×900 e 1920×1080 nos temas claro e escuro. Exercitar Windows Snap, F11, mouse, teclado e estados de erro |
| QA-03 | Medir de novo inicialização (com dado útil real), RAM privada e árvore de processos | R | M | `first-useful-data` emitido uma vez, após a primeira cota observada |
| QA-04 | Ressalvas do Gate M0, guard de cobrança e Gates de escrita preservados | todas | M | Checklist de invariantes em cada Gate |

### Adendo de 12 de dezembro de 2026 · Studio e operação local

Este adendo atualiza as decisões de apresentação e o escopo de expansão. Os critérios de segurança, continuidade e proteção de cobrança das ADRs anteriores continuam vigentes. A [ADR-0029](../adr/0029-studio-sdd-e-acesso-privado.md) delimita o recorte entregue. A existência do requisito não implica conclusão do Gate.

| ID | Experiência e critério verificável |
| --- | --- |
| ST-01 | Abrir uma pasta, selecionar o harness conectado, modelo e esforço e conversar no Direto sem exigir Git, Spec, tarefa ou roteamento. Contexto local inclui arquivos novos e alterações sem commit dentro das permissões. |
| ST-02 | Preservar identidade HS, três indicadores junto à marca, temas e pt-BR, en e es. Cards resumem o estado. Detalhes técnicos e configurações avançadas ficam sob demanda. Diálogos respeitam teclado, foco e autorização nativa. |
| ST-03 | Cards e Canvas editam o mesmo rascunho v2, com preferência local. Selecionar um harness e um papel, editar sete níveis e manter a divisão de N2+ no Codex. N0 local. Modelo e esforço limitados à assinatura observada. |
| ST-04 | Selecionar nenhuma coordenação, coordenação por harness ou global. A global preserva as escolhas individuais e as oculta. O core valida modelo, esforço, escopo e política vigente. |
| ST-05 | Consultar localmente documentos, atividades, conversas, agentes, entregas, permissões, configurações e cotas. Oferecer seguimentos determinísticos, ações de leitura e fonte. Sinalizar dado indisponível ou limitado. |
| ST-06 | Preparar, revisar e aprovar diretrizes, requisitos, esclarecimentos, desenho, plano e critérios em SDD local. Relacionar versão a tarefa, dependências, Verify e rascunho no Orquestrador. Edição externa exige nova conferência. |
| ST-07 | Terminal manual e comandos de agentes com consentimento. Navegador e Computer Use com escopo configurável, controle por operação e revogação. Nesta entrega a automação se limita à prévia de aplicação local. |
| ST-08 | Adicionar, usar e remover agentes, skills, plugins e extensões declarativos. Agendar tarefa ou atividade sem disparar consumo implícito. |
| ST-09 | Cliente móvel e hospedagem própria opcionais, autenticados e com escopo por projeto. Consultar conversas e atividades, conversar com Zero-Cota e revisar solicitações. Exigir confirmação nativa para efetivar cada autorização positiva. |
| ST-10 | Planejar Grok, Cursor e OpenCode sem habilitar um provedor ou adicionar uma cota. Ver [plano de incorporação](../plans/Integracao-Grok-Cursor-OpenCode.md). |

## 4. Decisões do PO no Gate visual (2026-12-07)

- Direção visual, arquitetura do workspace, Dispatcher e Insights **aprovados**. Não haverá nova rodada ampla de exploração visual.
- Temas: Midnight preservado; Midnight Violet e Neon Abyss substituem B e C; claro Ice com fundo `#F3F3F3` (DS-05).
- Topo = identidade + busca; rodapé = estado operacional; círculos globais de cota ao lado da marca e contexto de sessão no Dock (WS-01, WS-08, QR-05).
- Tipografia Space Grotesk / Inter Tight / JetBrains Mono (DS-08).
- Warm Chats recuperado dos documentos de planejamento (§3.11, ADR-0021).
- Internacionalização pt-BR, en e es desde a Fase R (§3.12, ADR-0022).
- Janelas de contexto de `capabilities` e da telemetria; limiares 60/80/90 (contexto) e 40/20 (cota); cores de harness mantidas, com o rosa suavizado nos gráficos; custo equivalente de API como estimativa comparativa; métricas sem dados confiáveis aparecem como indisponíveis; nada de dado simulado em produção; metodologia de economia documentada (ADR-0023).

## 5. Fora de escopo nesta revisão

- Embutir chats web oficiais (o Gemini Dock continua sendo janela encaixada, ADR-0012).
- Editor com recursos de IDE completa (LSP, depuração). O VS Code continua sendo o editor pesado.
- Execução autônoma com escrita antes do Gate de escrita da v0.3.

# Harness Studio — Design

> Direção visual aprovada pelo PO em 2026-12-07 (Gate visual). Fonte técnica: [ADR-0015](docs/adr/0015-tokens-semanticos-e-temas.md). Referência navegável: `prototypes/workspace-studio` (porta 4317).

## Identidade

Uma IDE de agentes amigável e premium: estrutura reconhecível de IDE, porém mais limpa que o VS Code. O centro de gravidade é a conversa com os agentes. A estética é midnight / cyberpunk elegante, sem excesso de neon.

**Hierarquia do workspace**

1. **Topo = identidade + busca:** logo HS e três círculos de cota à esquerda. O nome “Harness Studio” aparece no hover do logo, sem deslocar a busca, que fica no centro geométrico da janela. Os controles de minimizar, maximizar/restaurar e fechar ficam à direita.
2. **Centro = trabalho:** Dispatcher, editor, Explorer, Insights e Agent Dock.
3. **Rodapé = estado operacional:** projeto, Git, core, modo, sessões, editor, Zero-Cota e tema, com os controles operacionais no centro.

> Direção revisada pelo PO em 2026-12-08: os círculos de cota não migram para o Agent Dock. Próximo ciclo: ícone HS nativo (exe, instalador, janela, taskbar, Alt+Tab) e F11 para tela cheia reversível.

Nada se repete entre o topo e o rodapé.

### Barra unificada e controles de layout

A barra de título nativa foi substituída pela barra superior integrada (`decorations: false`, PO em 2026-12-09). A barra inteira é região de arraste nativa do Tauri: o espaço vazio arrasta a janela e o duplo clique maximiza/restaura; os controles mantêm os próprios cliques. À direita ficam minimizar, maximizar/restaurar (sair da tela cheia durante o F11) e fechar. O fechar passa pelo pedido de fechamento da janela, então a proteção de edições não salvas continua decidindo. As duas colunas laterais têm a mesma largura mínima, medida pelo lado mais largo, e a busca fica no centro geométrico sem sobrepor nenhum lado; abaixo de 150 px de coluna central ela vira só ícone. A expansão do nome no hover da marca não entra na medida e não desloca a busca.

O menu de Snap Layouts no hover do botão maximizar exige que o Windows reconheça o botão como `HTMAXBUTTON`, o que um botão HTML não consegue. A solução proposta é uma janela nativa transparente sobre o botão (hit-test no Rust) e fica registrada como pendência. Arrastar para as bordas, Win+setas e Win+Z seguem disponíveis porque o arraste é nativo.

A preferência **Mostrar controles de layout na barra superior** começa desligada e fica no armazenamento local da WebView (`hs.layoutControlsInTopBar`), como os espelhos de tema e idioma. Desligada, a engrenagem da Activity Bar abre um menu compacto acima dela com os controles dos painéis esquerdo, inferior e direito, a própria preferência e “Abrir Configurações”. O menu abre no hover, fixa com clique e funciona por teclado (Enter, Espaço ou ↑ abrem; setas, Home e End navegam; Esc volta à engrenagem). Ligada, o grupo fica discretamente à direita da barra, antes dos botões da janela, e a engrenagem volta a abrir as Configurações com um clique. Os controles ficam fora da barra de abas do editor.

### Posições do Dispatcher

O Dispatcher oferece aba central, painel inferior sob o editor ou encaixe à direita no Agent Dock. O painel inferior redimensiona (arraste, ↑/↓, duplo clique restaura 300 px), maximiza, recolhe e volta ao centro ou vai ao Agent Dock pelo próprio cabeçalho. `Ctrl+J` acompanha o Dispatcher: alterna o painel inferior enquanto ele está lá e, nas outras posições, mantém o comportamento anterior de alternar o Agent Dock. A mesma instância atravessa as três posições com rascunho, histórico, modo, conversa, foco e rolagem. A posição e a altura persistem por projeto.

A homologação do pacote usa 1280×720, 1440×900 e 1920×1080 nos temas claro e escuro, incluindo Snap, F11, mouse, teclado e estados de erro.

## Temas

| Tema                   | Barra de atividades | Barra lateral | Editor    | Acento    | Acento 2  |
| ---------------------- | ------------------- | ------------- | --------- | --------- | --------- |
| **Midnight** (oficial) | `#060A14`           | `#080C19`     | `#0A0F1F` | `#7AA2F7` | `#BB9AF7` |
| **Midnight Violet**    | `#090714`           | `#0D0A19`     | `#110D20` | `#A78BFA` | `#E879F9` |
| **Neon Abyss**         | `#030D13`           | `#05141E`     | `#071A24` | `#00E1EA` | `#5EEAD4` |
| **Ice** (claro, todos) | `#E4E6EB`           | `#ECEEF2`     | `#F3F3F3` | por tema  | por tema  |

- **Modo:** escuro, claro ou sistema, independente do tema. No claro, só o acento muda por tema e nada é `#FFFFFF`.
- **Contraste:** texto ≥ 4,5:1 (AA) nos três níveis (`fg`, `muted`, `subtle`) e comentários de código ≥ 3,8:1.
- **Sintaxe:** papéis fixos (keyword, string, número/constante, função, tipo, propriedade, operador, variável, especial), sem laranja fora da paleta.
- **Gradiente do tema:** só em realces de 2 px (aba ativa) e na marca. Botão primário com brilho discreto. Sem neon em superfícies.

## Tipografia

| Família            | Uso                                                            |
| ------------------ | -------------------------------------------------------------- |
| **Space Grotesk**  | Marca, títulos, abas, títulos de painéis, rótulos de destaque  |
| **Inter Tight**    | Interface: botões, formulários, menus, cartões, tabelas, corpo |
| **JetBrains Mono** | Editor, terminal, diffs, tokens técnicos, KPIs e métricas      |

- **Tamanhos:** 13 px (base), 12 px, 11 px. Linha de 26 px. Topo com 38 px e rodapé com 26 px.
- **Fontes:** empacotadas localmente (`@fontsource-variable`, OFL), sem CDN.

## Harnesses

Cores de identidade iguais em todos os temas, validadas para daltonismo:

| Harness     | Escuro    | Claro     |
| ----------- | --------- | --------- |
| Codex       | `#21AECB` | `#0A8FA8` |
| Antigravity | `#8F74FB` | `#6D4FE0` |
| Claude Code | `#E8589F` | `#C2357F` |

Nos gráficos, a série do Claude entra misturada à superfície (≈ 66%) para o rosa não dominar.

## Indicadores

- **Círculo de cota:** núcleo na cor do harness e arco com a cota de 5 h na cor de saúde: ≥ 40% ok, 20–39% atenção, < 20% crítico (pulsa). Sem leitura = trilha tracejada e núcleo vazado, nunca 0%.
  - Fica sempre ao lado da marca, no topo. A cota pertence à conta/pool do harness, não a um painel: os painéis do Agent Dock não simulam cotas independentes nem deixam marcador "fantasma" no topo.
  - Modo compacto ou com percentual.
- **Anel de contexto:** confortável (< 60%), atenção (60–79%), próximo do limite (80–89%) e crítico (≥ 90%). Cada painel de sessão mostra o anel de contexto da própria sessão.
- **Temperatura de cache (Warm Chats):** quente (chama), resfriando (ampulheta), fria (floco) e sem dado (tracejado). Sempre com ícone e rótulo; "≈" quando heurístico.
- **Estados honestos:** "Indisponível nesta fase · vX.Y" para o que ainda não existe. Ausência de dado nunca vira zero.

## Movimento

- Entradas de 220 ms com `cubic-bezier(0.16, 1, 0.3, 1)`.
- A marca revela o nome em 360 ms.
- `prefers-reduced-motion` zera as transições.

## Studio e exposição progressiva

O card de complexidade prioriza nível, modelo e esforço. O papel altera o conjunto em foco. A estrela indica preferência. A seleção também tem contorno e estado acessível. Em Cards, três colunas dão lugar a duas e depois a uma conforme a largura útil do painel. Em Canvas, a conexão destaca a origem do ramo editável. As duas apresentações abrem o mesmo diálogo.

No Zero-Cota, sugestões iniciam a conversa. Um documento oferece leitura e abertura no editor. Indicadores de estado e blocos curtos precedem os detalhes. No painel inferior o formulário ocupa menos altura e o histórico tem rolagem própria. O shell mantém a marca, indicadores de cota, tokens de tema e tipografia. O aviso de segurança do sistema operacional continua sendo a última etapa de consentimento.

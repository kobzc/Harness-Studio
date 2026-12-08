# Protótipo navegável do workspace — Harness Studio

> **Isolado do aplicativo.** Não importa nada de `apps/` nem de `packages/`, não chama o core, não executa CLIs e não consome cota.
> **Todos os dados são simulados** (marcados com a etiqueta tracejada "Simulado" na interface).

## Como abrir

```powershell
pnpm --dir prototypes/workspace-studio dev
```

Abra <http://127.0.0.1:4317>. As dependências foram instaladas offline a partir do cache local do pnpm (`pnpm install --ignore-workspace --offline`).

## O que experimentar

| Cenário | Como chegar |
|---|---|
| Primeira abertura sem projeto | Apague o `localStorage` do site (ou use "Fechar projeto" no seletor de projetos) |
| Abrir pasta | Botão "Abrir pasta…", `Ctrl+O` ou seletor de projetos na barra superior (diálogo nativo simulado; inclui pasta sem Git e pasta sem permissão) |
| Dispatcher — Direto | Escolha harness/modelo/esforço no compositor e envie (`Ctrl+Enter`) |
| Dispatcher — Orquestrador | Aba "Orquestrador", escolha o coordenador e envie: plano de delegação + até 3 sessões no Agent Dock |
| Dispatcher — Zero-Cota | Aba "Zero-Cota": perguntas prontas, respostas 0 tokens; pergunta desconhecida oferece mudar de modo explicitamente |
| Uma / três sessões à direita | Cada envio abre uma sessão; a 4ª substitui a mais antiga visível (sem encerrar nenhuma) |
| Reorganizar / redimensionar painéis | Arraste a alça ⋮⋮ do cabeçalho, use o menu da sessão, arraste os divisores (ou setas do teclado) |
| Fechar painel × interromper | "×" fecha só o painel (aviso: sessão continua); "Interromper execução…" pede confirmação |
| Aprovação | Na etapa "Implementar", aprove ou recuse o patch |
| Explorer + editor + Dispatcher embaixo | Abra um arquivo no Explorer; no Dispatcher clique "Encaixar embaixo"; edite, `Ctrl+S`, `Ctrl+F`, "Simular alteração externa" |
| Routing Studio | Atividade "Roteamento" → "Abrir Routing Studio", ou chip "Política v5" no modo Orquestrador |
| Círculos de cota | Ao lado da marca, no topo. Envie no modo Orquestrador: os harnesses encaixados no Dock passam a mostrar a cota no painel e o topo mostra um marcador vazado |
| Warm Chats | Modo Direto → chip "Nova sessão"; atividade Sessões; chip de temperatura nos painéis do Dock |
| Anel de contexto | Ao lado do botão de envio do Dispatcher e no cabeçalho de cada sessão do Agent Dock. No cartão do Dispatcher, "Prévia dos limiares" mostra os 4 estados |
| Ver os 4 estados de contexto no Dock | Envie no modo Orquestrador: as sessões abrem em 62–90% |
| Insights e cotas | Atividade "Insights e cotas" ou clique em qualquer círculo de cota. Troque o período (Hoje / 7 dias / 30 dias) |
| Tema | Botão de tema na barra superior (escuro → claro → sistema) |
| Iteração 1 (arquivo) | Configurações → "Iteração 1 (arquivo, para comparação)" mostra as propostas A, B e C |

Atalhos: `Ctrl+K`/`Ctrl+P` paleta, `Ctrl+B` barra lateral, `Ctrl+J` painel inferior, `Ctrl+Alt+B` Agent Dock, `Ctrl+W` fechar aba.

## Iteração 3 (ajustes aprovados no Gate visual)

- Temas: Midnight (oficial), Midnight Violet e Neon Abyss, cada um com claro Ice (fundo #F3F3F3). A, B e C saíram do catálogo (Configurações → Tema de cores).
- Tipografia: Space Grotesk (títulos, abas, marca), Inter Tight (interface), JetBrains Mono (código e métricas), empacotadas localmente.
- Topo = marca animada + 3 círculos de cota + busca à direita; rodapé = projeto, Git, core, modo, sessões, editor, tema.
- O círculo de cota migra para o cabeçalho do painel do Agent Dock quando o harness está encaixado; cada painel mostra cota (do harness) + contexto (da sessão).
- Warm Chats: seletor Nova sessão ▸ Retomar no modo Direto, chip de temperatura no Dock, atividade Sessões agrupada por temperatura, faixa do coordenador no plano, cartão de cache em Insights.

## Iteração 2 — o que mudou

- **Direção oficial Midnight.** O escuro evolui a proposta A para um azul-meia-noite (editor `#0a0f1f`, barra lateral `#080c19`, barra de atividades `#060a14`), com destaques ciano, azul elétrico e violeta e um gradiente de assinatura. O claro "gelo" não usa branco puro (`#f5f8fc` no editor).
- **Realce de sintaxe sem laranja**, inspirado no Tokyo Night Storm, com operadores, variáveis e constantes com papéis próprios.
- **Círculos de cota** por harness, **anéis de contexto** com 4 estados e o **dashboard de insights** no lugar do Radar.
- O seletor A/B/C saiu da barra superior. As propostas continuam disponíveis em Configurações.

Layout, abas, tema, proposta e projeto ativo persistem por projeto no `localStorage`. Sessões simuladas vivem só em memória.

## Limitações conhecidas do protótipo

- Desfazer/refazer no editor não está ligado (o pacote `@codemirror/commands` não estava no cache offline). A versão real usa `@codemirror/commands` e `@codemirror/search`.
- Controles de janela (minimizar/maximizar/fechar) são ilustrativos.
- Fontes usadas são as do Windows 11 (Segoe UI Variable, Bahnschrift, Sitka, Cascadia); em outro sistema caem para alternativas.

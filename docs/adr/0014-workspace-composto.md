# ADR-0014 — Workspace Composto e Motor de Layout

- **Status:** Proposta (aguarda aprovação do PO após a revisão visual)
- **Data:** 2026-12-07
- **Substitui parcialmente:** a navegação "7 visões, uma por vez" descrita na ADR-0013 (o stack da ADR-0013 permanece)

## Contexto

A v0.1 navega com um único `activeView` (`store/ui.ts`) e um `switch` em `App.tsx`. Só existe uma visão por vez, e trocar de visão desmonta a anterior (diagnóstico D-08). O PO reprovou o Gate v0.1 também por isso. A experiência pedida é a de uma IDE de agentes: barra lateral, editores com abas, painel inferior com o Dispatcher encaixável, Agent Dock com até 3 sessões e barra de status, com o layout persistido por projeto.

## Decisão

1. **Layout próprio, sem biblioteca de docking.** As regiões são fixas (barra superior, activity bar, barra lateral, editores, painel inferior, Agent Dock, barra de status) e os divisores são simples (`pointer events` + setas do teclado + duplo clique para restaurar). Não se usa um sistema genérico de janelas flutuantes.
2. **Estado em um store `zustand` com fatias** (`sidebar`, `panel`, `dock`, `editor`, `dispatcherSlot`). O layout é persistido por projeto em `settings` (`layout:<projectId>`) com *debounce*. As preferências são globais.
3. **Abas tipadas** (`dispatcher`, `file`, `diff`, `report`, `routing`, `radar`). Abas inativas permanecem montadas, até um teto de 8.
4. **Dispatcher único por reparentamento** de um nó DOM persistente alimentado por um único `createPortal` (Arquitetura v4 §5).
5. **Barra de título:** integrar os controles à barra superior quando a alternativa comprovar Snap Layouts do Windows 11 (hover no maximizar), arraste, duplo clique para maximizar, F11 reversível, teclado e acessibilidade no pacote. Manter a barra nativa até essa comprovação. A composição aprovada está no [DESIGN.md](../../DESIGN.md) e em WS-01.
6. **Container queries** (Tailwind 4 `@container`) para que painéis se adaptem à largura real da região, e não à da janela.

## Consequências

- **Positivas:** o modelo cabe exatamente no que o PO pediu, sem dependências novas, e o estado sobrevive a mover painéis. O teste de unidade do store cobre os limites e a persistência.
- **Negativas:** sem janelas flutuantes nem *split* de editores nesta fase. Duas barras no topo (nativa + do app) custam cerca de 32 px de altura até o *spike* da barra própria.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| `flexlayout-react`, `dockview`, `golden-layout` | Peso extra e modelo de janelas genérico; o produto precisa de regiões fixas e previsíveis |
| Manter `activeView` e adicionar abas por cima | Não resolve a desmontagem, o encaixe do Dispatcher nem o Agent Dock |
| Trocar a barra de título antes da homologação | Risco de perder Snap Layouts e comportamento nativo do Windows 11 |
| Duas instâncias do Dispatcher sincronizadas | Viola a fonte única de verdade; o estado efêmero divergiria |

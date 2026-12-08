# ADR-0015 — Tokens Semânticos e Temas (Claro, Escuro e Sistema)

- **Status:** Aprovada pelo PO em 2026-12-07 (Gate visual), com os temas e a tipografia abaixo
- **Data:** 2026-12-07
- **Corrige:** diagnóstico D-01

## Contexto

A v0.1 tem 556 classes de paleta crua (`bg-slate-950`, `text-slate-100`…) em 30 arquivos, nenhuma variante `dark:`, CodeMirror fixo em `oneDark` e Mermaid fixo em `theme: 'dark'`. A preferência de tema é salva, mas não tem efeito. O PO usa o app de dia e de noite.

## Decisão

1. **Três camadas de tokens** em CSS custom properties:
   - **Primitivos** por tema (e, até a escolha do PO, por direção visual A, B ou C): `--hs-gray-*`, `--hs-accent-*`…
   - **Semânticos:** `--ground`, `--chrome`, `--surface`, `--surface-2`, `--raised`, `--hover`, `--active`, `--fg`, `--muted`, `--subtle`, `--line`, `--line-strong`, `--accent`, `--ok`, `--warn`, `--danger`, `--info` e suas variantes `-soft`, cores de harness (`--codex`, `--antigravity`, `--claude`) e sintaxe (`--syn-*`).
   - **Componentes** (`.hs-btn`, `.hs-tab`, `.hs-pane`…) consomem apenas semânticos.
2. **Tailwind 4:** `@theme inline` mapeia os semânticos para utilitários (`bg-surface`, `text-muted`, `border-line`), e `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *))` substitui o padrão por `prefers-color-scheme`.
3. **Aplicação antes do primeiro paint:** um script mínimo em `index.html` lê a preferência em cache local (`localStorage`, espelho de `settings.theme`) e define `data-theme` antes do React montar. "Sistema" escuta `matchMedia('(prefers-color-scheme: dark)')`.
4. **CodeMirror:** `EditorView.theme` + `HighlightStyle` construídos a partir de `var(--syn-*)`, sem `oneDark`. A troca de tema não recria o editor.
5. **Mermaid:** `theme: 'base'` com `themeVariables` lidos dos tokens, renderizado de novo quando o tema muda.
6. **Teste de guarda:** um teste Vitest percorre `apps/desktop/src/**/*.tsx` e falha se encontrar classes de paleta crua (`(bg|text|border|ring|fill|stroke)-(slate|gray|zinc|neutral|stone|red|…)-\d+`). Uma lista de exceções explícita fica no próprio teste.
7. **Contraste:** um teste calcula o contraste WCAG dos pares semânticos (texto sobre superfícies) nos dois temas. Mínimos: 4,5:1 para texto e 3:1 para bordas de foco e texto grande.

## Temas e tipografia aprovados (adendo de 2026-12-07)

- **Catálogo:** `midnight` (oficial, azul meia-noite inspirado no Tokyo Night Storm), `midnight-violet` (roxo meia-noite, violeta neon e lavanda) e `neon-abyss` (azul oceânico, ciano elétrico e menta). As propostas A, B e C da iteração 1 saem do catálogo; a A evoluiu para a Midnight.
- **Modo:** escuro, claro e sistema, independente do tema. O claro é a linha **Ice**, com fundo principal `#F3F3F3` e superfícies e bordas derivadas dessa base; só o acento muda por tema. Nada é `#FFFFFF`.
- **Atributos:** `data-theme-name` (tema) e `data-theme` (modo efetivo) na raiz, aplicados antes do primeiro paint.
- **Sintaxe por tema**, sem laranja fora da paleta; comentários com contraste ≥ 3,8:1. As paletas de referência do PO foram ajustadas só onde o contraste exigiu (ex.: bordas em dois níveis, acento do Neon Abyss `#00E1EA` em superfícies de texto).
- **Efeitos:** gradiente do tema apenas em realces de 2 px (aba ativa, marca) e brilho discreto no botão primário. Sem neon em superfícies.
- **Tipografia empacotada** (OFL, `@fontsource-variable`, só subconjuntos latin e latin-ext, servidos localmente, sem CDN): **Space Grotesk** em marca, títulos, abas e rótulos de destaque; **Inter Tight** na interface; **JetBrains Mono** no editor, terminal, diffs, tokens técnicos e métricas. Isso substitui "fontes do sistema" do princípio 6 da Visão v4; o custo é de cerca de 150 KB de WOFF2 no instalador.
- **Harnesses:** as cores de identidade não mudam entre temas (validadas para daltonismo).

## Consequências

- **Positivas:** o tema funciona em toda a UI, incluindo editor e diagramas. Mudar de direção visual é trocar primitivos. O teste impede a regressão.
- **Negativas:** exige um *codemod* das 556 ocorrências (mapeamento semi-automático `slate-950 → ground` etc., revisado à mão) e capturas novas de todas as visões.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Adicionar `dark:` em cada classe | Dobra as classes, não cobre CodeMirror e Mermaid e não impede regressão |
| CSS-in-JS com tema em contexto React | Custo de runtime, e a ADR-0013 já escolheu zero runtime CSS |
| Somente tema escuro | O PO pediu claro, escuro e sistema |

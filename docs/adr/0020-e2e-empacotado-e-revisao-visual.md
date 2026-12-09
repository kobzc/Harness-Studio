# ADR-0020 — Testes E2E no App Empacotado e Revisão Visual Independente

- **Status:** Proposta
- **Data:** 2026-12-07
- **Corrige:** diagnóstico D-09

## Contexto

Os 444 testes Vitest e 35 testes Rust da v0.1 são unitários ou de contrato. O QA do Gate testou o daemon isolado e cadastrou o projeto por RPC. Por isso os defeitos D-02 a D-04 ficaram invisíveis: nenhum teste subiu o instalador e operou a UI como o PO.

## Decisão

1. **E2E com `tauri-driver` + WebDriver (Edge/WebView2) no Windows**, rodando contra o binário gerado pelo mesmo pipeline do instalador NSIS (`pnpm tauri build`). O runner é WebdriverIO ou Selenium; a escolha final cabe à primeira tarefa de E2E, que também verifica a disponibilidade do `msedgedriver` compatível.
2. **Diálogo nativo nos testes:** o seletor de pasta é substituído por uma variável de ambiente `HS_E2E_PICK_DIR`, lida **somente** em builds com a feature `e2e`. O build de release não tem esse caminho.
3. **Dados isolados:** cada execução usa um `HS_DATA_DIR` temporário. O banco real do usuário nunca é tocado.
4. **CLIs reais são opcionais:** `HS_E2E_REAL_CLI=1` habilita o cenário de cota real (leitura sem turno). Sem a variável, o core usa leitores de fixture **injetados pela mesma raiz de composição** de produção, para provar que a cadeia está ligada.
5. **Cenários mínimos do Gate v0.1-R:** abrir pasta → Explorer; editar e salvar com conflito; trocar o tema e verificar a cor computada; Radar com cota observada; Dispatcher encaixar e restaurar com o rascunho preservado; trocar de projeto com isolamento; Zero-Cota respondendo as 4 perguntas.
6. **Revisão visual independente:** etapa separada dos testes, com capturas do pacote em 1280×720, 1440×900 e 1920×1080, temas claro e escuro, de todas as visões e estados (vazio, carregando, erro). Inclui Snap, F11, mouse e teclado. É feita por um revisor que não implementou a tarefa. Para a v0.1-R, a revisão é feita por outra sessão de agente ou pelo PO, conforme autorizado na época.

## Consequências

- **Positivas:** o Gate passa a testar o que o usuário usa.
- **Negativas:** E2E é mais lento (estimativa de 3 a 6 minutos) e roda só no Windows. Fica em job separado na CI e é obrigatório antes de cada Gate.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Playwright contra `vite dev` | Não exercita o shell Tauri, os plugins nem o core empacotado, exatamente onde estavam os defeitos |
| Somente QA manual | Não é repetível e já falhou no Gate v0.1 |
| Automação de UI do Windows (WinAppDriver) | Projeto sem manutenção ativa; o WebDriver do WebView2 já cobre o conteúdo |

# ADR-0016 — Ciclo de Vida de Projetos (Abrir Pasta, Recentes, Pastas sem Git)

- **Status:** Proposta
- **Data:** 2026-12-07
- **Corrige:** diagnóstico D-02, D-03 e D-06

## Contexto

O core já tem `projects.add`, `projects.list` e `projects.setActive`, mas a UI nunca chama `projects.add`, e o shell Tauri não tem diálogo de pasta (`tauri-plugin-dialog` ausente, capabilities apenas `core:default`). O banco real do PO tem 0 projetos. "Abrir no VS Code" também depende de um plugin ausente (`tauri-plugin-opener`, previsto na ADR-0013).

## Decisão

1. **Adicionar `tauri-plugin-dialog`** com a permissão `dialog:allow-open` apenas. A UI chama `open({ directory: true, multiple: false })`.
2. **Adicionar `tauri-plugin-opener`** com a permissão restrita ao esquema `vscode://` (`opener:allow-open-url` com escopo `vscode://file/*`). O fallback `window.open` é removido.
3. **Fluxo único** de abertura: diálogo → `projects.add({ rootPath })` → `projects.setActive({ id })` → `fs_watch_project` → o Explorer carrega. É usado pelo botão "Abrir pasta…", por `Ctrl+O`, pela tela de boas-vindas e pela paleta.
4. **Erros tipados do core:** `E_PATH_NOT_FOUND`, `E_NOT_DIRECTORY`, `E_ACCESS_DENIED`, `E_ALREADY_REGISTERED` (neste caso, apenas ativa o projeto existente). Nada é cadastrado parcialmente.
5. **Recentes:** migration `002_projects_last_opened.sql` adiciona `last_opened_at`, atualizado em `setActive`. `projects.list` ordena por esse campo. A UI mostra até 8 recentes.
6. **Pastas sem Git** são aceitas (`isGit = false`). Recursos Git ficam desativados com explicação, e o despacho avisa que não haverá worktree isolado (escrita de agentes continua bloqueada até a v0.3 de qualquer forma).
7. **Caminhos:** normalizados no core (`path.resolve` + remoção de `\\?\`, fix já existente). Testes com espaços, acentos e letras de unidade diferentes.

## Consequências

- **Positivas:** fecha o defeito mais grave da v0.1 com dois plugins oficiais pequenos.
- **Negativas:** duas dependências Rust novas (oficiais do Tauri); capabilities precisam de revisão de segurança.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Campo de texto para digitar o caminho | Experiência ruim e sujeita a erro; o PO pediu o seletor nativo |
| Diálogo via `rfd` direto em comando próprio | Reimplementa o que o plugin oficial já faz com permissões declarativas |
| Abrir VS Code via `code.cmd` | A ADR-0013 já rejeitou spawnar `.cmd` |

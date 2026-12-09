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

## Fronteira nativa após o S-02

O comando `project_pick_and_register` abre o seletor nativo e recebe o caminho diretamente do callback do sistema. O comando não aceita argumentos de caminho nem emite uma autorização que o JavaScript possa reutilizar. Cancelamento, troca de seleção ou reinício do core antes da admissão descartam a decisão pendente. `projects.open` continua separado e só aceita cadastro existente.

O shell encaminha a raiz selecionada com `exactRoot: true`. O core recusa a expansão silenciosa de uma subpasta à raiz do repositório ou qualquer divergência encontrada na resolução. Nesse caso a interface pede que o usuário selecione explicitamente a raiz. Isso substitui o fluxo que retornava a pasta ao JavaScript e o atalho de build do seletor. O IPC local autenticado continua atendendo clientes nativos com seu contrato anterior.

As ações de abrir no VS Code e revelar um arquivo recebem raiz cadastrada e caminho relativo. O Rust valida o alvo pelo mesmo resolvedor do filesystem e constrói o destino local ou a URI `vscode://file` no shell. A janela não recebe permissões diretas do plugin de diálogo ou do opener.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Campo de texto para digitar o caminho | Experiência ruim e sujeita a erro; o PO pediu o seletor nativo |
| Diálogo via `rfd` direto em comando próprio | Reimplementa o que o plugin oficial já faz com permissões declarativas |
| Abrir VS Code via `code.cmd` | A ADR-0013 já rejeitou spawnar `.cmd` |

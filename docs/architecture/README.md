# Diagramas de arquitetura (Archify)

Gerados localmente com a skill Archify. Os diagramas de roteamento e permissões foram atualizados em 12 de dezembro de 2026. A consulta automática de atualização ficou desativada (`ARCHIFY_UPDATE_CHECK_DISABLED=1`) e nada foi publicado. Abra os `.html` direto no navegador: funcionam offline, com tema claro e escuro e exportação para SVG/PNG.

| Diagrama | Tipo | Estado retratado |
|---|---|---|
| [arquitetura-atual-v0.1.html](arquitetura-atual-v0.1.html) | Arquitetura | **Implementado** em `73b5154`, com os elos quebrados do diagnóstico (D-01 a D-04) |
| [arquitetura-proposta-v4.html](arquitetura-proposta-v4.html) | Arquitetura | Proposta: verde = novo, laranja = modificado, neutro = mantido |
| [contexto-local-worktrees.html](contexto-local-worktrees.html) | Arquitetura | Contexto local, autorização de escrita e worktrees conforme a [ADR-0027](../adr/0027-contexto-local-e-worktrees.md). Código em `83add8d` |
| [despacho-dispatcher-core-adaptadores.html](despacho-dispatcher-core-adaptadores.html) | Sequência | Dispatcher ↔ core ↔ adaptadores no modo Direto (proposto) |
| [orquestrador-delegacao.html](orquestrador-delegacao.html) | Workflow | Delegação governada pelo core (`hs_delegate_peer` → `decideRoute`) |
| [routing-studio-integracao.html](routing-studio-integracao.html) | Fluxo de dados | Da edição em Cards ou Canvas à admissão governada |
| [permissoes-direto-zero-cota.html](permissoes-direto-zero-cota.html) | Arquitetura | Direto, SDD, Zero-Cota, prévia local e acesso móvel privado |
| [ciclo-de-vida-sessao.html](ciclo-de-vida-sessao.html) | Ciclo de vida | Estados de uma sessão de agente (ADR-0018) |
| [paineis-encaixaveis.html](paineis-encaixaveis.html) | Arquitetura | Store de layout, Dispatcher único reparentado e Agent Dock |
| [code-analysis/analysis/repo.analysis.html](code-analysis/analysis/repo.analysis.html) | Análise de código | Dependências, acoplamento e pontos quentes de `apps/` e `packages/` (TypeScript) |

## Observações de leitura

- Os diagramas de permissões e de roteamento têm referências à revisão do código no GitHub. O diagrama histórico de v0.1 registra o estado do commit `73b5154`. Os diagramas propostos registram as decisões da época.
- **Idioma:** o conteúdo está em pt-BR. Os controles do visualizador (Export, Still, Classic) ficam em inglês porque o Archify não traz catálogo pt-BR.
- **Verificação:** todos passaram nas verificações automáticas do Archify (validação, entrega, *check* e navegador real). A proposta v4 foi revisada visualmente; as demais, só automaticamente.
- **Fontes editáveis:** `src/*.json`. Para gerar de novo: `ARCHIFY_UPDATE_CHECK_DISABLED=1 node .claude/skills/archify/bin/archify.mjs finalize <tipo> docs/architecture/src/<nome>.json docs/architecture/<nome>.html --quality showcase`.
- A análise de código cobre só TypeScript. Os 12 arquivos Rust do shell ficaram fora e são analisados no diagnóstico manual.

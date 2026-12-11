# Diagramas de arquitetura (Archify)

Gerados localmente em 2026-12-07 com a skill Archify. A consulta automática de atualização ficou desativada (`ARCHIFY_UPDATE_CHECK_DISABLED=1`) e nada foi publicado. Abra os `.html` direto no navegador: funcionam offline, com tema claro e escuro e exportação para SVG/PNG.

| Diagrama | Tipo | Estado retratado |
|---|---|---|
| [arquitetura-atual-v0.1.html](arquitetura-atual-v0.1.html) | Arquitetura | **Implementado** em `73b5154`, com os elos quebrados do diagnóstico (D-01 a D-04) |
| [arquitetura-proposta-v4.html](arquitetura-proposta-v4.html) | Arquitetura | Proposta: verde = novo, laranja = modificado, neutro = mantido |
| [contexto-local-worktrees.html](contexto-local-worktrees.html) | Arquitetura | Contexto local, autorização de escrita e worktrees conforme a [ADR-0027](../adr/0027-contexto-local-e-worktrees.md). Código em `83add8d` |
| [despacho-dispatcher-core-adaptadores.html](despacho-dispatcher-core-adaptadores.html) | Sequência | Dispatcher ↔ core ↔ adaptadores no modo Direto (proposto) |
| [orquestrador-delegacao.html](orquestrador-delegacao.html) | Workflow | Delegação governada pelo core (`hs_delegate_peer` → `decideRoute`) |
| [routing-studio-integracao.html](routing-studio-integracao.html) | Fluxo de dados | Da política editada no Routing Studio à decisão usada pelo Dispatcher e pelo Orquestrador |
| [ciclo-de-vida-sessao.html](ciclo-de-vida-sessao.html) | Ciclo de vida | Estados de uma sessão de agente (ADR-0018) |
| [paineis-encaixaveis.html](paineis-encaixaveis.html) | Arquitetura | Store de layout, Dispatcher único reparentado e Agent Dock |
| [code-analysis/analysis/repo.analysis.html](code-analysis/analysis/repo.analysis.html) | Análise de código | Dependências, acoplamento e pontos quentes de `apps/` e `packages/` (TypeScript) |

## Observações de leitura

- **Evidência:** o repositório não tem `origin` remoto, então o Archify não pôde fixar links verificados por commit. Por isso, as referências de código do diagrama atual estão no texto "Explain" de cada nó, no formato `arquivo:linha` (commit `73b5154`). Os diagramas propostos retratam decisões das ADRs 0014–0020 e do plano v3, ainda não implementadas.
- **Idioma:** o conteúdo está em pt-BR. Os controles do visualizador (Export, Still, Classic) ficam em inglês porque o Archify não traz catálogo pt-BR.
- **Verificação:** todos passaram nas verificações automáticas do Archify (validação, entrega, *check* e navegador real). A proposta v4 foi revisada visualmente; as demais, só automaticamente.
- **Fontes editáveis:** `src/*.json`. Para gerar de novo: `ARCHIFY_UPDATE_CHECK_DISABLED=1 node .claude/skills/archify/bin/archify.mjs finalize <tipo> docs/architecture/src/<nome>.json docs/architecture/<nome>.html --quality showcase`.
- A análise de código cobre só TypeScript. Os 12 arquivos Rust do shell ficaram fora e são analisados no diagnóstico manual.

# NEXT SESSION HANDOFF — Harness Studio

**Atualizado:** 2026-12-09, America/Sao_Paulo. **Gate v0.1-R: ABERTO.**

## Estado corrente

- Repositório: `C:\Users\PrgLu\Projetos\Harness Studio`.
- Branch de estabilização: `v0.1-r/stabilize`. Base de código desta revisão documental: `89e46c3`. Planejamento do Neon em `plan/neon-integrated-continuity-2026-12-09`, base `267bb27`; conferir HEADs atuais no Git antes de continuar.
- `origin`: `https://github.com/kobzc/Harness-Studio.git`.
- Candidato empacotado: `663ec8dca45d8909524361bda660f301f56bbd18`. NSIS SHA-256: `1153FFCC8769BC54935A10177457264CDCFCD2EA659AD5B8C5EF0211F5BB28DB`.
- A instalação existente do usuário foi preservada. O candidato foi testado por extração do NSIS, não por instalação limpa.
- `main` em `04908d3` é a integração histórica da M0, não a entrega da Fase R. Não usar `main` como base das próximas tarefas.

O handoff anterior Opus → Sol está preservado no histórico (`git show 767bef9:docs/handoff/NEXT_SESSION_HANDOFF.md`). Suas primeiras tarefas, hashes e comandos de exclusão de testes são históricos: não recomeçar A-01 nem recriar a branch de estabilização por causa daquele texto.

## Leitura inicial

1. `AGENTS.md`; carregar somente skills relevantes ao trabalho.
2. [Gate atualizado](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md), especialmente “Continuação após a revisão independente”. O início do arquivo registra o candidato anterior.
3. [Plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md), requisitos/arquitetura v4, `DESIGN.md` e [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md).
4. [Decisões consolidadas do PO](../plans/Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md), [brief de continuidade por cota](../plans/Continuidade-por-Cota-brief-2026-12-09.md), [política de armazenamento/memória/retenção e inventário original](../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md) e [índice do planejamento integrado](../plans/plano-integrado-2026-12-09/00-indice-e-mapa-estado-atual.md). Ler também o [registro 08 de decisões aceitas e recomendação personalizada](../plans/plano-integrado-2026-12-09/08-decisoes-aprovadas-e-recomendacao-personalizada.md), que prevalece sobre propostas anteriores em conflito.
5. Auditoria original e revisão Sol de 2026-12-08 como evidência histórica; as correções posteriores estão no Gate e no Git.

## Entrega atual e pendências

O relatório do Sol registra 979 testes JS, 75 Rust, lint, typecheck e Clippy aprovados. `pnpm test` fixa quatro workers e o smoke de bundle usa leitores injetados. Esta atualização de documentação não repetiu essas suítes nem constitui nova aprovação de segurança.

`dispatch.options` e `dispatch.preview` locais e o Routing Studio com schema v2 estão implementados. O protótipo de autorização possui fixtures por conta/workspace/geração/alvo. Descoberta nativa confiável e revalidação no lançamento permanecem necessárias. Não existe despacho real habilitado; tabelas e contratos de sessões/handoffs não equivalem ao runtime pronto.

Pendências do Gate: instalação limpa isolada, seleção de pasta no diálogo nativo, ícones na janela/taskbar/Alt+Tab, Snap, job `tauri-driver` e Radar com fixture, estados visuais de carregamento/erro/recuperação, teclado/rolagem, primeira cota observada, RAM e a divergência entre encaixe lateral e painel inferior de WS-05/06. A medição relatada de 236,71 MiB privados usou espera de 15 s; não substituir silenciosamente uma metodologia de 60 s por essa amostra.

Antes de despacho real: resolver e revisar S-01/S-02, identidade/ACLs do IPC, autorização contextual efetiva e concorrência residual do filesystem, conforme os gates de leitura e escrita aplicáveis.

## Planejamento entregue e continuação

O Neon entregou o pacote de planejamento; o PO concordou com os ajustes consolidados no registro 08 e refinou DP-C04. O HS começa com pesquisa/benchmarks por tipo de tarefa e, após entregas, votos positivos/negativos ajustam a recomendação por usuário/tipo/alvo efetivo. A nota publicada, satisfação pessoal e verificação permanecem separadas. Sem voto não há penalização; existem edição/retirada/reset e controle de atribuição multi-harness. A regra anterior de cinco tarefas para promoção foi substituída.

O plano agora separa C1a (pesquisa e seed), C1b (feedback persistente) e C1c (ranking), com UX/integração em C3/C4 e critérios REC-01–12. Tudo continua planejado, sem implementação de runtime nesta atualização. As estimativas anteriores precisam ser revistas após o desdobramento.

A continuação pelo Sol permanece incremental: pendências do Gate atual primeiro; novos incrementos conforme dependências e revisão. Revisão independente de identidade/autorização, efeitos ambíguos, exclusividade, persistência e cancelamento continua necessária. A aprovação de produto não libera despacho real nem atesta os protocolos propostos de retenção.

Briefs operacionais são enviados somente por mensagem. Este handoff registra estado técnico durável, sem prompt de execução. A remoção dos prompts antigos do histórico está reservada para depois do relatório do Sol; não foi executada aqui e não deve ser substituída por commit de limpeza.

## Publicação e validação

O PO autorizou em 2026-12-09 o push do histórico e entregas normais por feature. Fazer commits coerentes, validar o escopo alterado, enviar a branch de trabalho ao origin existente e verificar o SHA remoto. Entregas normais não incluem force push, merge em `main`, tag, release ou mudança de visibilidade. A reescrita de histórico solicitada para remover prompts é uma operação separada, com o momento e o escopo definidos pelo PO; não executá-la incidentalmente nesta rodada. Conferir o estado remoto: o commit de um documento não demonstra que seu próprio push aconteceu.

O workflow atual de CI dispara em push para `main` ou pull request para `main`; enviar somente a branch de estabilização não demonstra execução de CI no GitHub. Eventual ampliação dos gatilhos deve ser uma alteração própria, preservando os gates. O workflow de release não deve ser disparado para fazer backup do código.

```powershell
git status --short --branch
git log --oneline -8
pnpm test
pnpm typecheck
pnpm lint
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --offline --locked --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
```

Não é preciso repetir a suíte inteira para alterações só de documentação. Antes de testes com execução, usar dados/pipe/perfil temporários e leitores de fixture. As variáveis corretas incluem `HARNESS_STUDIO_DATA_DIR` e `HARNESS_STUDIO_PIPE`; não apontar o QA para a instalação do usuário.

## Direção e restrições preservadas

Três círculos de cota sempre junto de HS; busca à direita; controles operacionais no rodapé. Contexto por sessão, cota compartilhada por conta/pool. Temas Midnight, Midnight Violet, Neon Abyss e Ice `#F3F3F3`; pt-BR/en/es. O painel inferior especificado não foi revogado.

Conta, assinatura, capacidade e cobertura são conceitos separados. Não fixar o plano pessoal do PO, liberar Fable por nome de plano nem ativar créditos adicionais. Retomar sessão não implica cache quente. Sem keep-alive/prewarm, mudanças globais, atualização de CLIs ou probes/turnos live para testar o app sem autorização aplicável.

O esclarecimento do PO prioriza transferência Antigravity → Codex/Claude e contexto mínimo suficiente para o sucessor. Zero-Cota/Tarefas devem derivar do registro operacional comum, sem LLM oculto. O HS deve recomendar modelos homologados, distinguir estimativa de cobrança real e conduzir login oficial sem exigir conhecimento de terminal. Atualizar catálogo não concede cobertura nem atualiza a CLI. Openbot/Grok/Cursor são candidatos futuros a pesquisa, não integrações prontas.

A DP-C09 exige gestão visível de recursos por projeto/tarefa. RAM, disco, contexto e cache são distintos. Fase concluída não autoriza apagar dependências ou provas; checkpoints de espera/transferência ficam protegidos. Usar rotinas N0 e arquivo reversível antes de descarte elegível. AI Memory é auxiliar restrito, CodeGraph e Self Learning continuam nos gates experimentais originais; as skills visuais locais não são um motor de memória instalado. Nesta rodada não executar limpeza, compactação do banco ou instalação de MCPs.

Skills reais já versionadas ficam nas árvores canônicas. Junctions, configurações pessoais, binários de build e evidências em `.codex/visualizations` não entram no push do código. Recriar junctions com `tools/agent-skills/setup-links.ps1` quando necessário; preservar as skills do PO.

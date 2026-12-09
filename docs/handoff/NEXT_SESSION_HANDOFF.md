# NEXT SESSION HANDOFF — Harness Studio

**Atualizado:** 2026-12-09, America/Sao_Paulo. **Gate v0.1-R: ABERTO.**

## Estado corrente

- Repositório: `C:\Users\PrgLu\Projetos\Harness Studio`.
- Branch de estabilização `v0.1-r/stabilize`, base vigente `be790ab` e primeira correção S-01 em `ecc79aa`. A branch de planejamento `plan/neon-integrated-continuity-2026-12-09` está em `8eff168`.
- `origin`: `https://github.com/kobzc/Harness-Studio.git`.
- Candidato empacotado `0fe43e22b6b82ae2ca6bb3f093002ee2c9cc9745`. SHA-256 do NSIS `33C118C302B350320EBE308806B2B4AFC1B14ADAF64787CDF7FFCC3DF55778F2`.
- A instalação existente do usuário foi preservada. O candidato foi testado por extração do NSIS, não por instalação limpa.
- Use `v0.1-r/stabilize` como base das próximas tarefas. `main` corresponde à integração histórica da M0.

O histórico vigente passou pela remoção de prompts operacionais. Use somente os commits vigentes como base de trabalho. Preserve prompts operacionais nas mensagens da sessão e registre evidências técnicas no repositório.

## Leitura inicial

1. `AGENTS.md`; carregar somente skills relevantes ao trabalho.
2. [Gate atualizado](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md), especialmente “Identidade e segurança do IPC local”. As seções anteriores registram candidatos históricos.
3. [Plano v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md), requisitos/arquitetura v4, `DESIGN.md` e [ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md).
4. [Decisões consolidadas do PO](../plans/Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md), [brief de continuidade por cota](../plans/Continuidade-por-Cota-brief-2026-12-09.md), [política de armazenamento/memória/retenção e inventário original](../plans/Armazenamento-Memoria-e-Retencao-politica-2026-12-09.md).
5. Auditoria original e revisão Sol de 2026-12-08 como evidência histórica; as correções posteriores estão no Gate e no Git.

## Entrega atual e pendências

O PO aceitou tecnicamente S-01 e S-02. O incremento de IPC foi entregue para avaliação com 978 testes JS, 87 Rust, lint, typecheck, Clippy e 14 verificações WebDriver no executável extraído. A [ADR-0025](../adr/0025-identidade-e-autorizacao-do-ipc-local.md) registra o modelo de confiança e a separação do token de ferramenta. `pnpm test` fixa quatro workers e o smoke do bundle usa leitores injetados.

`dispatch.options` e `dispatch.preview` locais e o Routing Studio com schema v2 estão implementados. O protótipo de autorização possui fixtures por conta/workspace/geração/alvo. Descoberta nativa confiável e revalidação no lançamento permanecem necessárias. Não existe despacho real habilitado; tabelas e contratos de sessões/handoffs não equivalem ao runtime pronto.

Pendências do Gate incluem instalação limpa isolada, ícones na janela/taskbar/Alt+Tab, Snap, job `tauri-driver`, Radar com fixture, revisão visual final, medição de inicialização a frio, primeira cota observada e parecer sobre a meta de RAM. O seletor nativo foi exercitado na carga extraída. A direção visual atual está em [DESIGN.md](../../DESIGN.md), nas especificações WS-01/05/06/11 e em QA-02. As três mudanças visuais aguardam incrementos separados.

Na rodada de empacotamento anterior, três amostras com 60 s de espera deram medianas de 225,41 MiB de memória privada e 497,89 MiB de working set. `first-useful-data` ficou sem amostra com leituras de provedores desativadas. Essas medições pertencem ao pacote anterior. Os detalhes estão no [relatório do Gate](../qa/gate-v0.1-r-estabilizacao-2026-12-08.md).

O S-01 cobre a revalidação de novas operações, a revogação de watchers e a retomada após a recuperação do core. O limite para operações já admitidas está na [ADR-0017](../adr/0017-contrato-de-edicao-manual.md). O S-02 restringe a WebView e exige seleção nativa para cadastrar novas raízes. O incremento do IPC cobre ACLs Win32, identidade do core para o shell e autorização de ferramentas. Concorrência residual do filesystem, autenticação independente do servidor pela CLI e autorização contextual antes de despacho real permanecem fora do aceite desta rodada.

## Distribuição do próximo trabalho

- **Sol:** continuar pendências de estabilização já aprovadas; não assumir o desenho da nova automação por quota nem remover critérios por ruling.
- **Neon xhigh:** planejar continuidade entre harnesses, registro de plano/etapas e projeções para usuário/agente, gestão de armazenamento/memória/retenção, recomendação de modelos, custos/catálogo atualizáveis e onboarding de assinaturas. Usar os documentos consolidados em branch/worktree de documentação separada; entregar ADRs propostas, contratos, UX, testes e tarefas. Não implementar o runtime nesta sessão.
- **Revisor independente:** identidade/autorização, efeitos ambíguos, exclusividade de escrita, persistência e cancelamento. Astra/Opus podem revisar um pacote delimitado; não precisam reabrir toda a investigação.

## Publicação e comandos

O PO autorizou em 2026-12-09 o push do histórico e entregas normais por feature. Fazer commits coerentes, validar o escopo alterado, enviar a branch de trabalho ao origin existente e verificar o SHA remoto. A autorização não inclui force push, merge em `main`, tag, release nem mudança de visibilidade. Conferir o estado remoto: o commit de um documento não demonstra que seu próprio push aconteceu.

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

Três círculos de cota junto de HS, busca centralizada na janela e controles operacionais no rodapé. Contexto por sessão, cota compartilhada por conta/pool. Temas Midnight, Midnight Violet, Neon Abyss e Ice `#F3F3F3`, com pt-BR, en e es. As três posições do Dispatcher e as demais decisões vigentes constam em [DESIGN.md](../../DESIGN.md).

Conta, assinatura, capacidade e cobertura são conceitos separados. Não fixar o plano pessoal do PO, liberar Fable por nome de plano nem ativar créditos adicionais. Retomar sessão não implica cache quente. Sem keep-alive/prewarm, mudanças globais, atualização de CLIs ou probes/turnos live para testar o app sem autorização aplicável.

O esclarecimento do PO prioriza transferência Antigravity → Codex/Claude e contexto mínimo suficiente para o sucessor. Zero-Cota/Tarefas devem derivar do registro operacional comum, sem LLM oculto. O HS deve recomendar modelos homologados, distinguir estimativa de cobrança real e conduzir login oficial sem exigir conhecimento de terminal. Atualizar catálogo não concede cobertura nem atualiza a CLI. Openbot/Grok/Cursor são candidatos futuros a pesquisa, não integrações prontas.

A DP-C09 exige gestão visível de recursos por projeto/tarefa. RAM, disco, contexto e cache são distintos. Fase concluída não autoriza apagar dependências ou provas; checkpoints de espera/transferência ficam protegidos. Usar rotinas N0 e arquivo reversível antes de descarte elegível. AI Memory é auxiliar restrito, CodeGraph e Self Learning continuam nos gates experimentais originais; as skills visuais locais não são um motor de memória instalado. Nesta rodada não executar limpeza, compactação do banco ou instalação de MCPs.

Skills reais já versionadas ficam nas árvores canônicas. Junctions, configurações pessoais, binários de build e evidências em `.codex/visualizations` não entram no push do código. Recriar junctions com `tools/agent-skills/setup-links.ps1` quando necessário; preservar as skills do PO.

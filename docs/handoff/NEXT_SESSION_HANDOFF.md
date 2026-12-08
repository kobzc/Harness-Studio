# NEXT SESSION HANDOFF — Harness Studio (Opus → Sol)

- **Data:** 2026-12-08 · **Quem encerra:** Claude Opus (Fase R) · **Quem assume:** Sol 6.2
- **Gate v0.1-R: ABERTO, não aprovado.** Fonte da verdade: [auditoria independente](../qa/independent-audit-2026-12-08.md). Não declare "tudo pronto" com base apenas em testes unitários.

## 1. Estado Git

| Item | Valor |
|---|---|
| Repositório local | `C:\Users\PrgLu\Projetos\Harness Studio` |
| Branch de trabalho | `v0.1-r/workspace` |
| Último commit de código | `ae35dc9` (onda de correção da revisão final) |
| Base auditada | `6dfc9bd` (código `ae35dc9` + relatório do Gate) |
| Commits de encerramento depois da auditoria | `7284444` auditoria + evidências · `9c65ec0` relatório/direção/plano de conta · `5220eb8` instruções/hooks/lock/junctions · `966f555` árvores de skills · `ccd2bbc` CRLF para `.cmd` · o commit deste handoff |
| `main` | `04908d3`: v0.1 antiga, Gate rejeitado. **Não** baseie trabalho em `main` |
| Remote `origin` | `https://github.com/kobzc/Harness-Studio.git` (confirmado pelo PO em 2026-12-08). O repositório remoto está vazio, sem branches: **nada foi enviado**. Push, merge, tag e publicação só com autorização explícita |
| Working tree ao encerrar | Limpo. Ignorados de propósito: `.superpowers/` (ledger SDD e reproduções da auditoria), `.claude/settings.local.json`, junctions de skills, Archify |

Confira antes de trabalhar: `git status`, `git log --oneline -10`, `git diff ae35dc9 --stat -- apps packages` (deve ser vazio: nenhum código mudou depois de `ae35dc9`).

## 2. Documentos vigentes (ordem de leitura)

1. `AGENTS.md` (instruções e skills do projeto; skills de design só para trabalho de UI).
2. Este handoff.
3. [docs/qa/independent-audit-2026-12-08.md](../qa/independent-audit-2026-12-08.md) + [evidências](../qa/audit-2026-12-08/README.md).
4. [docs/qa/gate-v0.1-r.md](../qa/gate-v0.1-r.md): status, classificação dos achados, escopo aprovado × entregue, direção vigente; abaixo disso, o relatório original do Opus.
5. [docs/plans/Fase-R-Execucao.md](../plans/Fase-R-Execucao.md) e [Plano de Implementação v3](../plans/Harness-Studio-Plano-de-Implementacao-v3.md).
6. [Visão e Requisitos v4](../spec/Harness-Studio-Visao-e-Requisitos-v4.md), [Arquitetura Workspace v4](../spec/Harness-Studio-Arquitetura-Workspace-v4.md). Ambos têm uma nota de revisão de 2026-12-08 sobre os círculos de cota.
7. [DESIGN.md](../../DESIGN.md) e ADRs 0014–0023 (em especial 0017 edição, 0018 sessões, 0020 E2E/revisão visual, 0021 Warm Chats, 0022 i18n, 0023 Insights).
8. [docs/plans/ProviderAccountContext-plano.md](../plans/ProviderAccountContext-plano.md): proposta que deve virar ADR-0024.

Histórico (não normativo): plano v2, Relatório Mestre v3, `docs/qa/v0.1-*`. O ledger da execução SDD fica em `.superpowers/sdd/Fase-R-Execucao/progress.md` (ignorado pelo Git; rulings e menores adiados por task).

## 3. Mapa do código

| Área | Caminho | Notas |
|---|---|---|
| Shell Tauri (Rust) | `apps/desktop/src-tauri/src/` | `core_supervisor.rs` (spawn, 20 s até ready, restarts, códigos de motivo), `job_object.rs` (kill-on-close), `pipe_client.rs` (JSON-RPC por named pipe, `CoreCallError`), `commands.rs`, `fs/{read,write,roots,search,watch,index}.rs` |
| UI | `apps/desktop/src/` | `workspace/` (shell, TopBar, StatusBar, EditorArea, `closeTab.ts`, `appClose.ts`, `useCoreBootstrap.ts`, DispatcherHost, agent-dock), `views/` (explorer/FileTab, FileViewer, settings, insights, dispatcher), `store/` (`editorBuffers.ts`, `layout.ts`), `indicators/`, `i18n/` (`useT`, catálogos en/pt-BR/es), `theme/` |
| Core (Node ≥ 24.14) | `packages/core/src/` | `main.ts`, `composition.ts` (QuotaScheduler + leitores), `parent-watchdog.ts`, `rpc/{server,auth,methods}.ts`, `telemetry/quota/*`, `billing/*`, `db/` (node:sqlite, repos, migrations), `projects/`, `git/`, `chat-l0/` (Zero-Cota), `insights/` |
| Protocolo | `packages/protocol/src/` | Schemas zod de RPC, `thresholds.ts` |
| Scripts N0 | `packages/scripts/src/` | `cli.ts` sem efeitos colaterais; auto-run em `bin.ts` |
| CLI / ferramentas | `apps/cli/`, `tools/m0/` (`ts-register.mjs` para as provas), `tools/bench/` | |
| Skills de agentes | `.agents/skills/*`, `.agent/skills/impeccable` | Recrie as junctions com `tools/agent-skills/setup-links.ps1`; Archify vem do `skills-lock.json` |
| CI / release | `.github/workflows/ci.yml`, `release.yml` | `release.yml`: ver A-05 |

Variáveis de ambiente: `HARNESS_STUDIO_DATA_DIR` (padrão `%LOCALAPPDATA%\HarnessStudio`), `HARNESS_STUDIO_PIPE`, `HARNESS_STUDIO_PARENT_PID` (definida pelo supervisor). Alguns documentos antigos dizem `HS_DATA_DIR`; isso está errado.

## 4. Comandos

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test -- --exclude "**/bundle-smoke.test.ts"
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --offline --locked --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
cd apps/desktop; pnpm tauri build
```

- O primeiro comando de teste exclui o smoke do bundle porque ele inicia os leitores reais de cota (Q-02). Não rode o smoke até isolá-lo.
- `pnpm tauri build` gera `resources/core/main.mjs`, o exe e o instalador NSIS.
- Se for gerar arquivos com o Archify: `$env:ARCHIFY_UPDATE_CHECK_DISABLED='1'`.

QA empacotado com dados isolados (não toca na instalação do PO):

```powershell
$env:HARNESS_STUDIO_DATA_DIR = "$env:TEMP\hs-qa\data"; $env:HARNESS_STUDIO_PIPE = '\\.\pipe\harness-studio-qa'; Start-Process apps\desktop\src-tauri\target\release\harness-studio.exe
```

- A automação de tela não digita em diálogos de arquivo nativos. O fluxo completo do diálogo precisa de uma pessoa, ou do tauri-driver (R.12).
- Para cadastrar um projeto de teste: `core.hello` com `<dataDir>/core.token`, depois `projects.add {rootPath}` pelo pipe.

## 5. Instalador e evidências

| Item | Valor |
|---|---|
| Instalador | `apps/desktop/src-tauri/target/release/bundle/nsis/Harness Studio_0.1.0_x64-setup.exe` (não versionado) |
| SHA-256 | `34473E357E545798062E050699FDE64187BA230BCA6B32C335205B1A6D68AC1A` (gerado de `ae35dc9`) |
| QA do Opus | Duas rodadas no exe de release: ver o relatório do Gate. Fechar com edição suja, Comparar e pasta sem Git **não** foram vistos no empacotado |
| Auditoria | Reproduções: `docs/qa/audit-2026-12-08/*.txt` / `.ps1` / `.log`; cópia viva em `apps/desktop/.superpowers/independent-audit/` (ignorada) |
| Medição | 272 ms até o primeiro dado útil e 73 MB de RSS do core: não é a bateria prevista (sem árvore de processos) |

## 6. Limitações conhecidas

- Os achados P1 A-01..A-04 estão abertos e reproduzidos. Não use o app em arquivos importantes com dois projetos de mesmos caminhos, nem com escritores externos concorrentes.
- A suíte Vitest completa não está verde de forma reproduzível (Q-01): 961/966 na auditoria, com falhas por tempo.
- Não há despacho real de modelos. Sessões, Warm Chats operacionais, analytics de economia e Direto/Orquestrador são futuros.
- Fora do Windows, o watchdog de pai pode deixar processos netos de CLIs vivos.
- `csp: null`; o `core_call` é genérico (S-02).

## 7. Backlog priorizado com critérios de aceite

Faça uma alteração coerente por commit, com um teste que demonstra o defeito antes da correção. Revisão independente em sessão nova é obrigatória para editor/FS/IPC/autorização; um revisor indisponível significa "revisão pendente", nunca aprovação.

| # | IDs | Tarefa | Aceite |
|---|---|---|---|
| 1 | A-01, A-07 | Identidade raiz+caminho no editor, buffer, undo e destino de escrita; transição de layout sem associar abas antigas à raiz nova; geração da seleção revalidada após cada await; `installFakeFs` indexado por raiz | Alternar A↔B (mesmos caminhos, conteúdos diferentes, limpo/sujo, undo, hidratação lenta) nunca leva conteúdo, undo, dirty ou save à raiz errada |
| 2 | A-02, A-06 | Salvar-e-fechar e fechar o app revalidam geração, identidade e dirty depois do await; Cancelar invalida a geração do fechamento; save tardio não fecha a janela; sem diálogos empilhados | Edição durante o save permanece e a aba fica aberta; cancelar com save pendente mantém a janela e os buffers depois que a resposta chega |
| 3 | A-03 | Ownership do pipe antes de publicar o token; o cleanup nunca toca o token de outro core; single-instance na UI como complemento | A segunda inicialização preserva o token vivo; reconectar e reiniciar funcionam (converter `second-core-proof`) |
| 4 | A-04 | Serializar saves internos do mesmo arquivo; validar versão/identidade na etapa final; documentar a garantia real contra escritores externos | Um escritor externo entre a checagem e o replace gera conflito ou preservação, nunca Ok silencioso (converter `rust-write-proof`) |
| 5 | A-05, Q-01, Q-02 | Gates de release em steps separados; smoke do bundle com leitores isolados; estabilizar esperas sem retries arbitrários | Falha injetada bloqueia build/draft; `pnpm test` completo verde reproduzível; nenhum teste comum abre um CLI real |
| 6 | B-01, B-02, B-04 | `unknown` explícito não herda; observação prevalece sobre o catálogo (contradição visível); contrato snapshot/delta com merge por janela | Critérios em `ProviderAccountContext-plano.md` |
| 7 | B-03, B-05 | ADR-0024 ProviderAccountContext; `allow_additional_billing` fora do `settings.set` genérico | Troca de conta invalida cota, atestados e cobertura; `true` é rejeitado no core |
| 8 | U-01 | Ícone HS aprovado em PNG/ICO/tamanhos do bundle | Exe, instalador, janela, taskbar e Alt+Tab mostram HS |
| 9 | U-02 | F11 com `setFullscreen`, permissão `core:window:allow-set-fullscreen`, comando localizado na paleta | Ida e volta preservam geometria, buffers e projeto; Snap continua no modo normal |
| 10 | Escopo | Reconciliar R.6 `dispatch.options/preview`, R.8 Routing Studio v1, R.12 E2E empacotado e R.13 revisão visual/benchmark com o PO | Cada item entregue ou explicitamente replanejado pelo PO; nenhum removido por ruling |
| 11 | S-01, S-02 | Revogar raiz removida; CSP restritiva; concessão de acesso a raízes | Teste de revogação; app funcional com CSP |

Roteiro de volta ao Gate: §9 da auditoria (11 cenários), no instalador final, com commit e hash registrados.

## 8. Direção de produto (não redesenhar)

- Três círculos de cota sempre no topo, ao lado da marca; busca à direita; controles operacionais no centro do rodapé.
- Painéis mostram o contexto da própria sessão; nunca simulam cotas independentes.
- Temas Midnight / Midnight Violet / Neon Abyss; Ice `#F3F3F3`; Space Grotesk / Inter Tight / JetBrains Mono; pt-BR / en / es; estados sem dado ("Indisponível nesta fase · vX.Y", nunca zero).
- Assinaturas variam por conta e por usuário. A assinatura pessoal do PO não é padrão global. Trocar Team por Plus não exige mexer em código. Fable e outros modelos futuros só entram por capacidade observada + cobertura verificada no contexto atual.

## 9. Restrições permanentes

- Sem push, merge em `main`, tag ou publicação sem autorização explícita.
- Não atualize CLIs nem mude configurações globais.
- Não rode probes ou despachos live de provedores em nome do app; testes usam fixtures e transportes isolados.
- Sem keep-alive ou consumo de cota para manter cache (ADR-0021).
- Preserve o guard de cobrança e os Gates.
- Não remova as instruções nem as skills do PO; não duplique junctions.

## 10. Primeira tarefa exata do Sol

**A-01: identidade de projeto no editor.**

1. Crie a branch local `v0.1-r/stabilize` a partir do tip de `v0.1-r/workspace`.
2. Mova o cenário A-01 de `docs/qa/audit-2026-12-08/editor-races.test.ts.txt` para um teste permanente em `apps/desktop/src/workspace/` (por exemplo, `ProjectIsolation.test.tsx`).
3. Atualize `installFakeFs` em `workspace/test-utils.ts` para indexar por raiz + caminho, e confirme que o teste **falha** no código atual.
4. Corrija a identidade:
   - key da aba e do editor = raiz + caminho (`EditorArea.tsx:48`);
   - `FileTab`/`FileViewer` recriam ou ressincronizam o documento quando a raiz muda (`FileTab.tsx:28-40,102`, `FileViewer.tsx:93-151`);
   - buffers, undo e destino de escrita chaveados por raiz;
   - a troca de layout não monta abas antigas sob a raiz nova.
5. Teste verde. Inclua os cenários de undo, buffer sujo e hidratação lenta.
6. Rode `pnpm typecheck`, `pnpm lint` e a suíte desktop completa.
7. Faça um commit e peça revisão independente em sessão nova.

Só então passe para A-02/A-06.

# Encerramento da implementação funcional

Branch `v0.1-r/stabilize`, base `054432d`. A migração 010 acrescenta o histórico de rewind, a assinatura de falhas e a associação das sessões manuais ao terminal. Os gates de execução e cobrança seguem as decisões vigentes da ADR-0024. A investigação da fonte de autorização continua em uma frente independente.

## Funcionalidades

| Requisito | Fluxo disponível e limites |
|---|---|
| T2.10b, T3.2 e T3.4 | Um coordenador Codex pode pedir escrita isolada para implementação. O pedido fica na fila e exige confirmação individual, prova da ação exata e revisão da política. A fila semiautônoma consome apenas pedidos de leitura. O bridge oferece resumo local de diff pelo script N0 e recebe uma revisão independente de Codex ou Claude, registrada como evidência. Para Claude com escrita, o bridge pede ao desktop uma decisão individual sobre `Edit` ou `Write`, com prévia sanitizada. Comandos, replay e operações fora da worktree são recusados. |
| T3.5 | A terceira falha consecutiva após envio, com a mesma assinatura de alvo, runtime, política e categoria, produz `task.impasse`. A automação de delegação para o alvo fica suspensa. O rewind pede confirmação nativa da prévia do Git, confere novamente o identificador da árvore e cria uma worktree limpa na base aprovada, com novo checkpoint. A worktree anterior com as alterações e o checkout principal ficam preservados. |
| T3.7 e ADR-0007 | O Terminal oferece um shell de projeto e abertura manual dos três CLIs permitidos pelo projeto em ConPTY. O histórico de Sessões reflete inicialização, saída, falha e interrupção. O coletor Claude opcional usa configuração exclusiva daquele processo e encadeia o comando statusLine encontrado no escopo do projeto ou do usuário, mantendo os arquivos originais. A execução lê um único snapshot sanitizado substituível por sessão. Cotas desse snapshot ficam como observação interativa. |
| T2.1, T2.2 e T2.7 | O Gemini Dock procura o atalho instalado da PWA pelo identificador publicado, quando é único e a opção de perfil está no padrão. O app confere um novo HWND, título e binário antes de encaixar. Sem uma PWA identificável, permanece disponível a abertura Chromium originária. |
| T3.6 e ADR-0021 | Calibração exige pares da mesma conta, workspace, geração, versão, runtime e alvo exato, com vínculo de retomada ao mesmo escopo. Perfis antigos sem esse vínculo deixam de ser elegíveis. Routing Studio permite configurar o limite de contexto. A evidência de pressão do Codex e a observação do statusLine ficam visíveis em Sessões. Afinidade exige calibração válida e pressão conhecida abaixo do limite no checkpoint. |
| DP-C06 | A atualização de catálogo já existente também lê páginas públicas de créditos Codex, preços Claude e preços API Astra e a tabela Terminal-Bench 4.1. Créditos e USD têm unidades distintas. A alteração vira um snapshot imutável, com rollback selecionável. A aba de Configurações identifica as fontes lidas. O Routing Studio distingue benchmark de esforço igual e benchmark de referência. As leituras públicas servem a estimativas e recomendações. |

Fontes utilizadas. [Créditos Codex](https://learn.chatgpt.com/docs/pricing) · [Preços Claude](https://platform.claude.com/docs/en/about-claude/pricing) · [Astra API](https://developers.openai.com/api/docs/models/gpt-6.2-astra) · [Terminal-Bench 4.1](https://www.tbench.ai/?efforts=all&version=4.1) · [Identificadores do Chromium](https://chromium.googlesource.com/chromium/src/%2B/refs/heads/main/extensions/common/constants.h#419)

## Pendências de implementação

- O coordenador permanece Codex. Papéis de análise, revisão e implementação podem ser delegados sob a política vigente. Claude integra revisão e solicitação de permissão. Coordenação nativa ACP e escrita por Antigravity continuam sem esse caminho.
- A atualização pública cobre as tabelas e unidades listadas. As tarifas sem campo público reconhecido conservam o último snapshot aprovado. Isso inclui preços Antigravity equivalentes às unidades do app e tarifas Codex que a tabela de créditos não discrimina. O manifesto curado continua disponível para esses campos.
- O registro interativo guarda o estado da sessão e métricas do coletor. Atribuição de turnos PTY a tarefas, Verify e cálculo de economia por turno permanece pendente. Sessões manuais não criam provas de admissão, estimativas de fatura ou eventos de quota autoritativos no Radar.
- O rewind volta à base aprovada em uma worktree nova, sem empregar `git stash` ou `git restore` no diretório que contém o resultado. Recuperação seletiva de arquivos ou commits do diretório preservado continua pelo Git do usuário.

## Homologação real

1. Instalar o NSIS em Windows descartável. Validar instalação sem dados anteriores, upgrade a partir da instalação atual com cópia do perfil de QA, rollback e desinstalação. Verificar os recursos do core, o coletor, a CLI, o WebView2 e as ACLs na instalação real.
2. Com a autorização tratada na frente independente, escolher um provedor e projeto descartável. Começar com leitura observada e comprovar o vínculo do alvo efetivo. Conferir fluxo nativo de cancelamento e retomada antes da bateria de escrita e contenção.
3. Para Claude, verificar o bridge de permissões com a CLI nativa, uma recusa e uma aprovação de edição isolada, e o encadeamento com statusLine existente. Para o Gemini, validar o encaixe da PWA instalada, inclusive em mais de um monitor e na matriz de escalas prevista no Gate.
4. Calibrar Warm Chats com amostras pareadas da conta de homologação. Confirmar o limite de contexto e a perda de elegibilidade após troca de conta, workspace ou geração. O número de economia divulgado pelo app continua sendo equivalente API baseado em tabelas públicas.

## Evidência da entrega

- Código em `d69fb69`. Passaram 1.025 testes JS/TS em 146 arquivos e 93 testes Rust. Lint, typecheck, Clippy, formatação Rust e `git diff --check` concluídos.
- O WebDriver 158.0.4370.61 passou 40 verificações sobre o payload extraído do NSIS. O cenário `AC-1` criou a tarefa `01M9H4W4XWANZ9J1Q4PSZ7B997`, executou Verify, recuperou o checkpoint `01M9H4WP8R5DZCRK6SRANE1KPP` após interrupção e continuou no run `01M9H4WQ3JF7CW2H9C7TFDNPSX`. O relatório foi regenerado após o reinício. O pacote também abriu e fechou o ConPTY com confirmação nativa e bloqueou chamadas forjadas de sessão e rewind. As leituras dos provedores ficaram desativadas.
- O teste com Git em diretório temporário exigiu revalidar a prévia após alteração de arquivo, preservou a worktree antiga e o checkout principal e gerou uma cápsula limpa. O teste MCP simulou revisão e escrita isolada na fila, com recusa de replay e de aprovação automática da escrita. O coletor standalone preservou somente as métricas e encerrou com código 0 diante de JSON inválido. Cinco invocações sem encadeamento mediram 124–158 ms no host de QA.
- Os extratores reconheceram 12 campos de créditos Codex, 23 de preços Claude, 6 de Astra e 11 modelos conhecidos na tabela Terminal-Bench. Essas fontes públicas foram exercitadas sem iniciar CLI de provedor.
- O NSIS Windows x64 sem assinatura Authenticode foi extraído como arquivo. SHA-256 `0e03073e2595a09cc2a89f026df21a28f1c864013d999ca2a949b662f2cef3ce`. O kit inclui a CLI empacotada com executável de transporte, o manifesto SHA-256, a evidência WebDriver e o diagrama Archify de Terminal e statusLine.

## Reprodução

```powershell
pnpm lint
pnpm typecheck
pnpm test
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
pnpm --filter desktop tauri build --bundles nsis
pnpm --filter @hs/cli pack --pack-destination <diretorio-do-kit>
node tools/e2e/release-webdriver.mjs <exe-extraido> <msedgedriver.exe> --fixture-runs --radar --operations --intelligence --planned
```

O roteiro WebDriver prepara banco, projetos Git e perfil WebView2 descartáveis. O teste utiliza o payload extraído do NSIS. Instalação e homologação com provedores são etapas separadas.

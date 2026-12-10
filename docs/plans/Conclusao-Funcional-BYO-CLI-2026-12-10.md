# Continuação funcional BYO-CLI

Base `aafa3e5`, branch `v0.1-r/stabilize`. Esta entrega mantém a distribuição open source, a instalação externa dos binários e a autenticação pelos clientes oficiais. O caminho anterior que avaliava Sign in with ChatGPT fica fora do plano atual por decisão do PO. A migração 008 é aditiva.

## Implementação e fronteiras de aceite

| Requisito | Fluxo disponível | Condição de homologação |
|---|---|---|
| T2.4 e ADR-0002 | Codex App Server com catálogo paginado, guard de chamadas financeiras, sandbox explicitamente conferido, cancelamento e retomada de uma thread nativa identificada | A descoberta disponível na versão 0.173.0 ainda não vincula de modo suficiente o workspace, a cobertura por alvo e a franquia ordinária. A cópia de contexto entre provedores segue pelo checkpoint |
| T2.5 e ADR-0004 | Claude Code stream-json com as restrições da M0, `--resume`, cancelamento por `control_request` e conferência do modelo que efetivamente consumiu tokens | A M0 registrou divergência entre o modelo configurado e o consumido. A checagem após o turno é evidência, e a admissão real segue bloqueada enquanto faltar prova anterior ao envio |
| T2.6 e ADR-0003 | ACP é o transporte primário do Antigravity. Negocia sessão, modo, modelo e esforço, recebe eventos, cancela e oferece `session/load` quando suportado. Quota e descoberta de modelos usam comandos separados, sem prompt | Os gates de retomada 5/5 e contenção com escrita continuam aplicáveis. Um bucket de cota não comprova identidade ou cobertura do alvo |
| ADR-0005, 0006 e 0024 | Onboarding do Codex e Claude inicia somente o login oficial após diálogo nativo explícito. A atestação de excedentes é vinculada ao projeto e à geração autenticada quando há identidade confiável. Perfis pessoais têm escopo próprio quando o adaptador informa explicitamente essa condição | Sessão observada, atestado ou rótulo de plano não substituem a prova adicional de inclusão. O Antigravity mantém o login pelo cliente oficial. Nenhuma busca de credenciais nativas ou configuração de cobrança foi introduzida |
| T3.1 e revisão de escrita | Perfil isolado exige evidência própria e confirmação de turno. A worktree conserva as alterações de uma tentativa concluída e pode ser adotada para revisão. O resultado revisado entra no Git por uma branch local apontando para o commit aprovado | Produção mantém o perfil com escrita bloqueado. O teste local exerce autorização e alterações por um transporte controlado. Aprovações interativas de ferramentas fora do perfil isolado e testes nativos de kill/resume ainda faltam |
| DP-C01 e continuidade | O core reavalia a fila persistida no projeto ativo, agrupa solicitações concorrentes de leitura ao mesmo adaptador, emite o estado observado e pode despachar uma retomada ou transferência somente leitura com autorização nativa de uso único. O pacote, alvo, conta, workspace, geração, política e prazo ficam vinculados à autorização | Sem prova atual de cobertura e cota não há envio. Mudança de contexto invalida o consentimento. Após reinício, a nova geração exige nova observação e consentimento quando o vínculo anterior não pode ser comprovado. Trabalhos pendentes continuam visíveis |
| DP-C04 e DP-C06 | Snapshots locais de catálogo, atualização manual e atualização em segundo plano por adesão. Votos opcionais podem ser corrigidos, retirados ou limitados ao projeto. A pontuação pessoal só ordena entre destinos já elegíveis | Preços continuam na tabela versionada existente. A atualização automática do preço requer um feed ou extrator validado por provedor. Modelos sem leitura nativa ou identidade equivalente permanecem desconhecidos |
| T2.2, T2.7 e T2.9 | Inbox persistida por projeto, importação explícita com redação de credenciais, pré-voo local com orçamento e Prompt Lab. Usar um rascunho carrega texto no compositor. Gemini Web abre pelo navegador do sistema | O atalho de importação está na janela do app. O encaixe Win32/DWM, a captura global e a montagem de contexto por arquivos ainda faltam |
| T2.10b e T3.4 | O painel do Orquestrador permite preparar manualmente uma delegação somente leitura. O core confere papel, classe, orçamento, política e independência de revisão. Cada tentativa passa pela confirmação nativa | A ponte MCP de delegação pelo coordenador, aprovação interativa de ferramentas e o modo semiautônomo com escrita continuam pendentes |
| DP-C09 e WC | Contadores verificados de uso alimentam a atividade Sessões e Insights. Uso de cache observado e possibilidade de retomada continuam independentes. A retenção existente protege contexto ativo e dados de continuação | Calibração de Warm Chats, estimativas de economia, Terminal PTY, rebobinamento de ferramentas e a cobertura integral do Gate continuam pendentes |

## Verificação operacional

O fluxo de teste integrado usa o executável Windows com banco, projeto Git e WebView isolados. Nenhum provedor real é consultado no teste. A suíte do core usa os registros promovidos pela M0 e transportes simulados para conferir negociação ACP, autorização de escrita, resultados em worktree, transferência automática por cota e feedback atribuível. A aprovação de uma fixture não encerra os testes nativos 5/5.

Comandos de reprodução:

- `pnpm test`
- `cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml`
- `pnpm --filter @hs/cli build:native` e `pnpm --filter desktop tauri build --no-bundle`
- `node tools/e2e/release-webdriver.mjs <harness-studio.exe> <msedgedriver.exe> --fixture-runs --radar --operations --intelligence --planned`

## Próxima decisão do PO

A homologação deve começar com um único contexto BYO-CLI verificável, créditos adicionais desativados pelo titular e um projeto Git descartável. A prova tem de cobrir o modelo, esforço e tier efetivos antes do turno. Somente depois cabe autorizar o ensaio de leitura. A escrita exige a bateria de interrupção, recuperação sem duplicação e validação da fronteira do sandbox. Nenhum login, turno real ou alteração financeira foi realizado no desenvolvimento deste lote.

[ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md) · [Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) · [Antigravity CLI](https://antigravity.google/docs/cli/reference/)

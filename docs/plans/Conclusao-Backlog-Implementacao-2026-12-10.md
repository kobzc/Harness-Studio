# Conclusão do backlog de implementação

Branch `v0.1-r/stabilize`, base `1465c0e`. Este lote revisa as pendências do handoff anterior contra o plano v3, a visão v4, as gravações da M0 e o pacote Neon `8eff168`. A migração 011 é aditiva. A frente de autorização e os critérios vigentes do Gate permanecem independentes.

| Requisito | Implementação validável sem sessão real | Aceite nativo pendente |
| --- | --- | --- |
| T2.10, T2.10b, T3.4 e Neon B3 | O Dispatcher aceita o coordenador exato da política para Codex, Claude e Antigravity. ACP recebe o servidor MCP stdio por sessão, como em P12. O processo local encaminha para o bridge loopback do turno e para de responder quando a capacidade expira. O bridge valida tarefa, checkpoint, artefato sanitizado e intervalo de bytes. Revisão independente, orçamento, consentimento e escrita individual continuam no core. | Exercitar MCP com as versões reais, incluindo negociação ACP e disponibilidade das ferramentas no perfil Claude restrito. |
| T3.2, ADR-0003 e Neon B9 | Antigravity negocia modo `default`, modelo e esforço antes do envio em escrita isolada. Pede confirmação nativa por edição ou exclusão declarada com prévia e caminhos confinados. Aceita apenas a opção de uso único. Um evento de mutação concluída sem aprovação correspondente requer reconciliação. A aprovação usa a revisão autenticada do momento do despacho. | Conferir a forma efetiva dos pedidos de permissão, contenção, cancelamento e retomada na bateria da M0. O gate de escrita de produção continua fechado. |
| T2.3, T3.7 e C02 | Em Sessões, o usuário atribui um turno concluído a uma tarefa e informa o resumo. O registro preserva a identidade da sessão e a impressão da árvore Git sem capturar o transcript. Verify requer confirmação nativa, confere a árvore registrada, grava a prova vinculada ao turno e a inclui no relatório. Diferentes tarefas e árvores não herdam a verificação. | Exercitar o mesmo fluxo durante um uso manual autorizado de cada CLI. Atribuição explícita identifica o relato do usuário, sem atribuição automática de tokens ou tempo ao provedor. |
| T3.5 | Depois do rewind, o Agent Dock lista arquivos elegíveis da worktree preservada. A seleção tem prévia de cópia ou exclusão e confirmação nativa. A aplicação cria uma terceira worktree na mesma base, valida as duas árvores e registra checkpoint e cápsula novos. Preserva os dois diretórios anteriores e o checkout principal. | Verificar o diálogo e os casos de filesystem na matriz Windows do Gate. A recuperação cobre o conteúdo de arquivos regulares do diretório preservado, em até 40 caminhos e dentro dos limites de tamanho. |
| DP-C09 e Neon A5 | Inventário mostra alertas para banco com WAL e para contexto do projeto, além de prévia de compressão de até 100 notas candidatas. A prévia aplica as mesmas proteções do arquivamento reversível e não altera dados. | Verificar os indicadores e os cenários de volume em perfil com dados representativos. |

O recorte operacional deste lote usa as aprovações existentes e o registro BYO-CLI. O auditor físico de todos os artefatos, o grafo completo de retenção, a manutenção corretiva de WAL e a expansão para quatro ou mais provedores são incrementos do plano Neon com critérios próprios. A prévia de notas e os alertas aqui entregues não completam A4–A8 nem F1–F3. Os campos de preços sem fonte pública equivalente continuam no manifesto curado.

## Conferência dos requisitos existentes

- DP-C01 a C03. Fila, checkpoint, recuperação, transferência entre harnesses e o registro operacional seguem pelo core. O MCP usa as mesmas referências persistidas e mantém contexto essencial e artefatos limitados à tarefa.
- DP-C04 a C06. Routing Studio continua usando política, feedback e benchmark com recorte de esforço. Insights e relatórios usam a versão de preços registrada, e a atualização mantém rollback e unidades distintas. Essas superfícies independem da prova de cobertura.
- DP-C07 e C08. A abertura manual de CLI, a descoberta e o login oficial continuam no onboarding existente. A coordenação passa pelos três adaptadores atuais. Os critérios próprios para adicionar um quarto provedor continuam no plano.
- DP-C09. RAM, banco com WAL, notas e cache continuam apresentados separadamente. O arquivamento é reversível e usa a elegibilidade do core para proteger decisões, dependências, evidências e tarefas que ainda precisam de continuidade.

## Roteiro de homologação

1. Extrair e conferir o NSIS candidato e seus hashes. Numa VM descartável, verificar instalação limpa, atualização, rollback e desinstalação com cópia do perfil de QA.
2. Exercitar o fluxo de atribuição de turno em cada CLI e verificar o vínculo no relatório antes e depois do reinício. Executar a matriz Win32 de seletor nativo e recuperação seletiva.
3. Após a frente de autorização liberar um alvo explícito, executar a bateria de leitura, coordenação, contenção, permissão individual, cancelamento e recuperação da M0. Os testes deste lote usam somente fixtures de provedor.

## Evidência da entrega

- Código em `6407061`. Passaram 1.029 testes JS/TS em 147 arquivos e 93 testes Rust, além de lint, typecheck, Clippy, formatação Rust e `git diff --check`.
- O WebDriver 158.0.4370.61 passou 41 verificações sobre o conteúdo extraído do NSIS, com leituras de provedores desativadas. A tarefa `01M9HACB88512G8CK8Z42YW9VF` recebeu o turno de fixture `01M9HACJQKA8RB3J5CVCFXHEDA`. Sessões abriu o diálogo nativo, Verify gravou a prova `01M9HACMMXR90P15G4KJAYK5AR` e o relatório recuperou os dois identificadores após reiniciar. O cenário também recuperou o checkpoint `01M9HACW0P92D4YD6M7KG8NACB` e concluiu a transferência no run `01M9HACWN6BQ3R7N73C79TT1Y9`.
- Fixtures exercitaram a coordenação por Claude e Antigravity, a fronteira MCP stdio, a aprovação de edição com a revisão do lançamento e a rejeição de replay e de comando. O teste Git recuperou só o arquivo selecionado e confirmou que os diretórios anteriores e a árvore do projeto permaneceram intactos.
- O NSIS x64 sem assinatura Authenticode contém o core, o coletor statusLine e a ponte MCP stdio. SHA-256 `842de3956735e9f32bc35d6c8f0a53736312bcc905bc0900791deafa638b7f2d`. A instalação em uso foi preservada.

## Reprodução

```powershell
pnpm lint
pnpm typecheck
pnpm test
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
pnpm --filter desktop tauri build --bundles nsis
node tools/e2e/release-webdriver.mjs <exe-extraido> <msedgedriver.exe> --fixture-runs --radar --operations --intelligence --planned
```

Referências locais. [Handoff](../handoff/NEXT_SESSION_HANDOFF.md) · [Plano v3](./Harness-Studio-Plano-de-Implementacao-v3.md) · [Visão v4](../spec/Harness-Studio-Visao-e-Requisitos-v4.md) · [Decisões canônicas](./Decisoes-de-Produto-Inteligencia-e-Experiencia-2026-12-09.md) · [Resultado Antigravity M0](../m0/antigravity-results.md) · [Resultado Claude M0](../m0/claude-results.md)

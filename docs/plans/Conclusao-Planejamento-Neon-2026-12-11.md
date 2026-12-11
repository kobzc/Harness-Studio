# Conclusão do planejamento integrado do Neon

Branch `v0.1-r/stabilize`, base `f5b0004`. A migração 012 acrescenta o catálogo de artefatos, as referências de proteção e o journal de retenção. Este lote acompanha os incrementos A4–A8 e F1–F3 do plano aprovado. [Plano executável do Neon em `8eff168`](https://github.com/kobzc/Harness-Studio/blob/8eff168/docs/plans/plano-integrado-2026-12-09/06-plano-executavel-sol.md)

## Rastreabilidade

| Incremento e aceite DP-C09 | Implementação e evidência |
| --- | --- |
| A4 · #1 e #11 | O auditor percorre o diretório de dados, contabiliza aliases físicos uma vez e reconcilia totais por projeto, categoria e sessão. O total compartilhado inclui o volume sem índice. A auditoria aplica os limiares configuráveis e avisa sem remover arquivos. A medição Win32 informa o working set do desktop e dos filhos gerenciados, memória privada dos filhos e horário. |
| A5 · #2 a #5 | As referências persistidas e o estado atual da tarefa e da sessão protegem material aberto ou em continuidade. O usuário pode fixar artefatos e vincular uma proteção de decisão ou ADR. Evidência recente de Verify fica protegida durante a janela configurada. A prévia lista as razões e mantém os arquivos intactos. |
| A6 · #6 a #10 | A operação revalida as proteções dentro da transação, usa estágio com `fsync` e promove o conteúdo sem substituir arquivos existentes. A cópia é verificada por SHA-256 antes da limpeza. O startup trata operações interrompidas pelo journal. A limpeza aceita só classes reconstruíveis. A expiração requer adesão e duas confirmações nativas, preservando o ponteiro e o hash. Os scripts de mutação N0 exigem a via de confirmação de Armazenamento e ficam fora da delegação MCP. |
| A7 · #12 | O gravador NDJSON respeita backpressure, segmenta, sinaliza descarte restrito a linhas verbosas marcadas e falha explicitamente quando falta espaço para evidência indispensável. A pré-checagem bloqueia novas gravações pesadas com espaço insuficiente. SQLite usa checkpoint passivo e compactação incremental quando disponível. `VACUUM` completo revalida atividade e espaço livre de pelo menos 2,2× os bytes do banco e WAL. |
| A8 · #13 e #14 | Configurações mostra disco, RAM, contexto e cache em quatro cartões. A área inclui prévia, confirmação nativa, política, manutenção, journal e orientação de backup. Zero-Cota consulta os recursos locais, informa a origem e a data da leitura e usa 0 tokens. O catálogo cobre português, inglês e espanhol. |
| F1 | Registro central de manifestos e leitores de quota, com uso pelo scheduler, pelo resumo de Insights e pelo roteamento local. O quarto slug de fixture entra sem alterar a enumeração de autorização existente. Openbot, Grok e Cursor permanecem candidatos de pesquisa. |
| F2 | Os três círculos oficiais continuam junto à marca. `+N` aparece para provedores adicionais validados com quota. A fixture abre a lista de quotas com Enter e fecha com Escape. |
| F3 | Checklist reutilizável de admissão para um futuro provedor. A suíte cobre escrita em perfil read-only, prova de parada, quota em três estados, deduplicação de tokens e proteções de credenciais e cobrança. A verificação é por mocks. [Template de mini-Gate](../adr/template-novo-provedor-m0.md) |

## Operação e limites

- O inventário soma os tamanhos dos arquivos regulares encontrados no diretório de dados. Windows pode alocar uma quantidade diferente devido à compressão do volume, arquivos esparsos e tamanho dos clusters. A interface informa itens pulados. Pastas externas, links de redirecionamento e o checkout original ficam fora da varredura.
- A soma dos working sets pode contar páginas compartilhadas. Navegadores externos e processos inacessíveis ficam fora da amostra. O cache usa a métrica observada de Insights. A ocupação de contexto usa as sessões e os registros de contexto do projeto.
- O arquivamento automático fica desativado por padrão. Quando ativado, trabalha em lotes pequenos. A expiração é explícita. O arquivo reside no volume da aplicação e requer backup separado. Registros antigos sem catálogo permanecem no inventário físico. O startup tenta vincular até 500 referências legadas de logs de Verify e scripts.
- O artefato candidato permanece separado da instalação existente. A revisão independente exigida para as garantias de contagem, retenção e integridade continua pendente, assim como instalação limpa, atualização e desinstalação em Windows descartável. O Gate v0.1-R permanece aberto. A autorização de provedores segue na frente independente. Este lote usa fixtures e nenhuma sessão real.

## Evidência da entrega

- Código em `965112b`. Passaram 1.047 testes JS/TS em 151 arquivos e 93 testes Rust, além de lint, typecheck, formatação Rust, Clippy com avisos tratados como erros e `git diff --check`.
- O WebDriver 158.0.4370.61 passou 43 verificações do payload extraído do NSIS, com leituras de provedores desativadas. Confirmou a equação do inventário, os quatro cartões de recursos, a medição nativa de RAM, os três círculos, a resposta Zero-Cota e o arquivamento e a restauração de um arquivo de prova com confirmação nativa e bytes idênticos.
- A rodada também pausou a tarefa AC-1, transferiu para Codex de fixture, interrompeu o core, recuperou o checkpoint e concluiu com Claude de fixture. O relatório após reabrir o app conservou o checkpoint e as provas de Verify.
- O NSIS x64 sem assinatura contém o aplicativo, o core, o coletor statusLine e a ponte MCP stdio. SHA-256 `ab08a3927c5302aeb09626a737db0a2ae5a7db3f4fa72c24bb5fec853a197e07`. O kit inclui o instalador, o checksum, o relatório WebDriver e o fluxo de recuperação validado pelo Archify.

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

[Handoff](../handoff/NEXT_SESSION_HANDOFF.md) · [Política DP-C09 do Neon](https://github.com/kobzc/Harness-Studio/blob/8eff168/docs/plans/plano-integrado-2026-12-09/04-armazenamento-memoria-e-retencao.md)

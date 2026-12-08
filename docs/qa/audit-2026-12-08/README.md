# Evidências da auditoria independente — 2026-12-08

Base: v0.1-r/workspace @ 6dfc9bddd798aec182474dcc8d94976be6bc356a.

## Execuções

- vitest-existing.log: 966 testes, 961 passaram e 5 falharam; excluído **/bundle-smoke.test.ts para evitar CLIs reais.
- vitest-targeted.log: apenas os quatro arquivos que falharam, 1 worker e sem paralelismo entre arquivos; 35/35 passaram.
- editor-reproduction.log: dois cenários novos com componente/store real e filesystem em memória; ambos demonstraram falhas (A-01 e A-02).
- second-core-reproduction.log: token da primeira instância removido depois de uma segunda inicialização no mesmo pipe (A-03); nenhum token é impresso.
- rust-write-reproduction.log: crate temporário incluiu read.rs/write.rs originais; o teste adicional mostrou atualização externa substituída silenciosamente (A-04); cargo exit 101 por asserção, não por compilação.
- typecheck.log, biome.log, cargo-test.log, cargo-clippy.log e checks.json.txt: verificações da base auditada.
- billing-results.json.txt: quatro avaliações sintéticas; não afirmam cobertura comercial de modelos.

Os logs foram copiados das execuções e tiveram somente sequências ANSI de cor removidas. Datas/saídas são as do processo. Mensagens NativeCommandError em logs de programas nativos podem representar apenas stderr do Windows PowerShell; o código de saída foi capturado separadamente e é a referência de sucesso.

## Reproduzir

Os arquivos com sufixo .txt são fontes de prova arquivadas, para não entrarem acidentalmente na compilação/lint do aplicativo. Copie/remova o sufixo em diretório temporário adequado. Não rode probes de modelos reais.

1. Editor: a reprodução já instalada durante a auditoria fica em apps/desktop/.superpowers/independent-audit/. Do root, use:
   pnpm exec vitest run --config apps/desktop/.superpowers/independent-audit/vitest.config.mts
   O config usa jsdom, setup do desktop e alias @audit-src. As cópias editor-races.test.ts.txt e editor-vitest.config.mts.txt preservam o cenário.
2. IPC: copie second-core-proof.mjs.txt para TEMP com extensão .mjs; rode Node com --import ./tools/m0/src/ts-register.mjs, caminho do script e caminho do repositório como argumento. Somente DB, pipe e token temporários.
3. Rust: execute rust-write-proof.ps1 com o caminho do repositório. O script gera crate e target em TEMP, usa dependências existentes com --offline, inclui módulos originais, executa um teste e remove TEMP. Exit 101 com a asserção de conflito/preservação é a regressão conhecida; falha de dependência/compilação não confirma o defeito.
4. Billing: do root, passe billing-proof.mjs.txt por stdin a node --import ./tools/m0/src/ts-register.mjs --input-type=module. Só parsers e guard puros, com payloads artificiais.

As provas não são correções. Ao corrigir, transforme cada cenário relevante em teste permanente no pacote apropriado e use fonte de arquivos indexada por raiz+caminho. Não importe fixtures do protótipo para produção.

# ADR-0009 — Persistência Local (`node:sqlite` WAL + Raw NDJSON Redigido)

- **Status:** Proposta (aguardando aprovação no Gate M0)
- **Data:** 2026-12-04

## Contexto

O daemon `harness-core` precisa persistir estado relacional (projetos, políticas de roteamento versionadas, tabelas de preço, tarefas, locks de worktree, runs, ledger de tokens com `dedup_key`, snapshots de cota, verificações vinculadas ao SHA, cápsulas de handoff, capacidades e rascunhos) além do rastro bruto completo de cada execução para auditoria, depuração e replay offline.

No Windows 11, depender de addons nativos compilados com `node-gyp` (como `better-sqlite3`) cria falhas frequentes de instalação ou exige toolchain C++ no ambiente do usuário. Por outro lado, o Node.js ≥ 24.14 já traz `node:sqlite` (`DatabaseSync`) embutido na distribuição oficial.

## Decisão

1. **Banco relacional embutido via `node:sqlite` (`DatabaseSync`):** usar `node:sqlite` em modo **`WAL`** (`journal_mode=WAL`), isolado atrás da camada `packages/core/src/db/{sqlite.ts, migrate.ts, repos/}`, executando o core com `--disable-warning=ExperimentalWarning`.
2. **Migrações versionadas e constraints de integridade no schema:** manter tabela `schema_migrations` e impor invariantes diretamente no SQLite (`CHECK` impedindo números em cotas `unavailable` / `not_applicable`, `CHECK` exigindo `reason` em `unavailable`, `UNIQUE` em `dedup_key` do `token_ledger`, chaves compostas em `capabilities` e `price_tables`).
3. **Raw NDJSON redigido como fonte de auditoria imutável:** toda sessão gravada em disco vai para `%LOCALAPPDATA%\HarnessStudio\raw\<aaaa-mm-dd>\<run-id>.ndjson` no formato `{"t", "dir", "line"}` através de `NdjsonRecorder` com `redact()` obrigatório na borda, garantindo ponteiros `raw_ref` estáveis a partir do banco sem jamais armazenar segredos ou tokens de API em claro.
4. **Localização única dos dados locais:** `%LOCALAPPDATA%\HarnessStudio\` (`harness.db`, `core.token`, `raw\`, `inbox\`, `logs\`), preservando suporte a caminhos Unicode/espaços no Windows.

## Consequências

- **Positivas:**
  - Zero dependência de compilação nativa (`node-gyp`) para o banco relacional em máquinas Windows.
  - Modo WAL permite leituras rápidas concorrentes pela UI/CLI durante escritas do core sem travar o loop de eventos.
  - Rastro NDJSON redigido permite depuração pós-incidente e promoção de novas fixtures de contrato (M0.6) sem vazar credenciais.
- **Negativas / Trade-offs:**
  - Exige Node.js ≥ 24.14 (validado pelo supervisor Rust no startup).
  - Isolamento atrás de `db/sqlite.ts` é obrigatório para facilitar futura migração caso alguma API de `node:sqlite` evolua entre versões do Node.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **`better-sqlite3` ou `sqlite3` (addons C++ nativos)** | Atrito de ABI/compilação nativa no Windows e complicação de distribuição para usuários BYO-Node. |
| **Arquivos JSON soltos no disco para estado transacional** | Sem atomicidade transacional, sem `UNIQUE`/`CHECK` para evitar duplicação no ledger, e baixa performance em consultas agregadas. |
| **Gravar apenas resumos no banco sem raw NDJSON** | Impossibilita auditar falhas de normalização, `schema drift` de `/usage` ou reconstruir eventos brutos após erro do parser. |

## Evidências M0

- Gravador NDJSON redigido testado em [`packages/core/src/raw/ndjson-recorder.test.ts`](../../packages/core/src/raw/ndjson-recorder.test.ts) e [`packages/core/src/raw/redact.test.ts`](../../packages/core/src/raw/redact.test.ts).
- Contrato do schema SQLite v1 documentado em [`docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md`](../plans/Harness-Studio-Plano-de-Implementacao-v2.md) (seção D.2).

# Ferramentas da Fase M0 (`@hs/m0-tools`)

Utilitários reproduzíveis para validação dos adaptadores e contratos na fase **M0** no Windows 11, executando sempre contra um repositório sandbox descartável e gravando evidências anonimizadas.

## Estrutura de pastas em `C:\hs-poc\`

- `C:\hs-poc\sandbox\` — repositório TypeScript mínimo e determinístico criado pelo `make-sandbox.ts`, com módulos compartilhados (`contracts/order`, `billing`, `shipping`, `catalog`), testes nativos `node:test` e commit inicial no Git. Nunca execute probes contra repositórios reais.
- `C:\hs-poc\evidence\<YYYY-MM-DD>\` — diretório de evidências do dia (gerado por `evidenceDir(date)`), contendo gravações NDJSON redigidas (`codex-<cenário>.ndjson`) no formato D.6 (`{ t, dir, line }`) e resumos estruturados (`codex-<cenário>.summary.json`).
- `C:\hs-poc\schemas\codex-0.173.0\` — schemas JSON gerados offline por `codex app-server generate-json-schema`.

## Como criar/recriar o sandbox

```powershell
node --import ./tools/m0/src/ts-register.mjs tools/m0/src/make-sandbox.ts --force
node --test C:\hs-poc\sandbox\src\order.test.ts
```

Opções suportadas:

- `--dir <caminho>` — cria o sandbox em um diretório alternativo (padrão: `C:\hs-poc\sandbox`).
- `--force` — limpa e recria o diretório de destino caso já contenha arquivos.

## Segurança de cota e execução dos probes Codex (`codex-probe.ts`)

1. **Bloqueio de cobrança e credenciais:**
   - Os processos filhos usam `buildChildEnv` (allowlist + denylist removendo `*_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_BASE_URL`, etc.).
   - O cliente JSONL usa `guardedPeer(peer, FORBIDDEN_CODEX_METHODS)` para bloquear `account/rateLimitResetCredit/consume` e `account/sendAddCreditsNudgeEmail` antes de qualquer escrita em stream.
   - Todas as linhas (`in`, `out`, `err`) gravadas pelo `NdjsonRecorder` passam por `redact()` antes de ir para o disco.
2. **Proteção explícita de cota (`--confirm-quota`):**
   - Cenários somente de leitura / sem turno (`P1`, `P2`, `P11`, `P12`, `N3`, `N4` e `--scenario readonly-only`) não iniciam turnos de modelo.
   - Qualquer cenário que dispara `turn/start` (`P3`–`P10`, `N1`, `N2` ou `--scenario all`) é **recusado com código de saída diferente de zero** se `--confirm-quota` não for informado explicitamente.

Exemplos de uso (executar apenas quando o Codex CLI já estiver autenticado pelo usuário e com autorização para gastar cota quando aplicável):

```powershell
# Apenas cenários sem turno de modelo
node --import ./tools/m0/src/ts-register.mjs tools/m0/src/codex-probe.ts --scenario readonly-only --date 2026-12-03

# Cenário específico com turno (requer --confirm-quota)
node --import ./tools/m0/src/ts-register.mjs tools/m0/src/codex-probe.ts --scenario P3 --confirm-quota --date 2026-12-03

# Todos os cenários (requer --confirm-quota)
node --import ./tools/m0/src/ts-register.mjs tools/m0/src/codex-probe.ts --scenario all --confirm-quota --reps 5
```

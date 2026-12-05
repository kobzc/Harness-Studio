# ADR-0003 — Adaptador Google Antigravity (`agy acp` + `agy -p` Headless)

- **Status:** Aprovada com ressalvas (Gate M0 — 2026-12-04)
- **Data:** 2026-12-04

## Contexto

Para integrar o Google Antigravity dentro dos termos da Cláusula 6 (`antigravity.google/terms`, revisão 01/12/2026), era necessário definir o papel de cada modalidade oficial do binário `agy` (`1.5.23`): servidor ACP (`agy acp --stdio`, servidor `1.5.24`) versus modo headless (`agy -p --output-format stream-json|json`).

Antes da M0.4, havia duas incertezas críticas: (a) se `agy acp` emitia telemetria de tokens por turno (`usage_update` / `promptResult.usage`) e anexava servidores MCP por sessão (`mcpServers`), e (b) como garantir comportamento estritamente `read-only` no headless e ler `/usage` sem poluir conversas.

## Decisão

1. **Modalidade primária (`agy acp` — servidor `1.5.24`):** usar `agy acp --stdio --sandbox` para sessões interativas, edições com aprovação (`session/request_permission`), modo somente leitura interativo (`mode: "plan"` / negação na aprovação) **e também para runs medidas com MCP (`harness-bridge`)**, uma vez que a M0.4 comprovou que o ACP suporta `turnTokenUsage` (`P8`: `usage_update` + `promptResult.usage`), `session/cancel` (`28 ms`, `P7`), diffs estruturados (`P6`), `mcpServers` em `session/new` (`P12`) e listou modelos 3P (`P11`).
2. **Modalidade complementar (`agy -p` headless — CLI `1.5.23`):** usar `agy -p` headless para:
   - leitura de cota e créditos em processo próprio (`agy -p "/usage" --output-format json` e `"/credits"`, com `num_turns: 0` e `zeroNewConversations: true`);
   - execuções headless de medição/leitura sem necessidade de MCP dinâmico via `--settings` (que falhou em `P12` com `unknown setting "mcpServers"`).
3. **Regra obrigatória de read-only no headless:** toda execução headless com `permissionProfile: 'read-only'` **deve** passar `--mode plan --sandbox` explicitamente, pois o teste `N3` comprovou que `--sandbox` sozinho (`permission_mode: "request-review"`) permite `write_file` dentro do workspace.
4. **Proibição do SDK Python do Antigravity:** descartado explicitamente para uso com assinatura (além de fora do stack Node/TS).
5. **Regras de formato e normalização:** usar `{"event":"user","message":{"role":"user","content":"..."}}` com `-p=` no fim do `argv` em multi-turno `stream-json`; em headless, calcular delta sobre `result.usage` acumulado (`result[t] - result[t-1]`); no ACP, usar `promptResult.usage` (por turno) mantendo `usage_update` apenas para exibição ao vivo de contexto.

## Consequências

- **Positivas:**
  - `agy acp` elimina a principal limitação temida antes da M0: não há necessidade de abrir mão de `turnTokenUsage` nem de `mcpAttach` ao usar aprovações via ACP.
  - Leitura de `/usage` em 3/3 amostras confirmou estabilidade total de schema e zero criação de conversas fantasmas.
- **Negativas / Trade-offs:**
  - É preciso manter dois fluxos no adaptador Antigravity (ACP JSON-RPC e headless `stream-json`/CLI `/usage`) porque o servidor ACP `1.5.24` não expõe leitura de cota da conta (`quotaRead` / `creditBalanceRead`).
  - Modelos 3P listados em `agy models` e `session/new` (`claude-opus-5-5`, `claude-sonnet-5-5`) compartilham bucket separado (`3p-weekly` / `3p-5h`) com cota mais restrita (`4%` restante observado em `P1`), exigindo atenção explícita de cobertura/cota no Dispatcher.

## Alternativas Rejeitadas

| Alternativa | Motivo da rejeição |
|---|---|
| **SDK Python do Antigravity com assinatura** | Proibido pela matriz de conformidade (Spec §2) e incompatível com o daemon Node/TS. |
| **Apenas `agy -p` headless para tudo (incluindo escrita e MCP)** | Headless não possui aprovação interativa (`interactiveApprovals: unsupported`), falhou ao anexar `mcpServers` via `--settings` (`P12`) e exige `--mode plan` para bloquear `write_file` (`N3`). |
| **Chamar `/usage` dentro de `--input-format stream-json`** | Rejeitado nativamente pelo CLI com `exitCode: 2` (`N2`). |

## Ressalvas do Gate M0 (Condições Obrigatórias)

- **Ressalva #1 — Cobertura 5/5 de interrupção e retomada:** a retomada `1/1` em modo somente leitura observada em `P4`/`P10` (`--conversation`) foi aceita **temporariamente** no Gate M0 e **não** representa cumprimento integral do critério `5/5` por caminho usado.
  - **Pré-condição para v0.2 (`T2.6`):** executar e aprovar bateria **5/5 de retomada em modo somente leitura** antes de ativar o despacho do Antigravity.
  - **Pré-condição para v0.3 (`T3.2`):** executar e aprovar bateria **5× `kill mid-turn + resume` em modo escrita sem escrita duplicada** antes de habilitar execução com escrita no Antigravity.

## Evidências M0

- Relatório completo M0.4: [`docs/m0/antigravity-results.md`](../m0/antigravity-results.md) (`P1`–`P13`, `N1`–`N4`).
- Payloads reais de `/usage` ×3 e `/credits`: `C:\hs-poc\evidence\2026-12-04\agy-P1-*.json`.
- 5 fixtures promovidas (`single-turn`, `multi-turn`, `resume`, `interrupt` ACP, `quota-read`): `fixtures/antigravity/1.5.23/`.

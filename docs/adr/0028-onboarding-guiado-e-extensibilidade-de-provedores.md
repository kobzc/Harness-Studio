# ADR-0028: Onboarding Guiado de Assinaturas e Extensibilidade de Provedores

- **Status:** Proposta (2026-12-09 — aguardando revisão independente e aprovação do PO)
- **Data:** 2026-12-09
- **Complementa / Reconcilia:** ADR-0001 (Processos), ADR-0005 (Autenticação), ADR-0011 (Distribuição), ADR-0024 (Contexto Autenticado de Provedor)
- **Decisões de produto associadas:** DP-C07, DP-C08

## Contexto

Dois objetivos estratégicos entram em cena na evolução do Harness Studio:
1. **Reduzir atrito de entrada sem quebrar segurança (DP-C07):** hoje o usuário precisa descobrir por fora quais CLIs instalar, como autenticar cada assinatura e por que um provedor aparece bloqueado. Ao mesmo tempo, ADR-0005 proíbe terminantemente que o Harness Studio custodie credenciais, leia arquivos privados de token (`~/.codex/auth.json`, `~/.claude/.credentials.json`, etc.) ou embuta telas de login em WebView.
2. **Preparar o produto para crescer além de 3 provedores (DP-C08):** no commit `89e46c3`, `PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const` está fixo em `@hs/protocol` (`ids.ts`, `insights.ts`), `packages/core` (`rpc/methods.ts`, `telemetry/quota/scheduler.ts`) e UI (`QuotaOrbs`). Futuros provedores (como Openbot, Grok ou Cursor — registrados apenas como **candidatos de pesquisa**, sem promessa de suporte) exigiriam mudanças invasivas se os contratos permanecerem engessados a exatamente 3 chaves fixas.

## Decisão

### 1. Reconciliação explícita com ADR-0005: Onboarding Guiado sem Custódia de Credenciais
O Harness Studio passa a oferecer um fluxo guiado de conexão em **"Contas e conexões"**, **preservando integralmente as fronteiras de ADR-0005**:
- **O HS NUNCA:** pede senha, pede API key, lê/copia tokens do filesystem do CLI, abre página de login em WebView embutida ou envia `{ type: "apiKey" }` / `{ type: "chatgptAuthTokens" }` ao `codex app-server`.
- **O HS SEMPRE delega a autenticação ao mecanismo nativo oficial do provedor**, escolhendo o melhor canal suportado em ordem de segurança:
  1. **Fluxo oficial com navegador externo do sistema** *(quando suportado pelo protocolo oficial do CLI)*: ex.: no `codex app-server` `0.173.0`, os bindings gerados expõem `account/login/start` com `{ type: "chatgpt" }` (retornando `authUrl` para o HS abrir no navegador padrão do Windows via `shell::open`) ou `{ type: "chatgptDeviceCode" }` (`verificationUrl` + `userCode`), com conclusão via `AccountLoginCompletedNotification` e cancelamento via `account/login/cancel`. *(Nota de honestidade: `account/login/start` existe nos bindings `0.173.0`, mas **ainda não foi validado ao vivo em M0**; entra atrás de verificação explícita na v0.2, mantendo terminal preparado como fallback imediato).*
  2. **Terminal externo preparado pelo HS (PowerShell)** *(canal seguro e universal para Antigravity, Claude Code e fallback do Codex)*: o HS abre um console externo explícito rodando o comando oficial de login do CLI (com variáveis de API key removidas por `buildChildEnv`), exibe instruções localizadas (pt-BR/en/es) e um botão **"Verificar conexão"** que executa apenas leitura/descoberta oficial.
  3. **Instruções manuais localizadas e diagnóstico acionável:** quando o binário não está instalado, está fora da versão homologada ou o usuário prefere autenticar fora do HS, o app mostra o diagnóstico exato (`cli_missing`, `cli_outdated`, `auth_required`, `env_api_key_detected`, `plan_unverified`, `attestation_required`), sem jamais executar instaladores automaticamente sem consentimento explícito.

### 2. Separação obrigatória entre estados de prontidão (`connected ≠ ready`)
Cada provedor exibe uma máquina de estados honesta de prontidão na UI e no protocolo:
- `not_installed` → CLI não encontrado no `PATH`/locais suportados.
- `installed_unauthenticated` → CLI presente, sem sessão autenticada confirmada.
- `authenticating` → fluxo guiado em andamento (cancelável a qualquer momento).
- `connected_unverified` → CLI respondeu autenticado, mas o `ProviderContext` ainda não confirmou conta/plano/cobertura/cota ou detectou chave de API no ambiente.
- `ready_read_only` → `ProviderContext` fresco, conta/plano identificados, cobertura read-only comprovada, `allow_additional_billing=false` satisfeito e cota observada acima de `0%`.
- `ready_write` *(somente a partir da v0.3)* → além de `ready_read_only`, worktree/sandbox/aprovações homologados para a versão do CLI.
- `degraded` / `blocked` → com código de motivo legível e ação direta de correção (ex.: confirmar atestação de Usage Credits Off no Claude, aguardar reset de cota, refazer login).

### 3. Evolução de `ProviderContext` para contas pessoais sem `workspaceId`
Na implementação atual (`packages/core/src/billing/provider-context.ts:124-125`), `authorizeReadOnlyTarget` exige `accountRef` **e** `workspaceRef` não nulos. Para contas pessoais (ex.: Google AI Pro no Antigravity ou Claude Pro individual) que não possuem conceito de organização/workspace:
- O adaptador só pode preencher `workspaceScope: 'personal'` (gerando um `workspaceRef` determinístico HMAC derivado de `['personal', nativeAccountId]`) quando a resposta oficial do CLI confirmar explicitamente o `nativeAccountId` e o escopo pessoal.
- Se o CLI **não fornecer identificador estável de conta** (`nativeAccountId === null`), `accountRef` permanece `null` e o provedor **não** é promovido a pronto automático — mantendo o comportamento *fail-closed* de ADR-0024 e indicando a limitação no catálogo de capacidades.

### 4. Arquitetura extensível de provedores via `ProviderAdapterManifest` (DP-C08)
Para permitir futuros provedores sem reescrever núcleo, banco ou interface:
- **Tipo `ProviderId` evolutivo:** separar `BUILTIN_PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const` de `ProviderSlugSchema = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/)`. Tabelas SQLite já usam `TEXT`; o protocolo deixa de rejeitar slugs registrados dinamicamente no `ProviderRegistry`.
- **Contrato único `ProviderAdapterManifest`:** cada adaptador declara de forma versionada:
  - metadados (`providerId`, `displayName`, `brandColorDark`, `brandColorLight`, `maturity: 'official' | 'experimental' | 'research'`);
  - canais de onboarding suportados (`oauth_external_browser`, `device_code`, `prepared_terminal`, `manual_only`);
  - provedor de descoberta de `ProviderContext` + buckets/janelas de cota;
  - adaptador de runtime (leitura/escrita, resume, cancel, prova de parada, parser de uso/tokens, aritmética de cache);
  - matriz de capacidades (`CapabilityKey` + novas chaves de continuidade e onboarding);
  - fontes oficiais de catálogo/preço e termos de uso auditados.
- **Evolução de contratos de telemetria e UI:**
  - `InsightsSummary.quota` evolui de objeto fixo `{ codex, antigravity, claude }` para mapa indexado por `providerId` (com adaptador retrocompatível durante a transição).
  - **Invariante visual da barra superior (DESIGN.md):** os **3 círculos de cota permanecem sempre ao lado da marca HS** (os 3 provedores ativos/fixados prioritários). Quando existirem **4 ou mais provedores configurados**, um indicador discreto `+N` ao lado dos 3 círculos abre o popover unificado com todos os provedores conectados — preservando 100% da hierarquia visual aprovada sem migrar círculos para o Agent Dock.
- **Candidatos futuros (Openbot, Grok, Cursor):** documentados exclusivamente como **candidatos de pesquisa** no registro de extensibilidade. Qualquer inclusão futura exige: (1) auditoria legal/ToS de assinatura e CLI oficial, (2) mini-gate M0 próprio provando aritmética de tokens, cota, cancelamento e confinamento, e (3) aprovação explícita do PO.

## Alternativas Rejeitadas

1. **Embutir login OAuth em WebView dentro do Tauri:** rejeitado. Viola ADR-0005, falha em fluxos Google/Cloudflare e coloca cookies/sessões do usuário sob custódia do app.
2. **Ler diretamente arquivos de credencial dos CLIs para extrair e-mail/plano:** rejeitado. Viola ADR-0005, é frágil entre versões de CLI e expõe segredos na memória do core.
3. **Manter `z.enum(['codex', 'antigravity', 'claude'])` em todo o protocolo e banco até o 4º provedor existir:** rejeitado. Multiplica o custo de refatoração em `insights`, `routing`, `quota` e UI quando a extensão chegar.
4. **Adicionar suporte parcial a Openbot/Grok/Cursor sem verificação M0/ToS:** rejeitado. Compromete a confiabilidade e a conformidade legal que diferenciam o Harness Studio.

## Consequências

- **Positivas:** primeira experiência muito mais amigável sem sacrificar segurança; diagnóstico claro de prontidão; arquitetura pronta para novos provedores com custo marginal controlado e sem quebrar o layout aprovado de 3 círculos no topo.
- **Custos / Trade-offs:** exige manter um `ProviderRegistry` leve no core e no protocolo, além de validar ao vivo o fluxo `account/login/start` do Codex antes de ativá-lo como padrão no lugar do terminal preparado.

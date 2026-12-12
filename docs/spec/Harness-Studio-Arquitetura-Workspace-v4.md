# Harness Studio — Arquitetura do Workspace e Fluxos de Navegação (v4)

> **Status:** proposta para aprovação do PO · **Data:** 2026-12-07
> **Requisitos:** [Visão e Requisitos v4](Harness-Studio-Visao-e-Requisitos-v4.md) · **Decisões:** ADR-0014 a ADR-0020 · **Diagramas:** `docs/architecture/*.html` (Archify)
> **Protótipo de referência:** `prototypes/workspace-studio` (isolado do app; dados simulados).
> **Revisão do PO (2026-12-08):** os três círculos de cota ficam **sempre** no topo, ao lado da marca; não migram para o Agent Dock e não há marcador vazado/fantasma. Busca à direita; controles operacionais no centro do rodapé. Ver [DESIGN.md](../../DESIGN.md) e [gate-v0.1-r.md](../qa/gate-v0.1-r.md).

## 1. Visão geral das camadas

O desenho mantém as três camadas da v0.1 sem mudança de responsabilidade:

| Camada | Processo | Muda na v4 |
|---|---|---|
| **UI** (React 19 em WebView2) | `harness-studio.exe` | Troca a navegação de visão única por um **workspace composto** (ADR-0014), adota tokens semânticos (ADR-0015) e ganha Agent Dock (ADR-0018) |
| **Shell Tauri** (Rust) | mesmo processo | Novos plugins `dialog` e `opener` (ADR-0016) e o comando `fs_write_file` (ADR-0017) |
| **Core** (`@hs/core`, Node) | `harness-core` (sidecar supervisionado) | Raiz de composição do Radar (correção D-04), `dispatch.*`, `sessions.*`, schema de roteamento v2 e motor de política para o Orquestrador (ADR-0019) |

Princípio preservado: **a UI nunca fala com CLIs de harness.** Toda execução, leitura de cota, decisão de rota e aprovação passa pelo core. O shell Rust só faz o que exige o sistema operacional: diálogos, abertura de URI e acesso a arquivos com isolamento de caminho.

## 2. Regiões do workspace

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Topo: marca HS ◉◉◉ (cotas)                    [ busca/paleta ] · layout · janela │
├──┬───────────────┬─────────────────────────────────────────┬────────────────┤
│A │ Barra lateral │ Área de editores (abas)                 │ Agent Dock     │
│c │ (conteúdo da  │  Dispatcher │ arquivo.ts │ diff │ …      │  painel 1      │
│t │  atividade)   │                                         │  ───────────   │
│i │               ├─────────────────────────────────────────┤  painel 2      │
│v │               │ Painel inferior: Dispatcher encaixado ·  │  ───────────   │
│i │               │ Verificação · Eventos · Terminal (v0.3) │  painel 3      │
├──┴───────────────┴─────────────────────────────────────────┴────────────────┤
│ Rodapé: projeto ▴ · branch · core · modo · sessões · Ln/Col · Zero-Cota · tema │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Topo (identidade + busca):** marca animada, os 3 círculos de cota, busca/paleta à direita, controles de layout e os botões nativos da janela. Nenhum estado operacional.
- **Activity bar (48 px):** Dispatcher, Explorer, Insights e cotas, Roteamento, Tarefas e Relatórios, Prompt Lab, Sessões e, no rodapé, Configurações.
- **Barra lateral:** conteúdo contextual da atividade. Explorer mostra a árvore, Radar mostra um resumo, Roteamento mostra a política e a versão, Sessões lista todas as sessões.
- **Área de editores:** abas tipadas (§4). O Dispatcher ocupa a primeira aba enquanto está no centro.
- **Painel inferior:** abas próprias. O Dispatcher aparece aqui quando encaixado embaixo.
- **Agent Dock:** coluna à direita com até 3 painéis de sessão empilhados.
- **Rodapé (centro operacional):** projeto atual com o seletor de projetos, branch/worktree, core, modo do Dispatcher, sessões ativas e quentes, dados do editor, Zero-Cota e tema. Nada se repete entre topo e rodapé.

## 3. Modelo de estado do layout

Um único store (`zustand`) com fatias. O layout é **por projeto**, e as preferências são **globais**.

```ts
type LayoutState = {            // persistido em settings: layout:<projectId>
  sidebar:   { visible: boolean; width: number; activity: ActivityId };
  panel:     { visible: boolean; height: number; maximized: boolean; tab: PanelTabId };
  dock:      { visible: boolean; width: number; panes: SessionId[];      // ≤ 3, ordem visual
               weights: Record<SessionId, number>; collapsed: SessionId[]; maximized?: SessionId };
  dispatcherSlot: 'center' | 'panel';
  editor:    { tabs: TabRef[]; activeTabId: string };
};
type GlobalPrefs = {            // settings globais
  theme: 'system' | 'light' | 'dark';
  direction: 'a' | 'b' | 'c';   // até o PO escolher; depois sai do produto
  locale: 'pt-BR' | 'en';
  activeProjectId: string | null;
  recentProjects: string[];     // derivado de projects.last_opened_at
};
```

- **Persistência:** a UI grava com *debounce* de 300 ms via `settings.set` (chaves `layout:<projectId>` e `prefs`). O core continua sendo o dono do SQLite. Os rascunhos do Dispatcher ficam em `draft:<projectId>`.
- **Limites:** barra lateral 200–460 px, Agent Dock 300–640 px, painel inferior 140 px até 70% da altura. Os limites são revalidados no `resize` da janela, e a área central nunca fica abaixo de 360 px.
- **Troca de projeto:** grava o layout atual, cancela consultas em andamento (`queryClient.cancelQueries`, ver fix `d11bdd1`), carrega o layout do novo projeto e reaplica. Sessões continuam vivas no core, porque pertencem ao projeto e não à janela.

## 4. Abas da área de editores

| Tipo | Chave | Conteúdo | Fechável |
|---|---|---|---|
| `dispatcher` | `dispatcher` | Hospedeiro do Dispatcher (§5) | Não; some quando o Dispatcher vai para baixo |
| `file` | `file:<relPath>` | CodeMirror editável (ADR-0017) | Sim, com confirmação se houver alteração não salva |
| `diff` | `diff:<relPath>@<ref>` | `@codemirror/merge` somente leitura | Sim |
| `report` | `report:<taskId>` | Markdown/Mermaid sanitizado | Sim |
| `routing` | `routing` | Routing Studio | Sim |
| `radar` | `radar` | Radar de cotas detalhado | Sim |

As abas não ativas permanecem montadas, mas ocultas (`hidden`), até um teto de 8. Acima disso, a menos usada é desmontada, e o estado do arquivo (conteúdo sujo e cursor) é preservado no store, para que trocar de aba não reinicie o conteúdo.

## 5. Dispatcher: instância única com reparentamento

**Requisito:** mover entre o centro e o painel inferior sem perder rascunho, histórico, rolagem nem foco, e sem duas instâncias.

**Padrão adotado (validado no protótipo):**

1. Na raiz do app, um nó DOM persistente é criado uma vez: `const host = document.createElement('div')`.
2. Um único `createPortal(<Dispatcher/>, host)` é renderizado **sempre no mesmo ponto da árvore React**. Por isso a instância e o estado React nunca são desmontados.
3. Cada local possível (`<DispatcherSlot slot="center"/>` e `<DispatcherSlot slot="panel"/>`) só faz `slotRef.current.appendChild(host)` quando `dispatcherSlot` aponta para ele.
4. A rolagem é salva antes de mover e restaurada depois do `appendChild` (mover um nó no DOM zera `scrollTop`). O foco volta ao compositor.

O estado da conversa fica no store por projeto (mensagens, rascunho, modo e alvo), e não no componente. O reparentamento preserva também o estado efêmero (seleção de texto, popover aberto).

## 6. Dispatcher: modos e fluxo de despacho

| Modo | O que envia | Quem decide o alvo | Consome cota | Fase |
|---|---|---|---|---|
| **Zero-Cota** | Pergunta ao `chat.ask` (Camada 0) | Correspondência local | Nunca | R |
| **Direto** | Prompt para um harness, modelo e esforço escolhidos | Usuário | Sim | UI na R, envio na 0.2 |
| **Orquestrador** | Objetivo para um coordenador, que propõe um plano | Coordenador **propõe**, core **valida** (ADR-0019) | Sim | Copiloto somente leitura na 0.2; escrita na 0.3 |

**Novos métodos RPC (core):**

- `dispatch.options({ projectId, mode })`: lista os alvos com `availability: ok | warn | confirm | blocked | unverified`, motivo, esforços suportados e cota atual. Usa `capabilities` + `routing.yaml` + guard + `quota_snapshots`. **Não abre turno.**
- `dispatch.preview({ projectId, mode, target, prompt })`: avaliação local de 0 tokens com guard, permissão, worktree, piso de cota e classe estimada. Na v0.1-R é o único envio possível nos modos Direto e Orquestrador.
- `dispatch.send(...)` (0.2): cria `run` + `session` e devolve `sessionId`. É recusado se o alvo escolhido não estiver mais disponível; **nunca troca o alvo em silêncio.**

Trocar de modo, harness, modelo ou esforço altera apenas o estado local. Nenhum desses eventos chama `dispatch.send`; o teste DP-02 garante isso.

### Contexto local e worktrees

A [ADR-0027](../adr/0027-contexto-local-e-worktrees.md) define a pasta aberta como fonte de contexto. `direct.send` expõe a pasta selecionada pelas mesmas ferramentas usadas por execuções governadas. A base da worktree serve ao registro Git. O MCP resolve o arquivo local atualizado ou a alteração isolada da execução, conforme o caminho consultado. O checkpoint autentica a árvore isolada. O sucessor recebe acesso à pasta local na admissão do novo turno.

Abrir a pasta habilita leitura. O agente pode listar ou consultar arquivos salvos no disco com **Sem arquivos**, inclusive arquivos fora do índice Git. A escrita no Direto exige a permissão explícita da conversa. Na execução governada, o core confirma alterações na worktree e revalida o escopo a cada chamada. A base privada permite esse isolamento em pastas sem histórico Git.

Os adaptadores Codex App Server, Claude Code stream-json e Antigravity ACP convergem para uma ponte local com autorização por conversa. O Agent Dock apresenta atividade e aprovações de escrita da ponte. Codex configura o servidor da sessão, Claude usa `--allowedTools` limitado à ponte e Antigravity negocia a ponte com ACP. O Zero-Cota usa a mesma leitura local sem processo de harness. [ADR-0028](../adr/0028-permissoes-nativas-e-zero-cota.md)

[Diagrama de contexto local e worktrees](../architecture/contexto-local-worktrees.html)

[Diagrama de permissões do Direto e do Zero-Cota](../architecture/permissoes-direto-zero-cota.html)

## 7. Sessões e Agent Dock

### 7.1 Sessão ≠ painel

- A **sessão** vive no core (`sessions` = visão sobre `runs` + metadados): id, projeto, harness, modelo solicitado, modelo efetivo, papel, estado, pai (para delegações) e worktree.
- O **painel** é só uma janela de visualização, guardada no layout (`dock.panes`). Fechar o painel remove o id da lista visível. A sessão continua, e a UI mostra o aviso "a sessão continua" com a ação *Reabrir*.
- **Interromper** é a ação `sessions.interrupt(id)`, com confirmação. O estado vai para `interrupting` e depois `interrupted`.
- Abrir a 4ª sessão substitui o painel visível mais antigo, sem encerrar a sessão dele.

### 7.2 Estados

`queued → starting → running ⇄ waiting_approval → verifying → done | failed | interrupted`, e `blocked` (bloqueada por guard, cota ou dependência) a partir de `queued` ou `running`. O diagrama completo está em `docs/architecture/session-lifecycle.html`.

### 7.3 Eventos normalizados (`run.event`)

| Tipo | Conteúdo mínimo | Exibição no painel |
|---|---|---|
| `status` | estado novo, motivo | Selo de estado |
| `model.effective` | modelo efetivo informado pelo harness | Destaque se ≠ solicitado (ressalva #2 da M0) |
| `output` | texto do agente (somente o emitido) | Linhas de saída |
| `tool.call` / `tool.result` | nome, args resumidos, duração, sucesso | Linha recolhível |
| `file.change` | caminho, +/−, origem | Link "Ver diff" que abre aba `diff` |
| `approval.request` | o que, por quê, risco | Cartão com Aprovar, Recusar e Revisar diff |
| `verify` | script, resultado | Progresso verificável (não percentual inventado) |
| `usage.turn` | tokens, custo estimado, cota | Rodapé do painel |
| `error` | código, mensagem, saída | Faixa de erro |

Não há evento de "raciocínio" nem barra de progresso estimada. O progresso verificável vem de passos do plano, scripts de verificação e aprovações.

### 7.4 Métodos

`sessions.list({ projectId })`, `sessions.get(id)`, `sessions.events(id, { after, limit })` (paginado; a lista é virtualizada), `sessions.interrupt(id)`, `approvals.respond(id, decision)` e a notificação `session.event`.

## 8. Orquestrador governado pelo core

O coordenador nunca recebe acesso direto a outros harnesses. Ele chama a ferramenta MCP `hs_delegate_peer` exposta pelo core, e o core decide:

1. **Pronto:** o harness está instalado, autenticado e sem bloqueio.
2. **Permissão:** o par harness/modelo está na allowlist do projeto, e há um único escritor por worktree.
3. **Cota e cobrança:** guard `allow_additional_billing=false`, piso de cota e orçamento da tarefa (sessões, profundidade, delegações).
4. **Adequação:** preferência por papel × classe e alternativas autorizadas.
5. **Cache:** reutilizar uma sessão quente quando a política permite (nunca para revisão independente).

A decisão volta ao plano com o motivo. Delegações recusadas aparecem no plano com o motivo e a alternativa sugerida. O Routing Studio usa a **mesma função pura** (`decideRoute`) no simulador. Detalhes na ADR-0019.

## 9. Projetos e arquivos

- **Abrir pasta:** `dialog.open({ directory: true })` (Tauri) → `projects.add({ rootPath })` → `projects.setActive` → a UI salva `activeProjectId` e grava `last_opened_at` (migration 002) → o Explorer chama `fs_list_files` e `fs_watch_project`. Erros tipados: `E_PATH_NOT_FOUND`, `E_ACCESS_DENIED`, `E_ALREADY_REGISTERED`, `E_NOT_DIRECTORY`. Pasta sem `.git` é aceita, com `isGit=false`.
- **Edição manual:** novo comando Rust `fs_write_file({ root, relPath, content, expectedSha256 })`. O comando valida o caminho com as regras de `fs_read_file`, recusa acima de 2 MiB, compara o hash esperado (conflito → `E_CONFLICT`) e grava em arquivo temporário no mesmo diretório seguido de `rename`. Não existe método RPC equivalente no core: agentes nunca usam este caminho (ADR-0017).
- **Alteração externa:** o watcher (`notify`, debounce de 300 ms) emite `fs://changed`. Uma aba limpa recarrega sozinha. Uma aba suja mostra a faixa de conflito com Comparar, Recarregar e Manter a minha.

## 10. Fluxos de navegação

| # | Fluxo | Passos |
|---|---|---|
| F1 | Primeira abertura | Sem projeto → Dispatcher em boas-vindas → "Abrir pasta…" ou recente → Explorer carrega → Dispatcher pronto |
| F2 | Despacho direto (0.2) | Modo Direto → escolher alvo (motivo visível) → prévia 0 tokens → Enviar → painel no Agent Dock → eventos → aprovação → concluída |
| F3 | Orquestração (0.2/0.3) | Modo Orquestrador → coordenador → objetivo → plano proposto → validação do core (motivos) → aprovar plano → sessões filhas no Dock |
| F4 | Revisão de código | Evento `file.change` → "Ver diff" → aba diff → abrir arquivo → editar → `Ctrl+S` |
| F5 | Encaixe | Dispatcher no centro → "Encaixar embaixo" → editor com arquivo + Dispatcher embaixo → "Restaurar ao centro" |
| F6 | Cotas | Círculos ao lado da marca → cartão ao passar o mouse → clique abre Insights → "Atualizar cotas" (leitura sem turno) ou erro explícito |
| F7 | Política | Roteamento → editar papel × classe → simular decisão → aplicar (nova versão) → Dispatcher reflete as opções |
| F8 | Troca de projeto | Seletor → layout salvo → consultas canceladas → layout do outro projeto restaurado |

## 10.1 Indicadores de cota e contexto (Iteração 2)

Componentes de UI sem estado próprio, alimentados por consultas do core:

| Indicador | Onde | Fonte | Atualização |
|---|---|---|---|
| Círculo de cota | Topo, ao lado da marca, em todos os layouts | `quota.list` + notificação `quota.updated` | Evento; nunca abre turno |
| Ritmo e previsão de esgotamento | Cartão do círculo e Insights | Derivado das 2 últimas leituras de `quota_snapshots` na mesma janela | Calculado no core (`quota.forecast`, novo, local) |
| Anel de contexto do Dispatcher | Compositor, ao lado do envio | `capabilities` (janela do modelo) + estimativa local do rascunho e do histórico | Local, sem RPC por tecla (debounce 250 ms) |
| Anel de contexto da sessão | Cabeçalho do painel de sessão no Agent Dock | `session.event` do tipo `usage` (tokens de entrada do último turno) ÷ janela de `capabilities`/telemetria | Evento |
| Temperatura de cache | Painel do Dock, atividade Sessões, seletor Retomar, plano do Orquestrador | `sessions.warmth` (ADR-0021) | Evento + relógio local de TTL, sem RPC |

O cabeçalho exibe um círculo global por provedor. O teste de integração verifica que os mesmos elementos permanecem no topo quando os painéis do Dock mudam.

Regras: a ausência de leitura é um estado próprio (tracejado, "sem leitura"), nunca 0%. As cores de saúde usam os tokens de estado; a identidade do harness usa só `--harness-*`. Os limiares de contexto (60/80/90) ficam em um único módulo compartilhado entre UI e core, para que alertas e bloqueios usem os mesmos números.

## 10.2 Insights e cotas

A aba "Insights" substitui o Radar. Ela só lê dados e nunca dispara turno de modelo. Métodos propostos, todos locais no SQLite:

- `insights.summary({ projectId, period })` → economia, custo equivalente, respostas Zero-Cota, taxa verificada, com séries para as minilinhas.
- `insights.spendByDay({ projectId, days })` → custo equivalente por dia e harness, a partir de `usage` × tabela de preços versionada (`pricing.yaml`, só referência; o produto continua sem cobrança extra).
- `insights.lastTask({ projectId })` → etapas, modelo efetivo, tokens e custo da última tarefa concluída, e o baseline "tudo no modelo preferido".
- `insights.routingComparison({ projectId, period })` → roteado × manual por classe, quando houver pares comparáveis; sem pares, o cartão diz "dados insuficientes".
- `insights.operations` e `insights.models` → contagens de tarefas por estado e uso por modelo efetivo.
- `perf.snapshot` → os indicadores de saúde já medidos em `perf.ndjson`.

Na v0.1-R, os cartões cuja fonte ainda não existe (custo, economia, roteado × manual) aparecem com "Indisponível nesta fase · v0.2" em vez de números simulados.

## 10.3 Warm Chats (ADR-0021)

- **Core:** `warmth.ts` calcula a temperatura a partir de `usage` por turno (`cacheRead`, `cacheWrite`, `last_turn_at`) e, no Claude, do `statusLine`. Saída: `SessionWarmth` com `state`, `source`, `ttlRemainingSec`, `hitRatio`, `resumable` e `unsuitable`.
- **RPC:** `sessions.list` inclui `warmth`; `sessions.resumeCandidates({ projectId, provider })` devolve candidatos já com o motivo de inadequação; `insights.cache` agrega.
- **MCP:** `hs_peers_status(spec_id)` (v0.2, somente leitura) para o Orquestrador.
- **Roteamento:** `decideRoute` recebe `cacheAffinity` só como desempate e só com `policy.cache.tiebreakEnabled` (padrão `false`, ligado por projeto após o experimento).
- **Proibição:** não existe agendador que despache por TTL. Um teste de guarda procura chamadas de `dispatch.*` disparadas por temporizador.

## 10.4 Internacionalização (ADR-0022)

- `apps/desktop/src/i18n/`: `locales/{en,pt-BR,es}.ts` (en define o tipo), `index.ts` (`t`, `plural`, `fmt.*`, `useT`), `detect.ts`.
- O idioma vive em `settings.locale` (core) com espelho em `localStorage` para o primeiro paint; o atributo `lang` da raiz acompanha.
- O core devolve erros como `{ code, params }`; a UI traduz `errors.<code>`. Textos vindos de agentes e CLIs são exibidos como chegam.
- O Chat Zero-Cota recebe `locale` em `chat.ask` e responde com rótulos do catálogo; os dados permanecem como estão.

## 11. Desempenho e leveza

- CodeMirror, Mermaid, o Routing Studio e o Agent Dock são carregados sob demanda (`import()`).
- O Agent Dock renderiza no máximo 3 painéis, e cada lista de eventos é virtualizada.
- Sem novas dependências pesadas: os plugins Tauri `dialog` e `opener` são oficiais e pequenos. O E2E (ADR-0020) é só dependência de desenvolvimento.
- Meta proposta, a confirmar pelo PO: RAM privada da árvore sem sessões até 15% acima da baseline v0.1 (234,86 MiB), ou seja, ≤ 270 MiB. O tempo até o primeiro dado útil **real** será medido pela primeira vez depois da correção D-05, porque o número de 707,8 ms não serve de baseline.

## 12. Studio local e acesso opcional · 12 de dezembro de 2026

A [ADR-0029](../adr/0029-studio-sdd-e-acesso-privado.md) complementa os fluxos das seções 6 a 10. As telas de preparação são opcionais. A reserva do Direto começa em zero. Os controles obrigatórios de faturamento independem da reserva.

| Entrada | Estado e operação | Limite |
| --- | --- | --- |
| Routing Studio | RoutingView mantém um rascunho v2. RoutingStudioEditor alterna Cards e Canvas. A versão e a cobertura são validadas pelo core. | O navegador de perfis consulta direct.providers. A execução governada pode exigir admissão adicional. |
| Explorer e Dispatcher | O guia das Tarefas lê os Markdown da raiz, grava SPEC-HS.md com hash esperado e cria o plano. Zero-Cota localiza documentos, lê trechos e abre abas. | Aprovação local de conteúdo. Ação explícita para cada tarefa ou rascunho. |
| Terminal e prévia | ConPTY no shell, comandos via ponte MCP ou ACP e registros transitórios por projeto. WebView de desenvolvimento isolada das permissões da janela principal. | Sem compartilhamento do teclado do terminal ou injeção de script arbitrário. |
| Configurações | Marketplace e Agenda por projeto no perfil local. O Scheduler acompanha o projeto ativo e processa vencimentos a cada 15 segundos. | Uma ocorrência por entrada. O processo precisa estar aberto para executar. |
| Acesso móvel | Confirmação Tauri, serviço HTTPS no core, chave efêmera e cliente web responsivo. Status e ações limitados ao projeto da sessão. | Sem interface genérica de RPC, aprovação final remota ou acesso de agente ao sistema operacional. |

Diagramas de [roteamento](../architecture/routing-studio-integracao.html) e [permissões](../architecture/permissoes-direto-zero-cota.html). O [plano de integrações](../plans/Integracao-Grok-Cursor-OpenCode.md) contém apenas propostas.

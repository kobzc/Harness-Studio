# 05 — Fluxos de UX, Layout, Internacionalização e Acessibilidade

- **Escopo:** Entregável #6 do planejamento integrado (`DP-C01`..`DP-C09`).
- **Decisão de produto vigente:** [08 — Decisões aprovadas e recomendação personalizada](./08-decisoes-aprovadas-e-recomendacao-personalizada.md); sua aprovação não fecha o Gate v0.1-R nem libera despacho real.
- **Base visual obrigatória:** [DESIGN.md](../../../DESIGN.md), [ADR-0015](../../adr/0015-tokens-semanticos-e-temas.md), [ADR-0022](../../adr/0022-internacionalizacao.md) e especificação **WS-05/06** (Dispatcher inferior).

---

## 1. Invariantes Visuais e de Layout Preservados

Nenhuma nova tela ou fluxo pode violar a direção visual aprovada pelo PO em 2026-12-07/08:
1. **Topo (38 px):** marca **HS** animada à esquerda + **3 círculos de cota sempre ao lado da marca** (nunca migrados para o Agent Dock) + busca/paleta à direita + controles mínimos de janela.
2. **Centro:** área principal com **Dispatcher na parte inferior (spec WS-05/06)** — o dock lateral do candidato visual não foi aprovado —, Editor, Explorer, Insights, Tasks, Routing Studio e Agent Dock (cada painel do Dock exibe o `ContextRing` da própria sessão e a temperatura de cache com ícone + rótulo + `≈` quando heurístico).
3. **Rodapé (26 px):** estado operacional centralizado (projeto, Git, core, modo, sessões, editor, Zero-Cota, alerta discreto de armazenamento quando houver, tema). Nada se repete entre topo e rodapé.
4. **Temas e contraste:** suporte completo a **Midnight** (`#060A14`/`#080C19`/`#0A0F1F`), **Midnight Violet**, **Neon Abyss** e **Ice** (claro `#E4E6EB`/`#ECEEF2`/`#F3F3F3`, sem `#FFFFFF`), contraste ≥ 4,5:1 (AA), fontes locais (`Space Grotesk`, `Inter Tight`, `JetBrains Mono`) e respeito a `prefers-reduced-motion`.
5. **Cores dos harnesses:** Codex `#21AECB`/`#0A8FA8`, Antigravity `#8F74FB`/`#6D4FE0`, Claude `#E8589F`/`#C2357F` (com mistura ~66% em gráficos).
6. **Internacionalização (ADR-0022):** 100% das novas strings nos 3 catálogos (`pt-BR`, `en`, `es`), protegidas pelos testes `parity.test.ts` e `no-literal-text.test.ts`.
7. **Honestidade de estado:** ausência de dado nunca vira `0%` ou `USD 0,00`; recursos exclusivos de v0.3 exibem `"Indisponível nesta fase · v0.3"`.

---

## 2. Fluxo 1 — Onboarding Guiado de Assinaturas ("Contas e conexões" — DP-C07)

**Acesso:** primeira abertura (cartão de boas-vindas opcional/dispensável) e Configurações → **Contas e conexões** (também acessível ao clicar em um círculo de cota sem leitura no topo).

### Passo a Passo e Estados
1. **Lista de cartões de provedor (Codex, Antigravity, Claude Code):** cada cartão exibe dois badges distintos e nunca fundidos:
   - **Conexão:** `Não instalado` | `Instalado (sem login)` | `Autenticando...` | `Conectado`
   - **Prontidão de execução:** `Não verificado` | `Pronto (somente leitura)` | `Pronto (leitura e escrita · v0.3)` | `Bloqueado`
2. **Ações guiadas (zero custódia de credenciais):**
   - Se `not_installed`: exibe comando/link oficial de instalação, versão homologada e botão **"Verificar novamente"** (HS não executa instalador sem ação externa do usuário).
   - Se `installed_unauthenticated`:
     - **Codex** *(após validação ao vivo de `account/login/start`)*: botão principal **"Conectar via navegador oficial"** (abre `authUrl` no navegador padrão do Windows) + alternativa **"Conectar com código de dispositivo"** (mostra `userCode` copiável + link) + fallback **"Abrir terminal preparado (`codex login`)"**.
     - **Antigravity / Claude Code:** usar fluxo oficial integrado quando houver capacidade homologada. Enquanto isso, oferecer **"Abrir terminal preparado para login"** (PowerShell externo limpo de `*_API_KEY`, com passo a passo curto traduzido) + **"Verificar conexão"**; terminal é alternativa guiada, não restrição permanente do produto.
   - Se `authenticating`: mostra indicador discreto de espera + botão **"Cancelar"** (invoca `providers.onboarding.cancel` / fecha processo preparado).
   - Se `connected_unverified` ou `blocked`: mostra o motivo exato e a ação de reparo:
     - `env_api_key_detected`: *"Detectamos `ANTHROPIC_API_KEY` no sistema. O Harness Studio a remove ao executar CLIs para proteger sua assinatura."*
     - `attestation_required` (Claude): link direto para o `AttestationCard` (*Usage Credits Off*).
     - `plan_unverified` / `account_identity_unavailable`: explica honestamente qual campo o CLI não forneceu e bloqueia disparo automático.
3. **Teclado e acessibilidade:** foco retorna ao cartão do provedor ao fechar/cancelar; `aria-live="polite"` anuncia mudança de status (`"Codex conectado · pronto para leitura"`).

---

## 3. Fluxo 2 — Consultas Operacionais e de Armazenamento no Zero-Cota e Tasks (DP-C02 / DP-C03 / DP-C09)

**Acesso:** painel **Zero-Cota** no rodapé/aba ou aba **Tasks**.

### Capacidades Sem LLM Oculto
- **Chips rápidos atualizados** (traduzidos em `pt-BR`/`en`/`es`, testados em `chip-prompts.test.ts`):
  1. `Última tarefa`
  2. `Fase e plano atual` *(novo: lê `plan_versions` + `plan_steps`)*
  3. `O que falta (com provas)` *(separa `verified_done`, `claimed_done_unverified` e `pending`)*
  4. `Por que pausou / fila` *(novo: lê `continuity_queue` + último `TaskCheckpoint`)*
  5. `Cotas agora`
  6. `Uso de disco e retenção` *(novo: lê `storage.audit`, zero LLM)*
- **Formato de resposta obrigatória:** toda resposta exibe um cabeçalho sutil com `Fonte: SQLite local · Atualizado em HH:MM:SS` (`asOf`), links clicáveis para a tarefa/relatório/configuração e um badge discreto **`0 tokens · determinístico`**.
- **Quando a pergunta está fora do escopo determinístico:** o Zero-Cota responde honestamente que não cobre a pergunta localmente e oferece um botão explícito **"Enviar como consulta leve no Dispatcher"** (nunca dispara LLM por conta própria).

---

## 4. Fluxo 3 — Pausa por Cota, Fila de Espera, Transferência e Reconciliação (DP-C01 / DP-C02 / DP-C03)

### 4.1 Banner de Pausa por Cota na Tarefa e no Dispatcher
Quando uma tentativa para por exaustão de cota (ex.: Antigravity `gemini:5h = 0%`):
- Exibe cartão claro com cor do harness de origem, **qual janela bloqueou** (`gemini:5h` ou `gemini:7d`), horário previsto de reset (`resetsAt`), **prova de parada** (`Parada confirmada · checkpoint chk_... salvo`) e até **3 ações diretas**:
  1. **"Continuar em outro harness (prévia)"** → abre o modal/drawer de **Prévia de Transferência**.
  2. **"Aguardar reset na fila"** → enfileira em `continuity_queue` com aviso honesto: *"O Harness Studio revalidará a cota real após HH:MM enquanto o app estiver aberto (não executa com o app fechado)."*
  3. **"Pausar / Encerrar"** → mantém checkpoint durável sem ação agendada.

### 4.2 Prévia de Transferência (Consentimento Explícito)
Mostra em 4 blocos concisos antes de qualquer lançamento:
1. **Origem → Destino:** `Antigravity (gemini-4-neon)` → `Codex (gpt-6.1-terra · high)` + status real de cota do destino (`5h: 84%`, `7d: 91%`).
2. **Escopo e privacidade:** `Modo: somente leitura (v0.2)` · `Projeto permite Codex: Sim` · `Cobrança extra bloqueada (allow_additional_billing=false)`.
3. **O que o sucessor receberá:** visualização expansível da **`HandoffCapsule v2`** (com contagem de chars, ex. `1.180 / 2.500 chars`) + lista de ponteiros `artifactPointers` disponíveis sob demanda via `hs_artifact_fetch`.
4. **Ações:** **"Aprovar e continuar"** (botão primário), **"Trocar destino"** (abre lista de elegíveis), **"Cancelar"** (`Esc`).

### 4.3 Fila de Continuidade (Subseção em Tasks)
- Lista ordenada por próximo `earliest_revalidate_at` com status honesto: `Aguardando reset`, `Revalidando cota...`, `Pronto para confirmar`, `Bloqueado (conta alterada)`, `Expirado (revisar)`.
- Cada item tem ações de teclado: **`Revalidar agora`**, **`Transferir agora`**, **`Confirmar retomada`** (quando pronto) e **`Cancelar`** (cancela com proteção anti-corrida).
- **Padrão aprovado:** notificar e pedir confirmação após revalidar; retomada automática somente leitura é um opt-in explícito, com destino/escopo e limites visíveis. Uma cota renovada não comprova parada do processo anterior nem autorização atual.

### 4.4 Diálogo de Reconciliação (`reconciliation_required`)
Quando há `tool_call` interrompida com efeito desconhecido ou divergência de `tree_state_hash`:
- Bloqueia retomada/transferência com faixa de alerta (`role="alert"`), mostra nome da ferramenta interrompida, arquivos alterados e link para o diff no Editor.
- Exige escolha explícita do usuário entre: **(a) Aceitar estado atual e gerar checkpoint limpo**, **(b) Reverter alterações pendentes no worktree (v0.3)** ou **(c) Cancelar tarefa**.

---

## 5. Fluxo 4 — Recomendação de Modelo e Routing Studio (DP-C04 / DP-C05 / DP-C06)

### 5.1 Cartão de Recomendação no Dispatcher Inferior (WS-05/06)
Antes de enviar uma tarefa, o seletor no Dispatcher mostra:
- **Sugestão principal:** `<Harness> · <Modelo efetivo> (<Esforço>)` + origem explícita: `Pesquisas e benchmarks`, `Personalizada para você` ou `Evidência insuficiente`. A origem da recomendação não é uma probabilidade de sucesso.
- **Explicação em 1 linha:** adequação ao tipo de tarefa e razão da escolha; se a preferência pessoal mudou a ordem, dizer isso. Cota/cobertura e eventual desempate de Warm Chat aparecem separados.
- **Detalhes sob demanda:** tipo de tarefa, fontes/versões/data dos benchmarks, configuração avaliada, quantidade de votos pessoais válidos e efeito do ajuste. Métricas verificadas de tarefas e custos têm seção própria.
- **Dropdown de alternativas:** separa **Elegíveis** de **Bloqueados/Indisponíveis**, com motivo exato. 👍 não remove bloqueio, não altera uma tarefa em execução e não substitui a política fixada pelo usuário.

Na primeira instalação, o cartão usa o catálogo de pesquisa distribuído com o HS, utilizável offline. Sem histórico pessoal, não mostra amostras inventadas. Sem evidência pública comparável, informa a lacuna em vez de exibir `0` ou atribuir equivalência nominal. Os rótulos e o conteúdo do Zero-Cota podem explicar a mesma decisão usando somente o registro local.

### 5.2 Routing Studio — Alternância `Simples` × `Detalhado`
Mantém `routing.studio.{get,apply}`, `routing.simulate` e `routing.history` com um seletor segmentado no topo do painel:
- **Visão Simples (padrão para uso diário):**
  - 3 perfis rápidos de estratégia (**Economizar cotas**, **Equilibrado**, **Qualidade máxima**), subordinados aos requisitos obrigatórios;
  - Comportamento quando a cota acabar (`Pausar e perguntar` | `Aguardar reset e confirmar` | `Propor transferência` | `Retomada/transferência leitura pré-autorizada`), com confirmação como padrão e automação por opt-in;
  - Provedores permitidos neste projeto (`allowedProviders`);
  - Controle **Personalizar com minhas avaliações**, habilitado por padrão e desativável, com acesso a avaliações e redefinição;
  - Prévia das mudanças antes de **Aplicar política**.
- **Visão Detalhada (avançada):**
  - Matriz por **tipo de tarefa**, papel e classe de risco (`N0`..`N3+`); esses campos são distintos, e não um único índice de qualidade;
  - **Pesquisa:** nota original, unidade/direção da métrica, benchmark/versão, data/fonte, modelo e configuração avaliados, lacunas e comparabilidade;
  - **Preferência pessoal:** positivos/negativos válidos, escopo, versão do perfil e ajuste na recomendação; nunca reescrever a nota publicada;
  - **Resultados observados:** verificações, retrabalho, latência e consumo, com amostra/limitações próprias, separados de satisfação;
  - Custos com a semântica financeira aprovada, cota, destinos pré-autorizados, simulador compartilhado, histórico/diff/rollback e YAML validado.

O catálogo tem atualização automática conservadora habilitada por padrão, botão **Verificar agora**, opção de desativar e funcionamento offline. A tela informa a idade do dado e preserva o último snapshot válido. Atualizar pesquisa/preços não apaga votos, muda políticas fixadas ou autoriza modelos novos.

### 5.3 Avaliação Opcional Depois da Entrega
- Exibir **👍 Positivo** e **👎 Negativo** junto da entrega na conversa e em Tarefas, sem modal obrigatório. Ausência de voto é neutra e não reduz recomendação.
- Mostrar o **tipo de tarefa** e a contribuição/modelo efetivo ao qual o voto será atribuído. O voto afeta futuras recomendações desse tipo para aquele usuário; não altera o status de verificação da entrega.
- Um voto ativo por escopo lógico de avaliação: clicar novamente não cria outra amostra. Permitir **Alterar avaliação** e **Retirar avaliação**, com confirmação visual e recomputação do efeito.
- Em tarefas transferidas ou multiagente, um voto global avalia a entrega/fluxo. Para afetar a preferência por um modelo específico, a UI exige contribuição identificada e atribuição explícita; não distribui o voto entre todos os participantes. Falha de cota, login ou infraestrutura não vira automaticamente nota de qualidade do modelo.
- Motivo curto é opcional e deve distinguir qualidade/adequação de falhas operacionais. Não anexar código, transcript ou dados de outros projetos ao voto automaticamente.
- O ajuste é local, progressivo e limitado desde os primeiros votos. A UI não anuncia “calibrado cientificamente” ao atingir cinco tarefas. Verificações automáticas continuam visíveis e independentes.

### 5.4 Gerenciar e Redefinir a Personalização
Em **Routing Studio → Minhas avaliações**, listar votos com tarefa/tipo, alvo efetivo, data e escopo. Permitir corrigir/retirar votos, desligar a personalização e **Redefinir minhas preferências** com confirmação do escopo e efeito. O reset remove a influência pessoal futura sem apagar benchmarks públicos nem falsificar decisões históricas já registradas. Não ressuscitar votos retirados em uma atualização de catálogo.

O perfil pertence ao usuário local, com opção de restrição por projeto; não mistura avaliações de outras pessoas. Trocar a conta de um provedor não apaga silenciosamente preferências, e uma versão nova do modelo não herda votos sem regra de identidade explícita. Mantêm-se os três círculos no topo e o layout de rodapé aprovado, sem duplicar indicadores.

---

## 6. Fluxo 5 — Configurações → Armazenamento e Memória (DP-C09)

Organizada em **quatro seções visuais claramente separadas** para jamais misturar as 4 dimensões:

1. **Resumo das 4 Dimensões (4 cartões no topo):**
   - **Disco (`dataDir`):** total físico reconciliado + barra de orçamento global (amarelo/crítico) + última auditoria (`asOf`).
   - **Memória (RAM):** `Core` + `Interface` + `CLIs gerenciados` (com nota: *"Navegadores externos não incluídos"*).
   - **Contexto ativo:** resumo das sessões abertas (link direto para o Agent Dock, onde cada painel tem seu `ContextRing`).
   - **Prompt cache:** link para Insights → Cache (sem somar a disco ou RAM).
2. **Inventário de Disco Reconciliado:**
   - Abas **Por projeto** e **Por categoria**.
   - Na aba *Por projeto*, exibe cada projeto com seus `physical_bytes` exclusivos + linha fixa **`Compartilhado / Global (SQLite, WAL, diagnósticos)`** + detalhe condicional **`Não indexado`** (subconjunto de Compartilhado/Global, só se `> 0`) + linha de rodapé **`Total físico em dataDir`** (projetos + compartilhado; não somar o detalhe outra vez).
   - Expansão de projeto mostra sessões, artefatos pesados e botão **"Fixar / Desafixar"** (`pinned`).
3. **Ações Seguras com Prévia Obrigatória:**
   - **"Limpar caches reconstruíveis"** → mostra bytes exatos e confirma que zero histórico/relatório é afetado.
   - **"Revisar e arquivar antigos"** → abre painel de prévia (*dry-run*) com duas listas:
     - *Elegíveis para arquivar* (quantidade, bytes atuais → estimativa comprimida, restauração em 1 clique + aviso explícito *"Arquivo local não é backup externo"*);
     - *Protegidos (não serão tocados)* com o motivo exato de cada grupo (`Tarefa ativa`, `Decisão ADR ativa`, `Revisão recente`, `Fixado pelo usuário`).
   - **"Arquivados"** → lista pacotes `.gz` com botão **"Restaurar"** (1 clique, valida `sha256`).
   - **"Manutenção do SQLite"** → mostra páginas livres, espaço livre no volume vs. requisito `2.2×`, botão **"Limpeza incremental"** e botão **"Compactar banco (VACUUM)"** (bloqueado se houver sessão ativa ou espaço insuficiente).
4. **Política de Retenção e Orçamentos:**
   - Controles claros para orçamento global/por projeto, janela de proteção pós-conclusão, toggle explícito de arquivamento assistido (padrão desligado) e toggle separado (com aviso de confirmação dupla) para expiração definitiva de pacotes arquivados antigos.

---

## 7. Fluxo 6 — Evolução da Barra Superior para 4+ Provedores (DP-C08)

Preservando o invariante de `DESIGN.md` ("3 círculos de cota sempre ao lado da marca HS"):
- **Com até 3 provedores configurados (estado atual):** exibe exatamente os 3 círculos de cota ao lado da marca HS (`Codex`, `Antigravity`, `Claude`).
- **Quando um 4º+ provedor homologado existir no futuro:**
  - Os 3 círculos principais continuam ao lado da marca HS (configuráveis como "fixados no topo" em Contas e conexões; padrão: os 3 oficiais).
  - Imediatamente à direita do 3º círculo aparece uma pílula compacta **`+N`** (22 px, mesma altura óptica, sem ruído visual; se algum provedor oculto estiver em estado crítico `< 20%`, a borda da pílula adota o tom crítico).
  - Clicar ou focar via teclado (`Tab` → `Enter`/`Space`) na pílula `+N` abre o `HoverCard`/popover consolidado listando todos os provedores conectados com suas janelas `5h`/`7d`, sem nunca migrar círculos para o Agent Dock.

---

## 8. Matriz de Acessibilidade, Teclado e Recuperação de Erro

| Fluxo | Atalho / Navegação Teclado | Anúncio Leitor de Tela (`ARIA`) | Recuperação de Erro / Cancelamento |
|---|---|---|---|
| **Onboarding guiado** | `Tab` entre cartões; `Enter` inicia; `Esc` cancela fluxo ativo | `aria-live="polite"` no status de conexão/prontidão | Botão "Cancelar" encerra login; erro exibe código + fallback de terminal |
| **Prévia de transferência** | Foco inicial no resumo; `Esc` fecha sem transferir; foco retorna ao botão de origem | `role="dialog" aria-modal="true"` com título e descrição ligados | Se alvo perder cota no clique final, exibe motivo e oferece voltar para fila ou trocar destino |
| **Reconciliação pós-crash** | `Tab` entre diff e 3 ações; sem botão destrutivo focado por padrão | `role="alertdialog"` com resumo do efeito desconhecido | Permite cancelar sem perder o diff nem o checkpoint |
| **Armazenamento & Retenção** | Árvore/tabela navegável por setas e `Tab`; confirmações destrutivas exigem foco explícito | `aria-live="assertive"` apenas para `ENOSPC` crítico; `polite` para conclusão de auditoria/arquivamento | Falha no arquivamento exibe rollback confirmado ("nenhum arquivo perdido"); erro em restauração mantém `.gz` intacto |
| **Avaliação pós-entrega** | `Tab` entre Positivo/Negativo/Retirar; `Enter` ou `Space` vota; foco preservado após atualização | Botões com nome e estado (`aria-pressed`); `aria-live="polite"` confirma voto/retirada | Erro de gravação preserva voto anterior e permite tentar novamente sem duplicar; reset tem confirmação de escopo |
| **Catálogo de preços** | Foco no botão "Verificar agora" e tabela de snapshots com botão "Reverter" | `aria-live="polite"` no resultado do sync | Sem rede ou schema inválido mantém snapshot anterior e exibe `checked_at` |

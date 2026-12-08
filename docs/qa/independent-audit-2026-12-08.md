# Harness Studio — Auditoria independente da Fase R

**Data:** 8 de dezembro de 2026 (referência do usuário: America/Sao_Paulo)  
**Base:** v0.1-r/workspace @ 6dfc9bddd798aec182474dcc8d94976be6bc356a  
**Raiz auditada:** C:\Users\PrgLu\Projetos\Harness Studio  
**Equipamento:** KobzBook4, Windows  
**Veredito:** correções necessárias antes da aprovação do Gate v0.1-R. Handoff autorizado e recomendado; aprovação de release e avanço para despacho real não decorrem deste relatório.

## 1. Conclusão executiva

A Fase R entregou uma base aproveitável: nova organização do workspace, temas, internacionalização, edição manual, contratos de sessões/Insights e a composição do core com leitores de cota. Não há fundamento nesta auditoria para jogar fora o trabalho ou reescrever a interface.

A declaração de que só restam problemas menores não se sustenta. Reproduções independentes confirmaram três falhas de integridade de arquivos e uma de inicialização do core. A suíte existente não cobre esses cenários, embora passe por muitos fluxos importantes. Há também problemas herdados da v0.1 nas cotas e no workflow de release, além de redução de escopo entre o plano aprovado e o relatório do Gate.

A recomendação é encerrar o Opus com um handoff factual, preservar seu histórico e passar ao Sol um ciclo de estabilização com testes de regressão. Ícone HS e F11 entram depois das correções que protegem os arquivos. O contrato de identificação da conta/assinatura deve ser definido agora e integrado antes do primeiro despacho real; o suporte operacional a um modelo futuro, como o caso Claude Max/Fable citado pelo usuário, pode ser adiado.

## 2. Método, evidências e limites

Foram revisados código, testes, histórico Git, configuração de build/release, plano v3, plano de execução da Fase R, requisitos v4 e relatório do Gate. Três revisões paralelas cobriram: editor/projetos; contas/cotas/cobrança; IPC/filesystem/processos/empacotamento. O responsável pela auditoria conferiu os caminhos centrais e executou reproduções específicas.

A aplicação e seus arquivos-fonte permaneceram no commit auditado. Testes adicionais ficaram em diretórios temporários ou ignorados. Não houve merge, tag, publicação, alteração de assinatura, login ou execução de sessões de modelos. Os testes de editor usam transportes em memória; o teste de IPC cria banco, pipe e token exclusivos em TEMP, sem imprimir o token.

Esta auditoria não refez o walkthrough visual do instalador, não certifica a seleção final do diálogo nativo e não produz uma nova medição de RAM/startup. Esses pontos continuam pendentes. Os resultados da auditoria não são uma certificação de ausência de vulnerabilidades.

**Instalador conferido, sem reconstrução:**

- apps/desktop/src-tauri/target/release/bundle/nsis/Harness Studio_0.1.0_x64-setup.exe
- SHA-256: 34473E357E545798062E050699FDE64187BA230BCA6B32C335205B1A6D68AC1A
- Artefato declarado no relatório do Opus como produzido do commit ae35dc9. O HEAD acrescenta o relatório de QA.

**Reproduções e registros locais:**

- apps/desktop/.superpowers/independent-audit/editor-races.test.ts
- apps/desktop/.superpowers/independent-audit/vitest.config.mts
- C:\Users\PrgLu\AppData\Local\Temp\harness-studio-independent-audit-20261208\

Uma cópia selecionada das evidências acompanha este relatório em docs/qa/audit-2026-12-08/. As reproduções são material de auditoria; o Sol deve transformá-las em testes permanentes, com localização, imports e fixtures apropriados, ao corrigir cada problema.

## 3. Verificação executada

| Verificação | Resultado | Interpretação |
|---|---|---|
| Vitest existente, excluindo bundle-smoke.test.ts | 129 arquivos; 966 testes; 961 passaram e 5 falharam | A execução completa realizada nesta auditoria não ficou verde |
| Repetição somente dos quatro arquivos com falhas, 1 worker e sem paralelismo entre arquivos | 35/35 passaram | Evidência de sensibilidade a carga/temporização; não substitui uma execução completa verde |
| Dois testes adicionais do editor, componentes/stores reais e filesystem em memória | Ambos falharam nas asserções de segurança; quatro asserções demonstraram os efeitos | Confirma A-01 e A-02; são falhas esperadas de regressões novas |
| Inicialização concorrente de dois servidores com banco/pipe temporários | Segunda inicialização EADDRINUSE; token da instância viva deixou de existir | Confirma A-03 |
| Quatro avaliações sintéticas de parser/guard | Plano Pro com 5h observada virou not_applicable; planos enterprise/unknown herdaram Plus; guard estático Max/Fable retornou ok | Confirma B-01/B-02 e demonstra a lacuna de identidade B-03; não prova cobertura comercial real |
| Typecheck recursivo | Todos os seis pacotes passaram | Sem erro de tipos |
| Biome CI | 415 arquivos; exit 0 | Sem correções automáticas |
| Cargo test --offline --locked | 71/71 passaram | Suíte Rust existente |
| Teste Rust adicional de alteração externa durante save, módulos originais em crate temporário | Falhou: save retornou Ok e substituiu a alteração externa; Cargo exit 101 | Confirma A-04; arquivo de prova exclusivo em TEMP |
| Cargo clippy --offline --locked --all-targets -- -D warnings | Exit 0 | Incluiu todos os targets |
| Git diff --check | Passou | Código rastreado preservado durante a auditoria |

Os cinco erros da primeira execução apareceram em AppClose.test.tsx, ControlsAudit.test.tsx, FileEditing.test.tsx e scripts-registry/runner.test.ts (dois timeouts de 30 s). Não foram declarados cinco defeitos de produto com base nesses erros: a repetição dirigida passou. A fragilidade do comando completo e dos tempos de espera, porém, precisa ser tratada como pendência de qualidade.

### Por que o smoke do bundle foi excluído

packages/core/test/bundle-smoke.test.ts:44–58 constrói e inicia o core de produção com o ambiente real. A composição atual inicia automaticamente os leitores de cota, enquanto esse teste não injeta leitores nem aplica a opção HS_E2E_REAL_CLI indicada nos documentos. A busca no código não encontrou essa proteção implementada.

A exclusão foi deliberada para que a auditoria não acionasse CLIs reais. Isso é uma lacuna de isolamento dos testes, não evidência de que um turno de modelo tenha sido consumido. O teste deve validar o bundle com leitores/processos isolados, ou o teste live deve ser separado e explicitamente autorizado.

## 4. Achados prioritários

**Severidade:** P1 = correção necessária antes de confiar nos fluxos afetados ou no Gate correspondente; P2 = defeito relevante/contrato a corrigir no ciclo apropriado. Não foi demonstrada exploração remota nem compromisso de credenciais.

### A-01 · P1 · Conteúdo de um projeto pode ser salvo em outro

**Estado:** reproduzido. **Origem:** edição/workspace da Fase R.

**Fontes:**

- apps/desktop/src/workspace/EditorArea.tsx:48 — key da aba é apenas tab.id.
- apps/desktop/src/views/explorer/FileTab.tsx:28–40 e :102 — raiz/callback mudam com o projeto; viewer não possui identidade por projeto.
- apps/desktop/src/views/explorer/FileViewer.tsx:93–94, :122, :134 e :151 — callback muda imediatamente; instância só reage a hasEditor/path e sincronização a revision.

Com dois projetos que possuem src/shared.ts, buffers carregados e revision igual, a troca de projeto preserva o documento do CodeMirror anterior. O callback já aponta para o buffer novo. A próxima edição envia o documento inteiro antigo ao buffer novo; salvar usa a raiz e o hash válidos do projeto novo.

**Reprodução:** o documento esperado era const project = "B"; mas o editor manteve const project = "A";. Após digitar "// edit in B", a chamada de escrita para B continha o texto de A. O transporte validou o hash de B; portanto, o mecanismo de conflito não impede essa troca de identidade. Nenhum arquivo real do usuário foi sobrescrito na prova.

Isso é diferente do “vazamento pequeno de memória” registrado no Gate. Há risco de perda/contaminação de conteúdo.

**Correção e aceite:** identidade do editor, buffer, undo e destino de escrita deve incluir projeto/raiz + caminho. A transição de layout não pode associar abas antigas à raiz nova. Testar A↔B com caminhos iguais, conteúdo diferente, buffers limpos/sujos, undo, gravação e hidratação lenta. O helper installFakeFs atual indexa só relPath: atualizar as fixtures de isolamento para considerar a raiz.

### A-02 · P1 · Salvar e fechar pode descartar edições posteriores

**Estado:** reproduzido. **Origem:** Fase R.

**Fonte:** apps/desktop/src/workspace/closeTab.ts:51–60; comportamento de saveBuffer em store/editorBuffers.ts.

Ao escolher Salvar na confirmação de fechamento da aba, o diálogo desaparece antes da conclusão da escrita. O editor continua editável. Se uma nova edição ocorre durante a gravação, saveBuffer preserva corretamente o texto novo em memória, mas resolvePendingClose fecha a aba e remove o buffer sem revalidar seu estado.

**Reprodução:** disco terminou com "first edit"; o texto adicional "new edit while save is pending" desapareceu do store, e a aba foi fechada.

**Correção e aceite:** depois de aguardar o save, revalidar geração/identidade e se o buffer continua limpo. Se houver edição nova, manter a aba. Verificar também troca de projeto, Ctrl+S concorrente, cancelamento e conflito. Não resolver apenas desabilitando o botão de confirmação.

### A-03 · P1 · Segunda instância destrói o token da instância em funcionamento

**Estado:** reproduzido. **Origem:** sequência de inicialização preexistente; a entrega atual continua vulnerável ao caso.

**Fontes:**

- packages/core/src/rpc/server.ts:241–246 e :469–478.
- packages/core/src/rpc/auth.ts:23–32.
- apps/desktop/src-tauri/src/pipe_client.rs:338–359.
- Ausência de mecanismo de instância única em lib.rs/Cargo.toml.

O servidor publica um token novo antes de adquirir o pipe. A segunda instância substitui o arquivo da primeira, falha com EADDRINUSE e remove seu token. O primeiro core continua vivo com o token antigo em memória, porém clientes novos não conseguem obtê-lo no arquivo.

**Saída da prova:**

~~~json
{
  "originalTokenMatchesLiveServer": true,
  "secondStart": "EADDRINUSE",
  "tokenFilePresentAfterSecondStart": false,
  "tokenStillMatchesLiveServer": false,
  "bugReproduced": true
}
~~~

**Correção e aceite:** ownership/exclusão mútua antes de publicar credenciais locais; startup e cleanup não podem modificar o token de outro core. Testar segunda abertura, reconexão e reinício. Instância única na UI melhora a experiência, mas não substitui a proteção no core.

### A-04 · P1 · Salvamento perde alteração externa concorrente

**Estado:** reproduzido. **Origem:** edição de arquivos da Fase R.

**Fontes:** apps/desktop/src-tauri/src/fs/write.rs:61–72, :164–171 e hook de teste :225–226.

O hash é verificado antes de escrever/sincronizar o temporário. Depois, o código substitui o arquivo sem conferir se outro escritor alterou seu conteúdo nesse intervalo. O rename atômico evita conteúdo parcialmente escrito, mas não garante que uma alteração concorrente seja preservada.

**Prova executada:** um crate temporário incluiu os módulos read.rs/write.rs originais por include!, com tipos e helper extraídos fielmente de fs/mod.rs. Usando o hook de teste existente, um escritor externo alterou race.md depois da sincronização do temporário. O resultado foi Ok, actual_disk_text="editor update", external_write_preserved=false e editor_replaced_external_write=true. A asserção de preservação/conflito falhou (Cargo exit 101). A suíte original de 71 testes não contém esse cenário. O crate e o arquivo de teste ficaram em TEMP e foram removidos; não foi alterado código do aplicativo.

**Correção e aceite:** definir a semântica de concorrência, serializar saves internos do mesmo arquivo e validar versão/identidade na etapa final. Para uma garantia sobre escritores externos, considerar a estratégia Windows apropriada de lock, identidade e recuperação. Repetir apenas uma leitura reduz a janela; não elimina todo TOCTOU. O teste existente de criação concorrente não cobre a substituição de arquivo.

### A-05 · P1 para release · Pipeline pode mascarar gate reprovado

**Estado:** confirmado no workflow e na documentação do shell; não foi disparado um workflow no GitHub. **Origem:** v0.1, commit cac87dd.

**Fonte:** .github/workflows/release.yml:43–49.

Lint, typecheck, Vitest, cargo test e Clippy estão no mesmo step PowerShell, sem conferir o código de saída de cada comando. O wrapper do GitHub encerra com o último LASTEXITCODE; a preferência nativa que transforma erros de executáveis em erros do PowerShell é false por padrão. Uma falha anterior pode ser seguida de Clippy verde, deixando o step verde.

**Correção e aceite:** separar cada gate em um step ou verificar imediatamente cada saída. Injetar uma falha controlada e comprovar que build/draft não executam. O workflow CI já usa steps separados; preservar essa abordagem.

Fontes oficiais consultadas:

- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#exit-codes-and-error-action-preference
- https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_preference_variables

### A-06 · P2 · Cancelar não interrompe o fluxo de Salvar tudo

**Estado:** encadeamento confirmado por leitura; não executado dinamicamente.

**Fontes:** workspace/appClose.ts:67–76; workspace/CloseAppDialog.tsx:37–51.

O botão Cancelar fica disponível, mas resolveAppClose retorna antes de tratá-lo quando pending.saving é true. Promise.all dos saves não tem prazo. O timeout de três segundos cobre flush de layout, não a gravação de arquivos. Uma pasta offline pode prender o fluxo.

**Aceite:** cancelar deve abandonar o fechamento e preservar a janela/buffers, invalidando a geração da solicitação. A conclusão posterior de uma gravação já iniciada não pode executar exitNow nem retomar o fechamento cancelado. Testar cancelar com save pendente, liberar sua resposta e verificar que a janela e o buffer permanecem. Não afirmar que uma gravação do sistema operacional foi cancelada quando isso não ocorreu. Tratar saves pendentes e conflitos sem empilhar decisões ambíguas.

### A-07 · P2 · Hidratação e seleção de projeto podem aceitar respostas antigas

**Estado:** confirmado por leitura; sem reprodução dinâmica.

**Fontes:** workspace/useCoreBootstrap.ts:95–101, :148; lib/projects.ts:152–164.

Preferências antigas podem substituir uma abertura iniciada pelo usuário durante a hidratação. Na abertura, há checagem de sequência antes de invalidateQueries, mas não depois desse await.

**Aceite:** geração da seleção ativa compartilhada e revalidada após fronteiras assíncronas; a hidratação não supera uma ação mais recente do usuário. Corrigir junto da identidade do editor.

## 5. Assinaturas, contas e modelos

### B-01 · P2 · Plano explicitamente desconhecido herda o antigo

**Fontes:** telemetry/quota/codex.ts:50–62, :163, :199–204; scheduler.ts:99–109.

O parser mapeia plus/pro/team/business; outros valores usam o fallback. Em uma leitura completa com planType enterprise ou unknown e fallback anterior Plus, a resposta continua codex:plus.

**Prova executada:** os dois payloads sintéticos produziram plan codex:plus com janelas observed.

**Correção:** diferenciar campo omitido em delta da mesma conta de plano explicitamente desconhecido em snapshot completo. Preservar o nome bruto e invalidar a decisão anterior. A origem das linhas problemáticas antecede a Fase R (e5de299/1237d48).

### B-02 · P2 · Catálogo fixo apaga cota observada

**Fonte:** telemetry/quota/normalize.ts:208–232; billing/plans.ts; normalize.test.ts:68–114.

Uma janela 5h observada com 37% em payload sintético rotulado Pro virou not_applicable, usedPct null, motivo plan_window_not_applicable. O teste existente reforça essa premissa.

Não se afirma aqui qual cota uma assinatura Pro real possui hoje. A prova demonstra que o programa pode apagar uma observação válida porque ela diverge de uma tabela estática.

**Correção:** preservar a observação, apresentar a contradição e decidir cobertura separadamente. Não usar o nome comercial como autoridade superior ao dado recebido. A linha que impõe a regra é herdada de e5de299.

### B-03 · Contrato obrigatório antes do despacho · Dados não são vinculados à conta

**Fontes:** db/repos/attestations.ts:26–49; db/repos/quota.ts:173–220; billing/attestations.ts; telemetry/quota/reader.ts.

Atestados são identificados por provider/name; cotas e última leitura por provider/bucket/window. Não há conta, workspace autenticado ou geração de autenticação nesses vínculos.

Após trocar a conta nativa, um atestado de “extra usage desligado” e lastValid de cota podem continuar pertencendo à conta anterior. O guard recebe o plano fornecido pelo chamador, sem identidade autenticada.

Uma chamada sintética checkDispatch com claude:max, fable e atestado válido retorna ok=true. Isso demonstra a regra estática implementada; **não comprova disponibilidade ou inclusão comercial do modelo em nenhuma assinatura real**. Não existe despacho real ativo na v0.1-R.

**Decisão recomendada:** introduzir ProviderAccountContext e decisões de cobertura vinculadas a conta/workspace/geração antes da v0.2 operacional. Uma escolha de plano no Routing Studio não é prova de assinatura.

### B-04 · P2 de integração · Delta de cota remove janelas não modificadas

**Fontes:** telemetry/quota/scheduler.ts:124–140, :221–249; telemetry/quota/codex.ts:246–249; indicators/useQuota.ts:17–24.

O core suporta delta esparso, mas a UI substitui todas as janelas do provedor. Um push contendo somente 5h remove 7d até o próximo refresh completo. O caminho real de push ainda não está conectado por adaptadores na produção atual.

**Aceite:** emitir snapshot completo ou declarar snapshot/delta no contrato e mesclar por conta/bucket/janela. Preservar janelas não presentes num delta e remover apenas por sinalização apropriada em snapshots/invalidations.

### B-05 · Política de cobrança deve ser definida no backend

settings.set aceita allow_additional_billing=true na RPC genérica, embora a tela apresente a configuração como não editável (rpc/methods.ts:255, :354–361; views/settings/BillingSection.tsx).

Não foi demonstrado gasto nem exploração. Antes de expor ações de agentes/MCP, tornar explícito o contrato: se cobrança extra está fora do escopo, rejeitar a ativação no core; se houver opt-in futuro, ação privilegiada com consentimento específico e auditoria. Um campo de configuração genérico não deve silenciosamente ampliar permissões financeiras.

### Arquitetura mínima recomendada

Separar quatro informações que hoje tendem a se misturar:

| Informação | Responsabilidade |
|---|---|
| Conta autenticada | Identificador opaco, workspace, modo de autenticação, geração |
| Assinatura observada | Plano bruto/normalizado, fonte, horário e estado de descoberta |
| Capacidades | Modelos/esforços/tiers e recursos observados no harness |
| Cobertura/autorização | Incluído, excluído ou desconhecido para a ação e o contexto atual |

O contexto deve contemplar dados observados, desconhecidos, indisponíveis e obsoletos. A troca de conta invalida cotas correntes, decisões e atestados do contexto anterior sem apagar seu histórico. Campos de identidade devem vir de interfaces nativas suportadas, sem extrair segredos de arquivos de autenticação.

O Codex já possui tipos locais gerados para account/read, alterações de conta e catálogo de modelos. Claude e Antigravity atualmente recebem plano por opção ou unknown; quando não houver fonte confiável, manter unknown visível. Não inventar uma detecção “automática” baseada na escolha do usuário.

**Escopo:** planejar contrato e migração agora; corrigir B-01/B-02 no saneamento da telemetria; ligar identidade/atestados/capacidades à autorização antes do primeiro dispatch real. O suporte efetivo a Fable e outros modelos futuros pode entrar depois, por testes de capacidade e cobertura. Não há motivo para fixar permanentemente o app na assinatura pessoal atual de Lucas.

## 6. Segurança: pendências proporcionais

- O cache RegisteredRoots retorna em cache hit sem verificar remoções: remover um projeto não revoga imediatamente o acesso Rust à raiz. Planejar invalidação por evento/geração e teste de revogação.
- CSP é null. Markdown e Mermaid são sanitizados, mas uma WebView comprometida possui core_call genérico e pode cadastrar outras raízes. Não foi reproduzida XSS ou exploração; tratar como endurecimento e definição de concessão de acesso, especialmente antes de agentes com escrita.
- As verificações de caminhos barram travessia, ADS, nomes reservados e links estáticos fora da raiz. Operações por nome continuam sujeitas a considerações de TOCTOU; não converter isso em alegação de exploração sem prova.
- O Job Object, watchdog de pai, handshake com token aleatório e timeout de IPC são componentes úteis a preservar.

## 7. Conformidade do escopo e produto

O plano v3 e a matriz v4 ainda exigem R.8 (Routing Studio v1), R.12 (E2E empacotado) e R.13 (revisão visual independente e novas medições). O relatório final os exclui. O registro de uma ruling não equivale por si só à aprovação do usuário para retirar um critério de aceite.

Além disso, dispatch.options/dispatch.preview previstos em R.6 não estão implementados; o seletor usa capabilities existentes e não a integração política/guard prevista. Isso deve aparecer no handoff como lacuna rastreável, e não ficar escondido sob “somente envio real é futuro”.

| Área | Avaliação |
|---|---|
| Temas, tipografia, i18n, workspace, editor básico | Implementados e aproveitáveis; editor precisa dos reparos de integridade |
| QuotaScheduler de produção | Corrigido/instanciado; normalização e identidade ainda precisam evoluir |
| Zero-Cota | Implementado; testes existentes cobrem dados e idiomas |
| Agent Dock | Estrutura implementada; sessões reais ainda futuras |
| Warm Chats | Contratos/superfícies preparadas; retomada/temperatura real e calibração continuam futuras |
| Insights | Cotas reais; métricas sem fonte rotuladas indisponíveis; não tratar placeholders como analytics entregues |
| Direto/Orquestrador | Envio real desativado; adaptadores/runs não entregues |
| Routing v1 e preview | Lacuna frente ao plano aprovado; replanejar explicitamente |
| E2E/QA visual/performance | Pendentes; os 272 ms/73 MB relatados não substituem a bateria e árvore de processos previstas |

**Última direção do usuário prevalece:** os três círculos de cota devem permanecer ao lado de Harness Studio no topo; busca à direita; controles operacionais no centro do rodapé. Há documentos que ainda descrevem mover o círculo principal para o Dock deixando um fantasma no topo e permitem controles extras no cabeçalho. Reconciliar a especificação com a instrução mais recente antes de implementar sessões. Contexto é por sessão; cota pertence à conta/pool, não a cada painel isoladamente.

### Ícone HS e modo F11

O arquivo empacotado icons/icon.png ainda contém o H antigo, enquanto a marca da UI mostra HS. Atualizar a família de assets aprovada (PNG/ICO e tamanhos configurados), reconstruir o instalador e verificar executável, janela, taskbar e Alt+Tab. Não assumir que tudo seja cache do Windows.

F11 não está implementado. A API Tauri oferece setFullscreen(boolean), com permissão core:window:allow-set-fullscreen. Implementar alternância reversível, comando localizado na paleta e retorno à geometria/estado anterior; manter a barra nativa/Snap no modo normal. Isso não exige redesenhar toda a barra de título.

Fonte oficial: https://v2.tauri.app/reference/javascript/api/namespacewindow/#setfullscreen

## 8. Avaliação do trabalho do Opus e sequência de continuidade

O trabalho do Opus tem estrutura, testes e decisões úteis. A deficiência principal está na integração dos estados e na força das evidências do Gate: muitos testes isolados não demonstram isolamento entre projetos, concorrência de saves ou comportamento empacotado completo. Algumas pendências chamadas de menores afetam dados; outras são pressupostos herdados de etapas anteriores.

Não é tecnicamente sustentado concluir, a partir desta entrega, que um modelo mais caro eliminaria os erros ou que Sol e Neon têm desempenho equivalente. Para este ciclo, usar Sol 6.2 diretamente, com esforço alto disponível, uma tarefa bem delimitada por vez e revisão independente é uma escolha de processo — não uma promessa de benchmark. Não introduzir roteamento automático Neon→Hydrogen enquanto a base ainda precisa dessa estabilização.

**Ordem proposta:**

1. Opus registra o estado e o handoff, sem iniciar uma onda ampla de desenvolvimento.
2. Sol incorpora reproduções e corrige A-01/A-02; cobre hidratação, fechamento e cancelamento relacionados.
3. Sol corrige A-03 e o cenário de concorrência de escrita A-04, com revisão de segurança.
4. Corrige o workflow de release e o isolamento do smoke; estabiliza os testes sem mascarar timeouts/asserções.
5. Corrige B-01/B-02 e resolve o contrato snapshot/delta; registra o ADR de identidade/assinatura/entitlement.
6. Entrega ícone HS e F11 em commits separados, mantendo a direção visual aprovada.
7. Reconcilia R.8/R.12/R.13, dispatch.options/preview e critérios de aceite; executa os cenários empacotados e novas medições necessários ao Gate.
8. Retorna ao Gate com evidência do commit/instalador final. Implementação dos adaptadores e autorização ligada à identidade precedem a ativação de modelos na v0.2.

Cada feature/fix deve terminar em commit coerente, testes relevantes e evidência. Revisões de arquivos, IPC e autorização precisam de sessão independente. Se o revisor não estiver disponível, marcar “revisão pendente”; não converter indisponibilidade em aprovação.

O repositório GitHub já criado pelo usuário deve ser preservado. O checkout local não tinha origin na leitura desta auditoria: no fechamento, associar somente a URL exata verificada, sem criar outro repositório, reescrever histórico ou fazer force-push. Commits locais não exigem aprovar o Gate. Publicação/merge/tag permanecem decisões separadas.

## 9. Roteiro mínimo de aprovação após correções

1. Dois projetos, mesmos caminhos, alternância repetida, conteúdos e undo distintos; salvar nunca cruza raízes.
2. Editar durante save e durante “salvar e fechar”; texto posterior permanece; cancelamento funcional.
3. Escritor externo muda arquivo entre verificação e replace; o resultado respeita a política documentada sem perda silenciosa.
4. Abrir duas instâncias/reconectar; token da instância viva preservado.
5. Fluxo nativo completo Abrir pasta, caminho Unicode e pasta sem Git no binário empacotado.
6. Fechar dirty, comparar, recarregar e sobrescrever confirmando no instalador final.
7. Testes completos reproduzíveis; falha controlada bloqueia release; testes comuns não abrem CLIs reais.
8. Tema/idioma/layout/projeto persistem; cabeçalho/rodapé seguem a última decisão do usuário.
9. Ícone atualizado em todas as superfícies e F11 reversível sem perder buffers.
10. Benchmark com escopo e árvore de processos explícitos; first-useful-data associado a dado real.
11. Antes de ativar dispatch: conta/tier/cobertura/atestados corretos, troca de conta invalida decisões antigas e unknown bloqueia autorização não comprovada.

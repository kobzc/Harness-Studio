# ADR-0029 — Edição visual, preparação local e acesso privado

**Data** 12 de dezembro de 2026 · **Estado** implementada com limites de escopo

## Contexto

O caminho curto é abrir uma pasta e conversar no Direto. A preparação de trabalho, a coordenação, o monitoramento e o acesso por telefone precisam permanecer opcionais. Uma decisão feita em um card, em um manifesto de catálogo ou em outro dispositivo não pode conceder permissão implícita para escrever, executar ou gastar.

## Decisão

### Roteamento e conversas

Cards e Canvas têm o mesmo editor e a mesma política v2. A apresentação fica no dispositivo. A mudança de layout mantém as edições ainda não aplicadas. Cada perfil usa as combinações de assinatura retornadas por `direct.providers`. Um alvo antigo pode continuar visível no YAML sem ser elegível para nova seleção. O core verifica admissibilidade e versão na operação governada.

`coordination` seleciona ausência, individual ou global. A política existente sem esse campo continua com o coordenador global definido na versão 2. Não se apagam os perfis individuais ao escolher outra modalidade. Em modo individual cada coordenador só pode delegar dentro do próprio harness. Revisão que exija um segundo provedor continua exigindo outra identidade. O perfil global pode coordenar a equipe autorizada. N0 permanece local. O Direto conserva o contrato da [ADR-0028](0028-permissoes-nativas-e-zero-cota.md).

### Zero-Cota e preparação SDD

O core consulta dados disponíveis e classifica intenções e seguimentos localmente. O cliente apresenta documentos, atividades e fontes. O guia SDD grava `SPEC-HS.md` pela API da pasta com hash esperado. Sete identificadores estáveis permitem reabrir o arquivo em outro idioma. Conteúdo incompatível exige revisão no editor. A aprovação fica no dispositivo por projeto e hash. Cada ação posterior relê a versão, e uma alteração invalida a autorização de usar aquele texto.

O plano inicial é uma sequência de até 24 etapas. `tasks.create` guarda `specRef` com caminho e hash. `taskPlan.save` recebe dependências e critérios. A revisão e as evidências ficam na tarefa e no Verify existentes. A preparação de mensagem cria um rascunho revisável. Nenhuma dessas ações envia um turno ou altera a permissão da pasta. A aprovação de SDD é uma decisão editorial local, sem valor de autorização de execução.

### Operações e fronteiras

- O terminal manual continua em ConPTY. MCP e ACP compartilham a validação de comandos de projeto. O Terminal mostra os 12 registros recentes do processo filtrados por projeto, com saída sanitizada de até 16 mil caracteres por comando ao terminar. Não há acesso ao stdin do terminal pessoal.
- A janela externa do WebView pertence ao desktop. Só `main` possui capacidades Tauri do HS. O operador informa a origem de desenvolvimento com IPv4 literal em loopback. A navegação fica presa à origem. Download e nova janela são recusados. O modo por turno é desligado, leitura ou interação. A ferramenta exige confirmação nativa por ação. O core reserva a solicitação uma vez e o shell confere a identidade antes de executar um script fixo. A página é entrada não confiável. Uma ação sobre um botão pode ter efeitos no serviço local. A restrição de navegação não equivale a isolamento de rede de todos os recursos da página.
- O catálogo admite dados declarativos. Um item pode preencher rascunho, consultar a camada local ou navegar para uma tela registrada. A agenda guarda horário e estado localmente. Marca início antes do RPC. Interrupção após o início exige conferência humana para evitar repetir efeitos.
- O serviço móvel vive no core supervisionado. Requer ação nativa, chave e certificado HTTPS locais. Escuta em loopback ou no endereço privado definido pelo operador. Usa porta alocada pelo sistema e chave aleatória de sessão de 256 bits válida por até 30 minutos. A chave não integra a URL. O cliente mantém a chave em memória. Rotação, parada, troca de projeto e fechamento do core encerram o acesso.
- A API móvel limita ações a status do projeto ativo, consulta local sem a ponte de arquivos, criação de rascunho, recusa e recomendação de aprovação. Trechos de conversas, tarefas e propostas podem conter dados sensíveis mesmo após filtragem. Compartilhar a chave só com o próprio dispositivo. A aprovação positiva continua no shell nativo. A interface privada não fornece RPC geral, shell ou credenciais de CLI.

## Alternativas e consequências

O guia equivalente evita instalar Spec Kit e interpretar projetos sem autorização. A primeira entrega atende a um documento guiado por pasta. Agenda e catálogo dependem do perfil local. Hospedar no core evita replicar o banco e expor uma interface permanente, com a contrapartida de depender de um desktop ativo e de certificado confiável. Controle do desktop inteiro, instalação de plugins executáveis, autorização financeira remota e serviço público ficam fora dessas permissões.

A [arquitetura do workspace](../spec/Harness-Studio-Arquitetura-Workspace-v4.md) e o [plano de integrações](../plans/Integracao-Grok-Cursor-OpenCode.md) distinguem mecanismos implementados e futuras promoções.

# Harness Studio · Guia de uso local

## Primeiro trabalho

1. Abra a pasta no seletor do projeto. Arquivos locais novos e modificados ficam disponíveis dentro das permissões. Não é preciso iniciar um repositório para conversar.
2. Abra o Dispatcher e escolha Direto. Selecione a conexão autenticada, o modelo e o esforço. Use o login oficial se a conexão estiver indisponível. Escolha a permissão da conversa antes de enviar.
3. Para uma consulta sem usar IA, mude para Zero-Cota. Experimente “Quais Specs existem?”, “Quais planos existem?”, “Quais agentes estão trabalhando?” e “Quais são as permissões?”. Use **Ler aqui** para um trecho ou **Abrir no editor** para continuar. Os resultados dependem das fontes locais, da pasta e das permissões.
4. Para preparar uma equipe, abra Routing. Em **Cards** ou **Canvas**, selecione o harness, papel e nível. Ajuste o perfil no diálogo. A preferência visual é salva localmente. Só **Aplicar** altera a política. Uma conexão sem catálogo mostra o que está salvo e pede a verificação no Direto.

## Preparar e aprovar uma Spec

Use **Abrir SDD** no Explorer e expanda **Preparar Spec**. Responda às perguntas e use **Documentos da pasta** como referência. Informe uma etapa por linha, em ordem. Use **Salvar rascunho** antes de sair do projeto. Recolher o guia mantém o texto enquanto a tela está montada.

Confira o Markdown na revisão e aprove a versão. O guia trabalha com `SPEC-HS.md` na raiz e conserva a referência do hash aprovado. Se o arquivo tiver outro formato, abra-o no editor. Se ele mudar fora do HS, confira as alterações e recarregue a tela antes de aprovar de novo.

Use **Criar tarefa e plano** para vincular as etapas. Acompanhe a tarefa e execute Verify conforme a configuração do projeto. **Preparar no Orquestrador** cria uma mensagem na caixa de rascunhos. Revise e decida se deseja enviá-la. N0 permanece local.

## Terminal, navegador e Computer Use

O Terminal reúne a sessão manual e **Comandos dos agentes**. Para permitir testes ou scripts do projeto via agente, habilite os comandos no Direto para aquele envio e confira o executável e os argumentos na janela nativa. Um script do projeto pode alterar arquivos ou acessar a rede. Verifique seu conteúdo antes de autorizá-lo.

Com uma aplicação de desenvolvimento sua já em execução, abra **Direto → Navegador local**. Exemplo de endereço válido com a barra final é `http://127.0.0.1:3000/`. A porta deve ser pelo menos 1024. Não use credenciais, parâmetros ou fragmentos. Para mudar de origem, feche a prévia anterior.

O controle pelo agente vem desligado. **Abrir e ler** permite solicitar a abertura e o texto da página. **Ler, rolar e clicar** acrescenta rolagem e clique por texto de botão único. A prévia do agente é separada da manual. Cada ação requer nova confirmação no desktop. A leitura pode enviar ao provedor até 8 mil caracteres visíveis. Use apenas aplicações de confiança sem segredos na página. Um clique pode mudar o estado do servidor.

## Marketplace e agenda

Em **Configurações → Marketplace local**, expanda um item para conferir o conteúdo. Adicione-o ao projeto e use-o quando quiser. Agente e skill preenchem rascunhos, plugin executa uma consulta local e extensão abre uma tela conhecida. **Remover** retira o item da seleção. O catálogo importa uma lista JSON de até 40 entradas e arquivo de até 50.000 bytes. Exemplo para importar em um projeto de teste

```json
[
  { "kind": "agent", "title": "Revisor de aceite", "value": "Confira os critérios da Spec e indique quais ainda não têm evidência." },
  { "kind": "skill", "title": "Planejar testes", "value": "Prepare um plano de verificação para a mudança selecionada." },
  { "kind": "plugin", "title": "Listar documentos", "value": "Quais Specs existem?" },
  { "kind": "extension", "title": "Abrir perfis", "value": "routing" }
]
```

Em **Agenda do projeto**, informe a atividade, escolha tarefa ou rascunho e a data e hora locais. Itens vencidos aguardam a abertura do projeto. Se um item ficar iniciado após uma interrupção, confira a lista de tarefas ou os rascunhos antes de recriá-lo. Remover o agendamento não apaga uma tarefa já criada.

## Acesso móvel em servidor próprio

O próprio computador que roda o HS hospeda o serviço. Por padrão nada escuta até o usuário iniciar a sessão. A configuração a seguir pressupõe uma rede privada confiável, um certificado válido para o IP escolhido e um dispositivo que confie na autoridade emissora.

1. No diretório de dados do HS, normalmente `%LOCALAPPDATA%\HarnessStudio` no Windows ou o valor de `HARNESS_STUDIO_DATA_DIR`, disponibilize a cadeia de certificado em `mobile-cert.pem` e a chave privada correspondente em `mobile-key.pem`. Mantenha a chave fora da pasta de projeto, com acesso restrito ao usuário do HS. Não compartilhe o arquivo da chave.
2. Para um telefone na mesma rede, defina `HS_MOBILE_ADDRESS` no ambiente de inicialização do desktop com o IPv4 privado da máquina. São aceitas as faixas 10/8, 172.16/12 e 192.168/16. O padrão `127.0.0.1` atende somente a máquina local. Não publique portas nem configure redirecionamentos.
3. Abra o projeto. Em **Configurações → Acesso móvel**, use **Ativar HTTPS privado** e confirme o aviso nativo. Abra no telefone o endereço HTTPS mostrado com a porta atribuída. Não ignore erros de certificado. Transfira por canal privado a chave de sessão mostrada nos detalhes. Não coloque a chave na URL.
4. Consulte o Zero-Cota, acompanhe atividades e conversas e envie rascunhos para revisão. A recomendação de aprovação aparece no desktop. A recusa encerra o pedido pendente. A autorização positiva de uma operação protegida precisa da confirmação nativa local.
5. **Desconectar** limpa a sessão na página. **Revogar acesso móvel** no desktop encerra o servidor e invalida a chave. O limite é 30 minutos. Uma nova sessão gera outra chave. Encerrar o core ou mudar de projeto também encerra o acesso.

O telefone recebe trechos de conversas, tarefas e propostas. Trate essas informações como privadas. O serviço exige o desktop ativo. A entrega não configura DNS, túnel, firewall, hospedagem pública ou instalação de aplicativo no aparelho.

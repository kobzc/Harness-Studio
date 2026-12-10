# ADR-0025 — Identidade e autorização do IPC local

- **Estado** Proposta para a estabilização v0.1-R
- **Data** 2026-12-09
- **Complementa** [ADR-0001](0001-processos.md), [ADR-0016](0016-ciclo-de-vida-de-projetos.md) e [ADR-0024](0024-contexto-autenticado-de-provedor.md)

## Modelo de confiança

O core supervisionado pertence à instância Tauri que o iniciou. A identidade do processo vem do supervisor e do identificador de processo observado no endpoint pelo sistema operacional. A sessão privilegiada precisa também de uma credencial aleatória por inicialização, entregue ao processo filho por um canal herdado e mantida fora de argumentos, ambiente, SQLite e disco. O campo `client` do JSON-RPC é um rótulo diagnóstico.

O arquivo `core.token` habilita uma sessão local com operações explicitamente autorizadas para ferramentas e para `hs`. Estado, projetos já registrados, relatórios e cotas continuam acessíveis por essa sessão. A sessão pode selecionar um cadastro existente e solicitar a leitura de cota. Cadastro e remoção de raízes, mutação de preferências ou atestados, aplicação de políticas e execução de Verify requerem a sessão supervisionada e as verificações do comando. A escolha de pasta e a confirmação de Verify continuam nativas. O RPC genérico `scripts.run` fica fechado no endpoint supervisionado. Comandos CLI usados para as mutações recebem recusa explícita e indicam o fluxo desktop enquanto não houver concessão própria para cada operação.

No Windows, o proprietário esperado do pipe e do token é o usuário que iniciou a sessão. A DACL concede controle a esse SID e a `SYSTEM`. O pipe também nega o SID de logon `NETWORK`. A aplicação não protege contra um administrador que possa assumir a propriedade, contra o comprometimento do shell ou do core, ou contra todos os processos maliciosos sob a mesma identidade Windows. A separação de papéis impede que a simples leitura do token em disco eleve uma sessão de ferramenta ao nível do shell.

## Alternativas avaliadas

| Alternativa | Efeito |
|---|---|
| Manter um único token com DACL mais restrita | Reduz o acesso de outras contas. Qualquer leitor sob a conta do proprietário continua com toda a autoridade da aplicação. |
| Trocar o IPC por um broker Win32 com pipes separados | Permite impor DACL e rejeição de clientes remotos já na criação. Exige mudar supervisão, conexão CLI e transporte do core. |
| Manter o pipe e separar credenciais e autorização | Conserva o protocolo, o cliente de leitura e a supervisão. O shell tem de verificar a identidade do peer e concluir o endurecimento antes da publicação. O período anterior à publicação exige que o core recuse clientes. |

## Decisão para a Fase R

Manter o named pipe e a exclusividade do arquivo de token. O core toma a posse do endpoint e trava o caminho do token antes de aceitar autenticação. O shell verifica o PID e o proprietário do pipe, aplica e lê de volta a DACL e prepara o token de ferramenta num arquivo exclusivo com ACL explícita. O core mantém a trava SQLite até publicar o arquivo preparado por rename. Em seguida fecha conexões aceitas durante a preparação e libera `core.hello`. Cada nova geração recebe duas credenciais novas. Um endpoint existente, uma identidade incompatível ou uma falha ao preparar os recursos interrompem a inicialização.

O shell retém o handle Win32 do processo lançado e, antes de usar sua credencial, verifica liveness, PID do servidor e ACL do pipe. O estado `Ready` depende do handshake privilegiado. `hs` usa o token de ferramenta. Seu cliente ainda não autentica o servidor independentemente do caminho configurado e da proteção do arquivo. Durante a reinicialização o processo anterior perde o endpoint. Um encerramento abrupto pode deixar token inerte e, fora do Windows, um socket de filesystem que exige limpeza. O shutdown normal do core remove o token que possui. A ACL e a revogação operam na fronteira do transporte, com os limites de operações já admitidas documentados na ADR-0017.

A sessão da WebView continua sujeita ao S-02. Autenticação de transporte e autorização do método não liberam escrita de agentes, autenticação de provedores nem despacho real. O contrato de identidade para parceiros operacionais e a alternativa de um broker criado integralmente com ACL nativa ficam para decisão própria caso novos cenários exijam outra fronteira do sistema operacional.

## Autenticação do servidor pela CLI

No Windows, a CLI valida o nome do pipe local antes de ler a credencial. Valida o formato do arquivo de token antes de conectar e as propriedades da resposta de `core.hello` antes de solicitar operações. Uma credencial antiga produz recusa no handshake. Uma nova invocação lê o token atual. A CLI não reexecuta comandos após perda da conexão. Essas verificações limitam erros de configuração e protocolo. A autenticação independente do processo servidor permanece pendente. [Nomes de pipe Win32](https://learn.microsoft.com/windows/win32/ipc/pipe-names)

| Alternativa futura | Garantia e custo |
|---|---|
| Reusar um transporte Win32 no `hs` | Publicar sob a trava um registro protegido com endpoint, PID, hora de criação e credencial da geração. Verificar ACL, processo e PID no mesmo handle que conduz o handshake e os RPCs. A CLI é hoje um binário TypeScript e precisa distribuir e manter esse transporte nativo. ACLs delimitam as contas, com confiança no SID proprietário. |
| Autenticar toda a sessão por criptografia | Exige uma raiz de confiança independente do token de ferramenta, vínculo por geração e autenticação dos frames. Muda o protocolo e a distribuição de credenciais. |
| Conferir outro handle e depois abrir o pipe em Node | Deixa um intervalo entre verificação e abertura. Descartada. |

Na opção nativa, arquivos antigos ou endpoints concorrentes devem falhar antes do envio de credenciais. O transporte pode reler o registro e repetir somente a conexão antes do primeiro RPC. Uma credencial, um PID ou um desafio isolados não autenticam toda a sessão. Um processo com o SID proprietário pode ter acesso aos objetos dessa identidade conforme as permissões do Windows.

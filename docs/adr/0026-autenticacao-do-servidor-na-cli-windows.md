# ADR-0026 — Autenticação do servidor na CLI Windows

- **Status** Implementação local, homologação da distribuição pendente
- **Data** 2026-12-10
- **Complementa** [ADR-0025](0025-identidade-e-autorizacao-do-ipc-local.md)

## Contexto

O shell retém o handle do core que iniciou. No pipe conectado verifica a DACL, o PID observado pelo Windows e se o processo esperado continua vivo. A CLI TypeScript usa `node:net`. Ela verifica o nome do pipe local, a forma do token e o resultado do handshake. As APIs públicas desse transporte não fornecem a identidade Win32 do servidor para uma checagem no próprio handle. O NSIS ainda só distribui o recurso do core. A CLI `hs` é um pacote privado do monorepo.

## Decisão proposta

Usar um pequeno transporte Win32 distribuído junto à versão correspondente da CLI. A autoridade inicial é o supervisor que abriu o handle do filho. Sob a trava de publicação vigente, o core deve publicar atomicamente o endpoint, o PID, o `FILETIME` exato de criação do processo, a geração e a credencial de ferramenta. A CLI pode usar os overrides de pasta e pipe para selecionar uma instância. A seleção só é aceita quando coincide com o registro verificado.

O transporte deve validar o proprietário, a DACL e a identidade do registro por handle, incluindo o diretório previsto e a ausência de redirecionamento. Deve abrir o pipe com SQOS de identificação e verificar DACL e PID no **mesmo handle** que enviará `core.hello` e todos os RPCs. Para o processo identificado, deve reter seu handle, confirmar SID, hora de criação exata e liveness antes de enviar qualquer credencial. Use representação de inteiro de 64 bits ou texto decimal para o `FILETIME` no contrato. Uma credencial válida conserva o papel de ferramenta. O token de ferramenta autoriza operações pelo método e continua com as restrições da ADR-0025.

O transporte deve ser localizado por caminho absoluto ancorado na distribuição da CLI. A distribuição precisa prever versão, verificação da integridade por manifesto ancorado na própria distribuição, atualização e rollback do par CLI/transporte. Se o binário ou o registro falhar na validação, a CLI recusa o comando. Em reinício, a CLI pode reler o registro e repetir a conexão dentro de um prazo limitado antes de enviar o primeiro RPC do comando. Depois que esse RPC for enviado, a queda encerra a tentativa sem reexecução. Uma nova invocação pode autenticar a geração seguinte.

O alcance continua limitado ao modelo que confia no SID proprietário. Um processo malicioso com o mesmo SID pode atuar sobre objetos e processos acessíveis à conta. Resistir a esse adversário exige outra identidade ou outra raiz de autoridade fora de seu alcance. [PID do servidor](https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-getnamedpipeserverprocessid) · [Hora de criação do processo](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocesstimes) · [ACL de pipes](https://learn.microsoft.com/windows/win32/ipc/named-pipe-security-and-access-rights)

| Alternativa | Limite ou custo |
|---|---|
| Verificar outro handle e conectar com Node em seguida | A sessão usada permanece desvinculada. A abertura por nome pode observar uma geração diferente. |
| Usar internals do `net.Socket` | Depende de APIs privadas do runtime e conflita com a manutenção do cliente. |
| Verificar apenas token, DACL, nome/PID ou assinatura de Node | Titularidade da credencial, conta e runtime são sinais distintos da geração supervisionada e do script em execução. |
| Serviço com outra identidade ou canal autenticado com chave protegida | Pode elevar a garantia contra processos do mesmo SID. Exige autoridade separada, outro ciclo de instalação e um novo modelo de ameaça. |

## Evidência de aceite

- Confirmar que nenhuma credencial ou RPC é transmitido quando registro, endpoint, geração, ACL ou identidade do processo divergem.
- Exercitar encerramento do core entre abertura e checagem, troca de geração antes do primeiro RPC, resposta ambígua depois do envio e servidor concorrente.
- Usar o core supervisionado no teste positivo e confirmar que a sessão mantém o papel de ferramenta. A fixture Node sem supervisor não representa a mesma fronteira de autorização.
- Exercitar binário nativo ausente, adulterado ou de versão incompatível e um ambiente com `PATH` e diretório corrente diferentes, no pacote da CLI efetivamente entregue.

## Implementação

O supervisor Windows prepara o registro `core.token.endpoint` sob a mesma trava de publicação da credencial de ferramenta. O registro contém sua própria credencial, endpoint, PID, FILETIME de criação em decimal e geração, com ACL restritiva. O helper `hs-transport.exe` confere a identidade do arquivo aberto e da conexão, retém o handle do processo e verifica novamente a geração antes do handshake e do primeiro RPC. O pipe autenticado usa I/O sobreposto para encaminhar pedidos e respostas pela mesma conexão. A CLI termina a tentativa quando o transporte cai.

`pnpm --filter @hs/cli build:native` monta o bundle da CLI, o helper nativo e o manifesto local. O executável é resolvido no diretório de distribuição e seu SHA-256 é comparado com o manifesto antes da inicialização. O alvo de publicação permanece o pacote privado da CLI. A homologação do instalador NSIS e a validação de atualização e rollback do par continuam pendentes. O modelo de confiança do SID proprietário permanece o descrito nesta ADR.

O runner WebDriver `--operations` validou o cliente empacotado contra o core supervisionado e registrou as recusas diante de um pipe divergente e de um registro sem ACL adequada. A evidência e o comando de reprodução estão no [handoff](../handoff/NEXT_SESSION_HANDOFF.md#validação-operacional).

# ADR-0017 — Contrato de Edição Manual de Arquivos pelo Usuário

- **Status:** Proposta
- **Data:** 2026-12-07
- **Relaciona-se a:** ADR-0013 (visualização somente leitura), Gates de escrita autônoma (v0.3)

## Contexto

O PO pediu edição real no editor com abas: alterações não salvas, salvamento explícito, `Ctrl+S`, detecção de alteração externa e conflito, validação de caminho e limites. A escrita **por agentes** continua bloqueada até o Gate de escrita da v0.3 (worktree isolado, um escritor, aprovação humana). As duas permissões não podem se confundir.

## Decisão

1. **Novo comando Tauri `fs_write_file`** (Rust, no shell), com a assinatura `{ root, relPath, content, expectedSha256 | null }` e a resposta `{ sha256, bytes, mtime }`.
2. **Validação de caminho idêntica à de `fs_read_file`:** recusa travessia (`..`), caminhos absolutos, *junctions* e *symlinks* que saiam da raiz, *Alternate Data Streams* (`:`), nomes reservados do Windows (`CON`, `NUL`…) e escrita dentro de `.git/`.
3. **Limites:** no máximo 2 MiB por arquivo; apenas UTF-8 válido. Os finais de linha são preservados como o arquivo original tinha.
4. **Concorrência:** se `expectedSha256` não bater com o arquivo atual, o comando devolve `E_CONFLICT` com o hash atual e não grava. Arquivo novo exige `expectedSha256 = null` e que o arquivo não exista.
5. **Publicação:** grava e sincroniza um temporário no mesmo diretório antes de publicar o conteúdo. A publicação distingue criação exclusiva e substituição, conforme abaixo.
6. **Separação de privilégio:** o comando existe **somente** no shell Tauri e é chamado pela UI por ação explícita do usuário (`Ctrl+S` ou botão). **O core não tem método RPC de escrita de arquivos do projeto**, e nenhum adaptador de harness pode chegar a este comando. A permissão de agentes continua governada pelo motor de política (ADR-0019) e pelos Gates da v0.3.
7. **UI:** o estado sujo é guardado por aba (conteúdo + hash base). Fechar uma aba ou o app com alterações pede confirmação. A faixa de conflito oferece Comparar (abre o diff), Recarregar do disco e Manter a minha (grava com o hash novo, depois de confirmar).
8. **Watcher:** alteração externa numa aba limpa recarrega sozinha. Numa aba suja, mostra a faixa de conflito.

## Concorrência de gravação na Fase R

O shell serializa gravações internas pelo destino canônico. Depois de sincronizar o temporário, verifica novamente o caminho, a identidade do arquivo (volume e identificador) e seu SHA-256. Uma divergência nessa etapa devolve conflito e preserva o arquivo no destino.

No Windows, a validação final mantém o arquivo aberto sem compartilhamento de escrita. O compartilhamento de exclusão permite a substituição nativa e ainda permite que outro programa mova o nome. O shell usa [ReplaceFileW com backup](https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-replacefilew) e confere o arquivo deslocado. Se ele diferir ou não puder ser confirmado, o shell devolve `E_WRITE_RECOVERY` com o caminho da cópia preservada e mantém o buffer no editor. Nesse caso, o destino já pode conter a versão do editor. A cópia permite reconciliar as versões sem uma restauração automática que também concorreria pela gravação.

Na criação exclusiva, o Windows publica o temporário com `MoveFileExW` no mesmo volume, sem as opções de substituir o destino ou copiar. Em Unix, a publicação usa um hard link. Um arquivo regular que surge no mesmo destino durante o salvamento é preservado e causa `E_EXISTS`. Uma falha que impeça a publicação retorna o erro de I/O, inclusive em Unix num volume sem hard links. Em caso de erro, o shell tenta remover o temporário. Outro processo pode impedir essa limpeza ao manter o arquivo aberto. [Contrato do MoveFileExW](https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-movefileexw)

O shell resolve novamente o caminho relativo solicitado tanto na criação como na substituição. Se um alias de diretório tiver mudado de destino, a criação recusa publicar na pasta anterior. As verificações por caminho não prendem a identidade dos diretórios entre a resolução e a chamada nativa. Renomear um diretório que contém o temporário também pode impedir sua remoção pelo nome original. Não há varredura automática para apagar temporários abandonados.

Em Unix, a troca por `rename` preserva a atomicidade e reaplica a checagem final. Uma alteração externa entre essa checagem e o `rename` ainda pode ser substituída. O contrato de recuperação de substituição tardia descrito acima é específico do Windows. A validação de caminhos continua sujeita a alterações externas no namespace durante a chamada nativa.

## Revogação de cadastro e retomada do watcher

Listagem, busca, leitura e gravação consultam o cadastro do core antes de cada chamada de filesystem. Uma operação admitida por essa consulta pode terminar enquanto o projeto é removido. O sistema não cancela atomicamente I/O em andamento nem recupera dados que já foram entregues ao cliente. Uma nova consulta que já observa a remoção recusa o acesso com `E_NOT_REGISTERED`.

O core envia `projects.removed` aos clientes autenticados após confirmar a exclusão do cadastro e a limpeza da seleção persistida na mesma transação. Quando o shell processa o aviso ou detecta o fechamento do pipe, retira do watcher afetado a inscrição nativa e o índice em cache. Uma varredura iniciada antes desse ponto pode terminar, mas tem de reconfirmar a inscrição sob o mesmo lock antes de publicar o índice ou enviar eventos. Eventos já entregues à fila da interface podem ser processados posteriormente.

Cada inscrição usa o ID de cadastro, a raiz canônica e a conexão que respondeu à consulta. Uma seleção mais recente, uma conexão encerrada ou uma remoção ocorrida durante a autorização impedem a instalação com a resposta antiga. A interface pede nova autorização para a seleção atual após a recuperação do core ou uma perda de transporte. Remoção de cadastro encerra as tentativas daquele ID, inclusive se a mesma pasta for cadastrada de novo sob outro ID. A retomada reconstrói o índice e observa mudanças futuras. Ela não reproduz eventos da pausa para buffers já abertos.

## Consequências

- **Positivas:** o usuário edita sem sair do app, e a regra "agentes não escrevem antes da v0.3" continua verificável.
- **Negativas:** mais superfície de escrita no shell Rust. Exige testes de segurança dedicados (travessia, *junction*, ADS, nomes reservados, conflito e atomicidade).

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| Método `fs.write` no core | Coloca escrita de arquivos no mesmo processo que fala com os agentes e aproxima demais as duas permissões |
| `tauri-plugin-fs` com escopo amplo | Escopo genérico e difícil de auditar; a validação própria já existe para leitura |
| Delegar toda edição ao VS Code | O PO pediu edição dentro do workspace |

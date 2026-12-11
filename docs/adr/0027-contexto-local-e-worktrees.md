# ADR-0027 — Contexto local e isolamento de alterações

- **Status** Aceita pelo PO
- **Data** 2026-12-11
- **Complementa** [ADR-0019](0019-modos-do-dispatcher-e-orquestrador-governado.md) e [ADR-0024](0024-contexto-autenticado-de-provedor.md)

## Decisão

A pasta aberta pelo usuário é a fonte do contexto de arquivos. O agente pode consultar o disco durante o turno, inclusive arquivos ignorados ou não rastreados e modificações ainda sem commit. O escopo é a pasta cadastrada no Explorer. Tampões ainda abertos no editor entram no contexto após salvar no disco. **Sem arquivos** indica ausência de anexos explícitos. Abrir a pasta concede leitura aos turnos enviados nesse projeto. Conversas sem projeto têm só o contexto da própria sessão.

O Git registra versões, histórico, alterações para entrega e evidências de auditoria. A worktree isola as alterações de execuções governadas. Quando o projeto tem histórico Git, a base da worktree vem desse histórico. Para uma pasta sem Git ou um repositório sem commits, o core mantém uma base Git vazia em repositório privado do aplicativo, vinculada à identidade do projeto. O diretório do usuário não recebe `.git`, commits ou alterações por causa dessa preparação.

## Contrato de execução

| Caminho | Leitura | Escrita |
| --- | --- | --- |
| Direto com pasta | Arquivos locais pelo MCP em cada turno. O histórico existente mantém a sessão e passa a usar o mesmo contexto. | Arquivos da pasta após conceder **Editar a pasta**. |
| Orquestrador e execução governada | Arquivos locais pelo mesmo MCP. Alterações já produzidas na worktree têm precedência no caminho correspondente. Cada versão pode ser pedida explicitamente. | Worktree da execução, conforme a política e a aprovação de ferramenta. |
| Delegação e transferência | O turno filho ou sucessor consulta a pasta atual pelo mesmo contrato. Transferência preserva a worktree verificada do checkpoint além do contexto atualizado. | Permissão de escrita reavaliada na rota do novo turno. |
| Zero-Cota | Consultas locais de listagem e leitura pelo desktop ativo. | Somente leitura, sem provedor. |

As ferramentas verificam confinamento, identidade do caminho e revisão antes de gravar. Segredos conhecidos, metadados do Git, links que desviam da árvore e hardlinks ficam protegidos. A listagem, a leitura de texto e a leitura binária usam páginas. A edição por faixa preserva o restante do texto. A confirmação de edição isolada mostra o texto proposto. A alteração continua disponível para revisão, Verify e versionamento posteriores. O registro Git da worktree e o contexto local são evidências distintas, inclusive quando o usuário edita a pasta depois do checkpoint.

O core disponibiliza as ferramentas depois da revalidação financeira e do alvo. Arquivos são entregues ao provedor sob demanda da ferramenta, durante o turno autorizado. Aprovações de cobrança, cotas, orçamento, políticas de delegação e perímetro dos adaptadores seguem o contrato em vigor.

## Aceite

Cobrir conversa existente em **Sem arquivos**, documento não rastreado com leitura em várias páginas, arquivo modificado após delegação ou checkpoint, escrita de Spec na worktree com aprovação, recusa de revisão obsoleta e pasta sem Git ou sem primeiro commit. A pasta do usuário e o histórico Git precisam permanecer intactos em execuções de leitura e em escritas isoladas.

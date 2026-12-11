# Mini-Gate M0 para um provedor

Use um projeto e um perfil de QA descartáveis. O roteiro prepara a avaliação de um candidato. Cadastro de metadados e execução do checker local não promovem maturidade nem liberam despacho. A homologação segue os gates do produto e a frente independente de autorização. Versione somente evidências sanitizadas.

| Evidência | Registro obrigatório | Condição de aceite |
| --- | --- | --- |
| Origem e interface | Slug, responsável, versão do binário, interface oficial e capacidades testadas | Manifesto válido. Candidato em pesquisa fica sem leitor ativo e sem execução. |
| Isolamento | Árvore Git antes e depois, diretório descartável, modo efetivo e comandos observados | Leitura contida, com árvore intacta. Escrita exige cenário e revisão próprios. |
| Interrupção | Pedido, confirmação, encerramento de processos, efeitos e checkpoint | Prova de parada e reconciliação. Ausência de prova impede sucessor conflitante. |
| Uso e cota | Contadores atribuídos ao turno, unidade, origem e janelas | Uma contabilização por turno. Cota observada, indisponível com último válido quando houver e não aplicável. |
| Custódia e cobrança | Login pela CLI, redaction e configuração de excedentes verificável | Nenhuma captura de credencial, nenhuma cobrança adicional. Conferir a autorização na frente dedicada. |
| Aceite | Logs sanitizados, hashes, versão do checker, revisor e decisão | Seguir a bateria de retomada e a revisão independente da M0. Registrar a decisão antes de alterar o registry. |

Execute o checker local em packages/core/src/adapters/conformance-suite.ts com o manifesto, a prova de árvore, a prova de parada, os deltas, as janelas e o registro de custódia. Registre a origem como fixture ou observed junto ao resultado. Um resultado de fixture comprova o contrato local. O resultado observado deve vir com o pacote acima para revisão.

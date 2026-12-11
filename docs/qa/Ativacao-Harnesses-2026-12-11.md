# Piloto em somente leitura dos três harnesses

O PO aceitou os três perfis abaixo em 11/12/2026 após as provas na CLI. O candidato habilita a seleção no Dispatcher Direto com velocidade e tier padrão. O lançamento continua condicionado à política do projeto, à cota atual, à cobertura e à confirmação nativa de cada turno.

| Harness | Perfil aceito | Evidência real | Turnos na bateria CLI |
| --- | --- | --- | ---: |
| Codex App Server `0.173.0` | `gpt-6-luna` · `low` · sandbox `readOnly` com rede desligada | X2 concluiu a resposta com alvo exato, uso medido, árvore limpa e sem veto de cobrança. A primeira tentativa havia acionado o veto por interpretar uma notificação parcial como se fosse a leitura completa da conta. A admissão continua exigindo a leitura completa antes do envio. | 2 |
| Claude Code `2.1.334` | `claude-sonnet-5-5` · `low` · `plan` | C2 concluiu com uso medido. C3 interrompeu o streaming e retomou a mesma sessão em cinco ciclos. O Haiku foi mantido fora do piloto porque a M0 registrou substituição por Sonnet nesse modo. | 11 |
| Antigravity CLI/ACP `1.5.29` | `gemini-4-hydrogen` · `low` · `plan` | A3 concluiu o primeiro turno. A2 interrompeu o streaming e recuperou o marcador ao retomar a mesma sessão em cinco ciclos. A versão confirmou o perfil ACP e não forneceu contagem de tokens verificada para essas provas. | 11 |

## Evidência do aplicativo empacotado

- **Codex.** Uma confirmação nativa no compositor Direto iniciou `op_01M9K01WRA4PKZQ8X951NYFRXV`. O pacote exibiu a resposta, persistiu cinco eventos de streaming e registrou o modelo efetivo na sessão `01M9K01WSZT75R96SCVVN62YH6`. O ensaio real no desktop cobriu um turno. O caminho de retomada do App Server também foi exercitado pela regressão de contrato com dois turnos.
- **Claude Code.** O compositor Direto executou `op_01M9K07F8VGH7A1A3YWX28GG79`, com eventos de mensagem e uso. Após fechar e reabrir o candidato, o seletor de retomada recuperou essa execução. `op_01M9K0CRFXVC49D1MR9D7TRZY6` devolveu o marcador sem recebê-lo no segundo prompt. Ambos os turnos terminaram com o mesmo identificador de conversa e a mesma referência nativa. Cada turno tem seu próprio registro local de sessão.
- **Antigravity.** O compositor Direto executou `op_01M9K0B00WMQNAVBC98Z51B7JE` após o atestado de cobrança e a declaração de saldo zero em diálogos nativos. Reaberto pelo payload do NSIS final, o candidato retomou a mesma conversa em `op_01M9K0QJPQ3DSWR4AY28C468J8`. O segundo turno devolveu o marcador sem recebê-lo no prompt. O registro confirmou a mesma sessão nativa, o modelo efetivo e a origem declarada do saldo de cada turno.
- **Regressão empacotada.** O NSIS final passou 46 verificações WebDriver. O fluxo com provedores desativados percorreu Spec `AC-1`, tarefa `01M9K0JTHFQ9013F7E0BVH61MP`, eventos, Verify, relatório, reinício e recuperação do checkpoint `01M9K0KMMPB2JNMECQGSTV7W06`, com transferência entre fixtures. O desktop recusou confirmação forjada pela camada web.

Foram executados 3 turnos Codex, 13 Claude e 13 Antigravity em QA, incluindo a bateria CLI. Passaram 1.056 testes JS/TS, 93 testes Rust, typecheck, lint e o build NSIS. O candidato x64 tem SHA-256 `3626aafd143ba602cb085010ab33933b95429ac3d89790406ea6a7e0818e2db0`.

## Como testar no candidato

1. Abra um projeto Git com commit-base. Em **Configurações → Conexões com provedores**, consulte a CLI já autenticada. Em **Visão geral**, confirme o atestado do Claude ou do Antigravity para esse projeto quando aplicável.
2. No **Routing Studio**, aplique a política inicial para um projeto novo. Em projeto com política salva, inclua o modelo e o esforço aceitos na classe **N1**. O candidato preserva a política salva e o piso configurado. A política inicial usa 15%.
3. No **Dispatcher → Direto**, selecione o harness, o modelo e `low`. Escreva o pedido, pressione **Enviar ao provedor** e confira o diálogo nativo. O Dispatcher mostra os turnos da conversa. O **Agent Dock** mostra resultado e eventos. **Sessões** conserva o registro de cada execução.
4. Envie uma pergunta de seguimento ou use **Retomar** para abrir a conversa existente. Confirme cada envio. No Antigravity, confirme novamente que o Google One mostrou exatamente zero créditos de IA nos últimos cinco minutos para a mesma conta do CLI. [Atividade de créditos do Google One](https://one.google.com/ai/activity)

## Limites do aceite

- O Claude chegou à validação com 8% de cota semanal disponível. O PO autorizou piso de 5% exclusivamente no QA temporário. O último ensaio desktop Codex usou piso de 10%, autorizado só no seu projeto temporário após uma leitura de 11% na janela de 5 h. A política e os dados da instalação do PO foram preservados.
- Os três perfis valem para as versões aceitas. Mudança de conta, evidência vencida, cota abaixo do piso, versão sem aceite ou alvo divergente bloqueiam o turno. Antigravity exige nova declaração no lançamento. O ACP observa o plano, mas não fornece uma identidade de conta que permita verificar externamente uma troca entre contas equivalentes.
- O aceite cobre o piloto manual somente leitura. Escrita isolada, orquestração semiautônoma, continuidade automática e a matriz de instalação, atualização e desinstalação têm homologação própria. O Gate v0.1-R segue aberto. Os ensaios usaram as contas já autenticadas e as opções financeiras existentes.

[Capturas sem turno X1/C1/A1](Homologacao-Operacional-2026-12-11.md) · [Emenda à ADR-0024](../adr/0024-contexto-autenticado-de-provedor.md)

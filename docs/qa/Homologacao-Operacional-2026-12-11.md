# Preparação da homologação real em 11/12/2026

Este registro descreve as capturas anteriores aos ensaios. O resultado da ativação e os perfis aceitos estão no [relatório do piloto dos três harnesses](Ativacao-Harnesses-2026-12-11.md).

## Resultado por provedor

| Provedor | Evidência sem turno | Perfil para a próxima prova | Situação |
| --- | --- | --- | --- |
| Codex App Server `0.173.0` | X1 comparou `userId` e `accountId` em duas conexões e confirmou o par estável e o plano Team. Nos dois resumos de cota, os indicadores de créditos vieram `false`, o saldo veio explicitamente `null`, o controle de gasto estava livre e `ordinaryUsageAllowed` veio `true`. | `gpt-6-luna`, esforço `low`, velocidade padrão, tier `default`, sandbox `readOnly` e rede desligada. O App Server confirmou o perfil na sessão efêmera. A última composição passou com 36% e 90% de cota disponível e piso de referência de 10%. | **Pronto para o ensaio X2**, após autorização específica do PO. O produto aguarda X2 e revisão independente antes de liberar o perfil exato. |
| Claude Code `2.1.334` | C1 observou assinatura `claude.ai`, plano Pro e `orgId` estável nas duas leituras. `/usage` retornou zero turnos e duração de API zero. O adaptador conferiu o mesmo escopo imediatamente antes e depois da leitura. | `claude-sonnet-5-5`, esforço `low`, modo `plan`, candidato a C2. | A leitura semanal deixou 8% disponíveis, abaixo do piso de referência de 10%. C2 exige nova leitura favorável e confirmação do titular de que o uso extra está desligado. C2 precisa comprovar o modelo efetivo e C3 precisa comprovar cinco retomadas. Haiku em `plan` segue bloqueado pela divergência da M0. |
| Antigravity CLI e ACP `1.5.29` | A1 histórico da M0 foi promovido a fixture a partir do JSON `1.5.23` com saldo zero, zero turnos e zero tokens. Na versão instalada, o painel `/credits` indicou créditos desativados, sem valor numérico. `agy usage --json` confirmou zero turnos e zero tokens. | `gemini-4-hydrogen`, esforço `low`, modo `plan`, negociado com ACP `1.5.29` e `g1-pro-tier` em sessão sem prompt. O CLI também listou Neon e Carbon. | A versão instalada aguarda prova numérica atual de saldo zero, confirmação contextual do usuário e ensaios A2 e A3. |

As amostras de cota são pontuais. O ensaio usa nova leitura e a liberação no aplicativo usa a cota e a política do projeto selecionado. A homologação continua sem despacho real ativo no produto. [Capturas expurgadas em JSON](Homologacao-Operacional-2026-12-11.json)

## Reprodução segura

- `pnpm --filter @hs/m0-tools operational-readiness --capture codex` executa X1. `--capture claude` executa C1. `--capture antigravity` só usa a versão 1.5.23 da gravação M0. Para a versão instalada, apenas a leitura de cota por subcomando e a negociação ACP são automatizadas. O painel interativo `/credits` permite observar o estado sem clicar nas opções financeiras. [Comando oficial `/credits`](https://antigravity.google/docs/cli/commands/credits/) · [Subcomando oficial `agy usage`](https://antigravity.google/docs/cli/commands/usage/)
- `pnpm --filter @hs/m0-tools operational-readiness --prepare codex` consulta cobertura, prepara uma thread efêmera e verifica o perfil. `--prepare claude` consulta identidade e cota. `--prepare antigravity` negocia modo, modelo e esforço pelo ACP. Os três comandos usam diretório temporário e saída expurgada.
- A versão instalada do Antigravity era `1.5.27` no início. O atualizador do próprio CLI instalou `1.5.29` durante as consultas. A leitura do painel nativo deixou uma conversa de diagnóstico vazia em um diretório temporário. A consulta foi encerrada por `/exit`.

## Passo que exige autorização do PO

Autorizar **um turno X2 somente leitura** no Codex `0.173.0`, modelo `gpt-6-luna`, esforço `low` e tier padrão, em pasta temporária. O comando preparado é `pnpm --filter @hs/m0-tools operational-readiness --x2 codex --confirm-quota`. Ele usa uma pergunta fixa, revalida identidade, créditos, cobertura e cota na mesma conexão imediatamente antes de enviar e coleta o perfil, o resultado e a existência de telemetria sem gravar identificadores do provedor. Se a conexão cair a partir da fronteira de envio, a saída exige reconciliação. A revisão independente é feita antes de incluir o perfil exato na admissão do produto.

Claude exige autorização separada para C2 e C3. Para o Antigravity instalado, a condição anterior a A2/A3 é obter saldo numérico atual por uma fonte oficial compatível ou obter uma decisão explícita do PO sobre a evidência financeira da versão. A proteção de saldo zero permanece aplicada.

## Validação da entrega

Passaram 1.054 testes JS/TS, typecheck, lint e preparação do core distribuído com o desktop. As regressões verificam rejeição de saldo positivo ou ausente no Codex, a fixture de créditos com zero turnos e tokens, o par de versões ACP e a recusa de pedidos de ferramenta no perfil Antigravity de leitura. A entrada X2 foi testada sem a confirmação e encerrou antes de iniciar o CLI.

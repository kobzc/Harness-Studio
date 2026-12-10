# Homologação do NSIS em Windows descartável

Este procedimento é para uma VM, snapshot restaurável ou runner Windows efêmero dedicado à homologação. O KobzBook4 usa Windows Home e contém a instalação do PO. A rodada do NSIS fica bloqueada nesse host. [Edições compatíveis com Windows Sandbox](https://learn.microsoft.com/windows/security/application-security/application-isolation/windows-sandbox/)

## Preparação

- Registrar edição, build, escala, monitor, versão do Node, WebView2 e Windows. Usar um desktop interativo para seletor, janela, ícones e Snap. Registrar se o WebView2 já estava presente antes de medir o download de instalação.
- Levar para o ambiente descartável o NSIS atual, o candidato anterior aprovado para atualização e seus respectivos manifestos com commit e SHA-256. Conferir hashes antes de executar. Uma reinstalação com a mesma versão testa substituição do binário, mas não comprova uma atualização entre versões distintas.
- Criar fixtures exclusivas para esse ensaio, com uma raiz Unicode sem Git e uma raiz Git com o mesmo caminho relativo e conteúdo diferente. Usar banco, perfil WebView2, token e pipe sob o diretório de QA, com leituras de provedores desativadas. Evitar compartilhamento de perfis, bancos, registros de instalação, diretórios de projetos e credenciais entre host e VM.
- Instalar no diretório previsto na VM. Na última página do NSIS, deixar a opção de executar o aplicativo desmarcada. O runner lança o binário com o ambiente isolado.

## Instalação, atualização e remoção

| Etapa | Evidência exigida |
|---|---|
| Instalação limpa | Capturar a conclusão do NSIS, a versão na entrada de desinstalação, o caminho real do executável e o destino dos atalhos. Conferir o ícone HS no instalador, no executável, na janela, na barra de tarefas e em Alt+Tab. |
| Aplicativo instalado | Confirmar o core supervisionado e executar os dois comandos abaixo sobre o binário instalado. Conferir o conteúdo no Explorer, os diálogos, a retomada e o encerramento observado. Executar Snap, F11, arraste e a matriz visual em etapa interativa distinta. |
| Atualização | Restaurar o ponto anterior à instalação. Instalar o candidato anterior, criar preferências, editar e salvar um arquivo de fixture, fechar e registrar versão, raízes e estado persistido. Atualizar para o NSIS candidato com o mesmo escopo de instalação. Reabrir com o mesmo diretório de QA e conferir versão, atalho, seleção, preferências, bytes, isolamento das duas raízes e início da nova geração do core. Registrar se foi necessário fechar o aplicativo antes da troca. |
| Desinstalação | Desinstalar pela entrada do candidato na VM. Registrar o estado da entrada de desinstalação, dos atalhos, do binário e dos processos. Conferir a preservação do arquivo da fixture de projeto. Evidenciar o resultado para o perfil e o banco próprios de QA conforme a opção de retenção apresentada. |

```powershell
node tools/e2e/tauri-release-launch.mjs $exeInstalado $tauriDriver220 $edgeDriverPareado
node tools/e2e/release-webdriver.mjs $exeInstalado $edgeDriverPareado --native --matrix --radar
```

O primeiro comando comprova lançamento por `tauri:options.application`, prontidão do core, leitura do Explorer e encerramento observado. O segundo anexa o Edge WebDriver ao WebView2 já lançado pelo runner. Ele acrescenta a regressão funcional, os diálogos nativos e a matriz. O lançamento por `tauri-driver` cobre somente o fluxo indicado no seu relatório. A suíte completa pelo intermediário e a execução em job Windows de CI continuam critérios de R.12. [Tauri WebDriver](https://v2.tauri.app/develop/tests/webdriver/) · [ADR-0020](../adr/0020-e2e-empacotado-e-revisao-visual.md)

Guardar hashes da instalação e dos binários, relatórios JSON, capturas e resultado de cada etapa. Registrar testes bloqueados ou falhos separadamente. A extração da carga NSIS é um ensaio anterior à instalação.

export type Locale = 'pt-BR' | 'en';

export type MessageCatalog = Record<string, string>;

export const EN_MESSAGES: MessageCatalog = {
  'app.name': 'Harness Studio',
  'app.subtitle': 'Local AI Harness Control Plane',

  'nav.overview': 'Overview',
  'nav.dispatcher': 'Prompt Dispatcher',
  'nav.explorer': 'Explorer',
  'nav.tasks': 'SDD Tasks',
  'nav.routing': 'Routing Studio',
  'nav.promptlab': 'Prompt Lab',
  'nav.sessions': 'Sessions Cockpit',

  'view.overview.description':
    'Unified status, quota radar, and workspace telemetry across local harnesses.',
  'view.dispatcher.description':
    'Structured prompt dispatching and zero-quota deterministic workspace chat.',
  'view.explorer.description':
    'Agent-aware repository explorer with diff inspection, specs, and fuzzy search.',
  'view.tasks.description':
    'Spec-driven development tasks, verification runs, and reproducible reports.',
  'view.routing.description':
    'Declarative task-class routing policies and provider capability matrix.',
  'view.promptlab.description':
    'Read-only prompt refinement, context inspection, and reusable templates.',
  'view.sessions.description':
    'Active CLI sessions, worktree locks, and real-time harness event timeline.',

  'sidebar.collapse': 'Collapse sidebar',
  'sidebar.expand': 'Expand sidebar',
  'sidebar.search': 'Quick command',
  'sidebar.settings': 'Settings',
  'sidebar.projectLabel': 'Active project',
  'sidebar.noProjects': 'No projects added',
  'sidebar.coreStatus': 'Core',

  'palette.title': 'Command Palette',
  'palette.placeholder': 'Search commands or switch view...',
  'palette.empty': 'No matching commands.',
  'palette.groupNavigation': 'Views',
  'palette.groupActions': 'Actions',
  'palette.openSettings': 'Open Settings',
  'palette.toggleSidebar': 'Toggle Compact Sidebar Rail (56px)',

  'status.ready': 'Ready',
  'status.startingTitle': 'Starting harness-core daemon...',
  'status.startingBody': 'Connecting to the local named pipe and authenticating session.',
  'status.nodeMissingTitle': 'Node.js >= 24.14.0 is required',
  'status.nodeMissingBody':
    'Install Node.js 24.14.0 or newer (LTS) and restart Harness Studio to launch the local core.',
  'status.crashedTitle': 'harness-core stopped unexpectedly',
  'status.crashedBody':
    'The desktop supervisor could not keep harness-core running after automatic retries.',

  'settings.title': 'Settings',
  'settings.close': 'Close',
  'settings.save': 'Save changes',
  'settings.saving': 'Saving...',
  'settings.saved': 'Settings saved.',
  'settings.error': 'Could not save settings.',
  'settings.appearance': 'Appearance & Language',
  'settings.theme': 'Theme',
  'settings.theme.dark': 'Dark',
  'settings.theme.light': 'Light',
  'settings.theme.system': 'System',
  'settings.locale': 'Language',
  'settings.locale.ptBR': 'Português (Brasil)',
  'settings.locale.en': 'English',

  'settings.geminiDock.title': 'Gemini Dock',
  'settings.geminiDock.subtitle':
    'Controls how the docked browser window behaves alongside Harness Studio.',
  'settings.geminiDock.onUndock': 'When undocking',
  'settings.geminiDock.onUndock.minimize': 'Minimize (default)',
  'settings.geminiDock.onUndock.keep_behind': 'Leave behind',
  'settings.geminiDock.onUndock.leave_open': 'Keep open',
  'settings.geminiDock.autoFullscreen': 'Auto-fullscreen on dispatch',
  'settings.geminiDock.autoFullscreenHint':
    'Automatically restores Harness Studio to full view after dispatching a prompt.',
  'settings.geminiDock.splitPreset': 'Split preset',
  'settings.geminiDock.splitPreset.auto': 'Auto (58/42 or 52/48)',
  'settings.geminiDock.splitPreset.58_42': '58% / 42%',
  'settings.geminiDock.splitPreset.50_50': '50% / 50%',
  'settings.geminiDock.splitPreset.65_35': '65% / 35%',
  'settings.geminiDock.disclaimer':
    'Note: Gemini Web quota pool separation from Antigravity is observed empirically, with no contractual SLA.',

  'overview.coreCardTitle': 'Core Daemon',
  'overview.projectCardTitle': 'Active Workspace',
  'overview.quickNavTitle': 'Workspaces & Modules',
  'overview.noActiveProject': 'No active project selected yet.',
  'overview.quotaSectionTitle': 'Quota Radar',
  'overview.quotaRefreshAll': 'Refresh quotas',
  'overview.quotaRefreshing': 'Refreshing...',
  'overview.quotaRefreshProvider': 'Refresh quota for',
  'overview.quotaEmpty': 'No readings available yet.',
  'overview.quotaRawRef': 'Raw ref',
  'overview.attestationsTitle': 'Billing Safety Attestations',
  'overview.attestationsSubtitle':
    'Manual safeguards required before running paid harnesses (renewed every 30 days).',
  'overview.attestation.valid': 'Valid',
  'overview.attestation.expired': 'Expired',
  'overview.attestation.pending': 'Pending',
  'overview.attestation.confirm': 'Confirm',
  'overview.attestation.renew': 'Renew',
  'overview.attestation.revoke': 'Revoke',
  'overview.attestation.saving': 'Saving...',
  'overview.attestation.expiresToday': 'expires today',
  'overview.attestation.daysRemaining': 'days remaining',
  'overview.attestation.dayRemaining': 'day remaining',
  'overview.attestation.expiredLabel': 'Renewal required (30-day TTL elapsed)',
  'overview.attestation.pendingLabel': 'Not confirmed yet',
  'overview.attestation.agyOveragesTitle': 'AI Credit Overages = Never',
  'overview.attestation.agyOveragesDesc':
    'Confirms Google AI Credit Overages is set to Never in account settings (renew every 30 days).',
  'overview.attestation.claudeCreditsTitle': 'Extra Usage / usage credits off',
  'overview.attestation.claudeCreditsDesc':
    'Confirms Anthropic Extra Usage / usage credits are disabled for this subscription (renew every 30 days).',
  'overview.attestation.disclaimer':
    'Note: quota pool separation between Gemini Web and Antigravity is observed empirically, with no contractual guarantee.',

  'explorer.noActiveProject':
    'Select or add a project in the sidebar to inspect changes, semantic map, and files.',
  'explorer.modeLabel': 'Explorer mode',
  'explorer.mode.changes': 'Changes',
  'explorer.mode.map': 'Map',
  'explorer.mode.tree': 'Tree',
  'explorer.worktreeLabel': 'Active worktree',
  'explorer.mainWorktree': 'main',
  'explorer.quickOpen': 'Open file',
  'explorer.quickOpenTitle': 'Quick File Open',
  'explorer.quickOpenPlaceholder': 'Type a filename or path to open...',
  'explorer.searching': 'Searching files...',
  'explorer.noSearchHits': 'No matching files found.',
  'explorer.loadingChanges': 'Loading Git changes...',
  'explorer.noChanges': 'Working tree clean — no pending changes.',
  'explorer.loadingFiles': 'Indexing repository files...',
  'explorer.noFiles': 'No indexed files found.',
  'explorer.loadingFile': 'Loading file content...',
  'explorer.loadingDiff': 'Loading side-by-side diff...',
  'explorer.emptySelection': 'Select a file on the left or press Ctrl+P to inspect read-only.',
  'explorer.readOnly': 'Read-only',
  'explorer.openInVsCode': 'Open in VS Code',
  'explorer.preview': 'Preview',
  'explorer.raw': 'Raw',
  'explorer.viewDiff': 'Diff',
  'explorer.viewFile': 'File',
  'explorer.diffNewFile': 'new file',
  'explorer.diffDeletedFile': 'deleted',
  'explorer.diffWorkingTree': 'Working tree',
  'explorer.diffUnavailable': 'Diff unavailable for this file.',
  'explorer.binaryTitle': 'Binary file',
  'explorer.binaryBody': 'Inline preview is disabled for binary files. Open in VS Code if needed.',
  'explorer.truncatedNotice': 'File preview was truncated due to size limit (read-only).',
  'explorer.agentBadgeTooltip': 'Last agent attribution (read-only in v0.1)',
  'explorer.role.specs': 'Specs & Docs',
  'explorer.role.core': 'Core & Logic',
  'explorer.role.interface': 'Interface & Protocol',
  'explorer.role.tests': 'Tests & Fixtures',
  'explorer.role.config': 'Configuration',
  'explorer.role.other': 'Other Assets',
  'explorer.mermaid.loading': 'Rendering Mermaid diagram...',
  'explorer.mermaid.unavailable': 'Mermaid diagram preview unavailable',

  'tasks.noActiveProject':
    'Select or add a project in the sidebar to manage SDD tasks, verification runs, and deterministic reports.',
  'tasks.createTitle': 'New Task',
  'tasks.titleLabel': 'Task title',
  'tasks.titlePlaceholder': 'e.g. Implement report.build',
  'tasks.specRefLabel': 'Spec reference (optional)',
  'tasks.specRefNone': 'None',
  'tasks.classLabel': 'Task class (optional)',
  'tasks.classNone': 'Unassigned',
  'tasks.createSubmit': 'Create task',
  'tasks.creating': 'Creating...',
  'tasks.listTitle': 'Tasks',
  'tasks.projectScope': 'Project overview (all tasks)',
  'tasks.emptyList': 'No tasks created yet.',
  'tasks.loading': 'Loading tasks...',
  'tasks.baselineTitle': 'Pre-existing baseline changes',
  'tasks.baselineEmpty': 'Working tree was clean when this task started.',
  'tasks.verifyRun': 'Run verification',
  'tasks.verifying': 'Running verification...',
  'tasks.verifyProgressTitle': 'Verification Progress',
  'tasks.verifyStep.running': 'running',
  'tasks.verifyStep.passed': 'passed',
  'tasks.verifyStep.failed': 'failed',
  'tasks.verifyStep.timeout': 'timeout',
  'tasks.verifyStep.skipped': 'skipped',
  'tasks.verifyStaleWarning':
    'Verification is stale: the repository tree changed during or after the run.',
  'tasks.specTitle': 'Spec Checklist',
  'tasks.specEmpty': 'No Spec items detected for this project.',
  'tasks.specFilter.all': 'All',
  'tasks.spec.done_verified': 'verified',
  'tasks.spec.done_unverified': 'checked without evidence',
  'tasks.spec.verified_stale': 'stale verification',
  'tasks.spec.pending': 'pending',
  'tasks.reportTitle': 'Deterministic Post-Task Report',
  'tasks.reportSummaryLabel': 'Summary (120-token conciseness target — never truncated)',
  'tasks.reportSummaryPlaceholder': 'Describe what changed, risks, or trade-offs...',
  'tasks.reportBaseLabel': 'Base ref (optional)',
  'tasks.reportBasePlaceholder': 'e.g. main, HEAD~1',
  'tasks.reportBuild': 'Build report',
  'tasks.reportBuilding': 'Building report...',
  'tasks.reportRendered': 'Rendered',
  'tasks.reportRaw': 'Markdown',
  'tasks.reportCopy': 'Copy Markdown',
  'tasks.reportCopied': 'Copied',
  'tasks.reportEmpty': 'Click "Build report" to generate the deterministic Markdown report.',
  'tasks.reportOverTargetWarning':
    'Summary exceeds the 120-token target and was preserved in full without truncation.',
  'tasks.reportStaleWarning':
    'Verification evidence in this report is stale — the tree changed since the last verification run.',
};

export const PT_BR_MESSAGES: Partial<MessageCatalog> = {
  'app.name': 'Harness Studio',
  'app.subtitle': 'Plano de Controle Local de Harnesses IA',

  'nav.overview': 'Visão Geral',
  'nav.dispatcher': 'Prompt Dispatcher',
  'nav.explorer': 'Explorador',
  'nav.tasks': 'Tarefas SDD',
  'nav.routing': 'Routing Studio',
  'nav.promptlab': 'Prompt Lab',
  'nav.sessions': 'Cockpit de Sessões',

  'view.overview.description': 'Status unificado, radar de cotas e telemetria local dos harnesses.',
  'view.dispatcher.description':
    'Despacho estruturado de prompts e chat determinístico zero-cota sobre o repositório.',
  'view.explorer.description':
    'Explorador agent-aware com diffs, especificações e busca fuzzy instantânea.',
  'view.tasks.description': 'Tarefas SDD, verificações reproduzíveis e relatórios de evidência.',
  'view.routing.description':
    'Políticas declarativas de roteamento por classe de tarefa e matriz de capacidades.',
  'view.promptlab.description':
    'Refinamento de prompts read-only, inspeção de contexto e templates reutilizáveis.',
  'view.sessions.description': 'Sessões CLI ativas, locks de worktree e linha do tempo de eventos.',

  'sidebar.collapse': 'Recolher barra lateral',
  'sidebar.expand': 'Expandir barra lateral',
  'sidebar.search': 'Busca rápida',
  'sidebar.settings': 'Configurações',
  'sidebar.projectLabel': 'Projeto ativo',
  'sidebar.noProjects': 'Nenhum projeto cadastrado',
  'sidebar.coreStatus': 'Core',

  'palette.title': 'Paleta de Comandos',
  'palette.placeholder': 'Buscar comandos ou alternar visão...',
  'palette.empty': 'Nenhum comando encontrado.',
  'palette.groupNavigation': 'Visões',
  'palette.groupActions': 'Ações',
  'palette.openSettings': 'Abrir Configurações',
  'palette.toggleSidebar': 'Alternar Rail Compacto (56 px)',

  'status.ready': 'Pronto',
  'status.startingTitle': 'Iniciando daemon harness-core...',
  'status.startingBody': 'Conectando ao named pipe local e autenticando a sessão.',
  'status.nodeMissingTitle': 'Node.js >= 24.14.0 obrigatório',
  'status.nodeMissingBody':
    'Instale o Node.js 24.14.0 ou superior (LTS) e reinicie o Harness Studio para iniciar o core local.',
  'status.crashedTitle': 'harness-core encerrou inesperadamente',
  'status.crashedBody':
    'O supervisor desktop não conseguiu manter o harness-core ativo após as tentativas automáticas.',

  'settings.title': 'Configurações',
  'settings.close': 'Fechar',
  'settings.save': 'Salvar alterações',
  'settings.saving': 'Salvando...',
  'settings.saved': 'Configurações salvas.',
  'settings.error': 'Não foi possível salvar as configurações.',
  'settings.appearance': 'Aparência e Idioma',
  'settings.theme': 'Tema',
  'settings.theme.dark': 'Escuro',
  'settings.theme.light': 'Claro',
  'settings.theme.system': 'Sistema',
  'settings.locale': 'Idioma',
  'settings.locale.ptBR': 'Português (Brasil)',
  'settings.locale.en': 'English',

  'settings.geminiDock.title': 'Gemini Dock',
  'settings.geminiDock.subtitle':
    'Controla o comportamento da janela encaixada ao lado do Harness Studio.',
  'settings.geminiDock.onUndock': 'Ao desencaixar',
  'settings.geminiDock.onUndock.minimize': 'Minimizar (padrão)',
  'settings.geminiDock.onUndock.keep_behind': 'Deixar atrás',
  'settings.geminiDock.onUndock.leave_open': 'Manter aberta',
  'settings.geminiDock.autoFullscreen': 'Tela cheia automática ao despachar',
  'settings.geminiDock.autoFullscreenHint':
    'Restaura o Harness Studio em tela cheia automaticamente após despachar um prompt.',
  'settings.geminiDock.splitPreset': 'Proporção do encaixe',
  'settings.geminiDock.splitPreset.auto': 'Automático (58/42 ou 52/48)',
  'settings.geminiDock.splitPreset.58_42': '58% / 42%',
  'settings.geminiDock.splitPreset.50_50': '50% / 50%',
  'settings.geminiDock.splitPreset.65_35': '65% / 35%',
  'settings.geminiDock.disclaimer':
    'Aviso: a separação de cota entre Gemini Web e Antigravity é observada empiricamente, sem garantia contratual.',

  'overview.coreCardTitle': 'Daemon Core',
  'overview.projectCardTitle': 'Workspace Ativo',
  'overview.quickNavTitle': 'Módulos do Studio',
  'overview.noActiveProject': 'Nenhum projeto ativo selecionado ainda.',
  'overview.quotaSectionTitle': 'Radar de Cotas',
  'overview.quotaRefreshAll': 'Atualizar cotas',
  'overview.quotaRefreshing': 'Atualizando...',
  'overview.quotaRefreshProvider': 'Atualizar cota de',
  'overview.quotaEmpty': 'Nenhuma leitura disponível ainda.',
  'overview.quotaRawRef': 'Ref. raw',
  'overview.attestationsTitle': 'Atestações de Segurança de Cobrança',
  'overview.attestationsSubtitle':
    'Confirmações manuais obrigatórias para evitar cobranças extras (renovadas a cada 30 dias).',
  'overview.attestation.valid': 'Válido',
  'overview.attestation.expired': 'Expirado',
  'overview.attestation.pending': 'Pendente',
  'overview.attestation.confirm': 'Confirmar',
  'overview.attestation.renew': 'Renovar',
  'overview.attestation.revoke': 'Revogar',
  'overview.attestation.saving': 'Salvando...',
  'overview.attestation.expiresToday': 'expira hoje',
  'overview.attestation.daysRemaining': 'dias restantes',
  'overview.attestation.dayRemaining': 'dia restante',
  'overview.attestation.expiredLabel': 'Renovação necessária (TTL de 30 dias expirado)',
  'overview.attestation.pendingLabel': 'Ainda não confirmado',
  'overview.attestation.agyOveragesTitle': 'AI Credit Overages = Never',
  'overview.attestation.agyOveragesDesc':
    'Confirma que Google AI Credit Overages está configurado como Never na conta (renovar a cada 30 dias).',
  'overview.attestation.claudeCreditsTitle': 'Extra Usage / créditos adicionais desligados',
  'overview.attestation.claudeCreditsDesc':
    'Confirma que Extra Usage / usage credits da Anthropic estão desativados nesta assinatura (renovar a cada 30 dias).',
  'overview.attestation.disclaimer':
    'Nota: a separação entre o pool do Gemini Web e o do Antigravity é observada empiricamente, sem garantia contratual.',

  'explorer.noActiveProject':
    'Selecione ou adicione um projeto na barra lateral para inspecionar mudanças, mapa semântico e arquivos.',
  'explorer.modeLabel': 'Modo do explorador',
  'explorer.mode.changes': 'Mudanças',
  'explorer.mode.map': 'Mapa',
  'explorer.mode.tree': 'Árvore',
  'explorer.worktreeLabel': 'Worktree ativo',
  'explorer.mainWorktree': 'principal',
  'explorer.quickOpen': 'Abrir arquivo',
  'explorer.quickOpenTitle': 'Abrir arquivo rapidamente',
  'explorer.quickOpenPlaceholder': 'Digite o nome ou caminho do arquivo...',
  'explorer.searching': 'Buscando arquivos...',
  'explorer.noSearchHits': 'Nenhum arquivo encontrado.',
  'explorer.loadingChanges': 'Carregando mudanças Git...',
  'explorer.noChanges': 'Árvore de trabalho limpa — nenhuma mudança pendente.',
  'explorer.loadingFiles': 'Indexando arquivos do repositório...',
  'explorer.noFiles': 'Nenhum arquivo indexado encontrado.',
  'explorer.loadingFile': 'Carregando conteúdo do arquivo...',
  'explorer.loadingDiff': 'Carregando diff lado a lado...',
  'explorer.emptySelection':
    'Selecione um arquivo à esquerda ou pressione Ctrl+P para inspecionar em modo leitura.',
  'explorer.readOnly': 'Somente leitura',
  'explorer.openInVsCode': 'Abrir no VS Code',
  'explorer.preview': 'Visualizar',
  'explorer.raw': 'Fonte',
  'explorer.viewDiff': 'Diff',
  'explorer.viewFile': 'Arquivo',
  'explorer.diffNewFile': 'arquivo novo',
  'explorer.diffDeletedFile': 'removido',
  'explorer.diffWorkingTree': 'Árvore atual',
  'explorer.diffUnavailable': 'Diff indisponível para este arquivo.',
  'explorer.binaryTitle': 'Arquivo binário',
  'explorer.binaryBody':
    'A pré-visualização inline está desativada para arquivos binários. Abra no VS Code se necessário.',
  'explorer.truncatedNotice':
    'A visualização do arquivo foi truncada pelo limite de leitura (somente leitura).',
  'explorer.agentBadgeTooltip': 'Atribuição do último agente (somente leitura na v0.1)',
  'explorer.role.specs': 'Specs & Documentação',
  'explorer.role.core': 'Núcleo & Lógica',
  'explorer.role.interface': 'Interface & Protocolo',
  'explorer.role.tests': 'Testes & Fixtures',
  'explorer.role.config': 'Configurações',
  'explorer.role.other': 'Outros Arquivos',
  'explorer.mermaid.loading': 'Renderizando diagrama Mermaid...',
  'explorer.mermaid.unavailable': 'Pré-visualização do diagrama Mermaid indisponível',

  'tasks.noActiveProject':
    'Selecione ou adicione um projeto na barra lateral para gerenciar tarefas SDD, verificações e relatórios determinísticos.',
  'tasks.createTitle': 'Nova Tarefa',
  'tasks.titleLabel': 'Título da tarefa',
  'tasks.titlePlaceholder': 'Ex.: Implementar report.build',
  'tasks.specRefLabel': 'Referência na Spec (opcional)',
  'tasks.specRefNone': 'Nenhuma',
  'tasks.classLabel': 'Classe da tarefa (opcional)',
  'tasks.classNone': 'Sem classe',
  'tasks.createSubmit': 'Criar tarefa',
  'tasks.creating': 'Criando...',
  'tasks.listTitle': 'Tarefas',
  'tasks.projectScope': 'Visão do projeto (sem tarefa selecionada)',
  'tasks.emptyList': 'Nenhuma tarefa criada ainda.',
  'tasks.loading': 'Carregando tarefas...',
  'tasks.baselineTitle': 'Alterações do baseline pré-existente',
  'tasks.baselineEmpty': 'Árvore de trabalho estava limpa ao iniciar esta tarefa.',
  'tasks.verifyRun': 'Executar verificação',
  'tasks.verifying': 'Executando verificação...',
  'tasks.verifyProgressTitle': 'Progresso da Verificação',
  'tasks.verifyStep.running': 'executando',
  'tasks.verifyStep.passed': 'passou',
  'tasks.verifyStep.failed': 'falhou',
  'tasks.verifyStep.timeout': 'timeout',
  'tasks.verifyStep.skipped': 'pulado',
  'tasks.verifyStaleWarning':
    'Verificação stale: a árvore do repositório mudou durante ou após a execução.',
  'tasks.specTitle': 'Checklist da Spec',
  'tasks.specEmpty': 'Nenhum item de Spec encontrado para este projeto.',
  'tasks.specFilter.all': 'Todos',
  'tasks.spec.done_verified': 'verificado',
  'tasks.spec.done_unverified': 'marcado sem evidência',
  'tasks.spec.verified_stale': 'verificação obsoleta',
  'tasks.spec.pending': 'pendente',
  'tasks.reportTitle': 'Relatório Determinístico Pós-Tarefa',
  'tasks.reportSummaryLabel': 'Resumo (alvo de 120 tokens — nunca truncado)',
  'tasks.reportSummaryPlaceholder': 'Descreva o que mudou, riscos ou trade-offs...',
  'tasks.reportBaseLabel': 'Ref base (opcional)',
  'tasks.reportBasePlaceholder': 'Ex.: main, HEAD~1',
  'tasks.reportBuild': 'Gerar relatório',
  'tasks.reportBuilding': 'Gerando relatório...',
  'tasks.reportRendered': 'Visualizar',
  'tasks.reportRaw': 'Markdown',
  'tasks.reportCopy': 'Copiar Markdown',
  'tasks.reportCopied': 'Copiado',
  'tasks.reportEmpty': 'Clique em "Gerar relatório" para montar o relatório determinístico.',
  'tasks.reportOverTargetWarning':
    'Resumo acima do alvo de 120 tokens — preservado integralmente, sem truncamento.',
  'tasks.reportStaleWarning':
    'Aviso: verificação stale — a árvore foi alterada desde a última execução verificada.',
};

export function translateWithCatalogs(
  locale: Locale,
  key: string,
  catalogs: { 'pt-BR': Partial<MessageCatalog>; en: MessageCatalog },
): string {
  if (locale === 'pt-BR') {
    const ptValue = catalogs['pt-BR'][key];
    if (ptValue !== undefined && ptValue.length > 0) {
      return ptValue;
    }
  }
  const enValue = catalogs.en[key];
  if (enValue !== undefined && enValue.length > 0) {
    return enValue;
  }
  return key;
}

export function translate(locale: Locale, key: string): string {
  return translateWithCatalogs(locale, key, {
    'pt-BR': PT_BR_MESSAGES,
    en: EN_MESSAGES,
  });
}

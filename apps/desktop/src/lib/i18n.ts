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

import { Command } from 'cmdk';
import {
  ArrowLeftRight,
  ArrowRightToLine,
  ArrowUpToLine,
  Bot,
  FileCode2,
  FileText,
  FlaskConical,
  FolderOpen,
  Gauge,
  ListChecks,
  Maximize,
  MessageSquareText,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Route,
  Search,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { type ComponentType, useEffect, useMemo, useState } from 'react';
import { type MessageKey, useT } from '../i18n';
import { getAppWindowTransport, toggleFullscreen } from '../lib/appWindow';
import { matchFiles } from '../lib/fileMatch';
import { useActiveProject, useProjectActions, useProjectsList } from '../lib/projects';
import {
  type DispatcherLocation,
  type LayoutState,
  singletonTab,
  useLayoutStore,
} from '../store/layout';
import { useUiStore } from '../store/ui';
import { useProjectFiles } from '../views/explorer/queries';
import { fileTab } from '../views/explorer/tabs';
import { requestCloseActiveTab } from '../workspace/closeTab';

interface PaletteCommand {
  id: string;
  label: MessageKey;
  icon: ComponentType<{ className?: string }>;
  run: (layout: LayoutState) => void;
  shortcut?: string;
  /** The command switches the palette itself (e.g. to the file finder) instead of closing it. */
  keepOpen?: boolean;
}

const ITEM =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-fg aria-selected:bg-accent-soft aria-disabled:cursor-not-allowed aria-disabled:text-muted';

const MOVE_DISPATCHER: ReadonlyArray<{
  location: DispatcherLocation;
  label: MessageKey;
  icon: ComponentType<{ className?: string }>;
}> = [
  { location: 'tab', label: 'palette.undockDispatcher', icon: ArrowUpToLine },
  { location: 'panel', label: 'palette.panelDispatcher', icon: PanelBottom },
  { location: 'dock', label: 'palette.dockDispatcher', icon: ArrowRightToLine },
];

function workspaceCommands(
  dispatcherLocation: DispatcherLocation,
  rootPath: string | null,
): PaletteCommand[] {
  const inPanel = dispatcherLocation === 'panel';
  return [
    {
      id: 'go-to-file',
      label: 'palette.goToFile',
      icon: FileText,
      run: () => useUiStore.getState().setCommandPaletteOpen(true, 'files'),
      shortcut: 'Ctrl+P',
      keepOpen: true,
    },
    {
      id: 'dispatcher',
      label: 'palette.openDispatcher',
      icon: MessageSquareText,
      run: (l) => l.focusDispatcher(),
    },
    {
      id: 'explorer',
      label: 'palette.showExplorer',
      icon: FileCode2,
      run: (l) => l.showSidebar('explorer'),
    },
    {
      id: 'sessions',
      label: 'palette.showSessions',
      icon: Bot,
      run: (l) => l.showSidebar('sessions'),
    },
    {
      id: 'routing',
      label: 'palette.openRouting',
      icon: Route,
      run: (l) => l.openTab(singletonTab('routing')),
    },
    {
      id: 'insights',
      label: 'palette.openInsights',
      icon: Gauge,
      run: (l) => l.openTab(singletonTab('insights')),
    },
    {
      id: 'report',
      label: 'palette.openReport',
      icon: ListChecks,
      run: (l) => l.openTab(singletonTab('report')),
    },
    {
      id: 'settings',
      label: 'palette.openSettings',
      icon: Settings,
      run: (l) => l.openTab(singletonTab('settings')),
    },
    ...(rootPath
      ? [
          {
            id: 'prompt-lab',
            label: 'palette.promptLab' as const,
            icon: FlaskConical,
            run: (l: ReturnType<typeof useLayoutStore.getState>) =>
              l.openTab(singletonTab('prompt-lab')),
          },
          {
            id: 'terminal',
            label: 'terminal.title' as const,
            icon: Terminal,
            run: () => useUiStore.getState().setTerminalOpen(true),
          },
        ]
      : []),
    // The two positions the Dispatcher is not in (tab, bottom panel, Agent Dock).
    ...MOVE_DISPATCHER.filter((move) => move.location !== dispatcherLocation).map(
      (move): PaletteCommand => ({
        id: `move-dispatcher-${move.location}`,
        label: move.label,
        icon: move.icon,
        run: (l) => l.moveDispatcher(move.location),
      }),
    ),
    {
      id: 'toggle-sidebar',
      label: 'palette.toggleSidebar',
      icon: PanelLeft,
      run: (l) => l.toggleSidebar(),
      shortcut: 'Ctrl+B',
    },
    {
      id: 'toggle-dock',
      label: 'palette.toggleDock',
      icon: PanelRight,
      run: (l) => l.toggleDock(),
      ...(inPanel ? {} : { shortcut: 'Ctrl+J' }),
    },
    ...(inPanel
      ? [
          {
            id: 'toggle-panel',
            label: 'palette.togglePanel' as const,
            icon: PanelBottom,
            run: (l: LayoutState) => l.togglePanel(),
            shortcut: 'Ctrl+J',
          },
        ]
      : []),
    ...(getAppWindowTransport()
      ? [
          {
            id: 'toggle-fullscreen',
            label: 'palette.toggleFullscreen' as const,
            icon: Maximize,
            run: () => void toggleFullscreen(),
            shortcut: 'F11',
          },
        ]
      : []),
    {
      id: 'close-tab',
      label: 'palette.closeTab',
      icon: X,
      run: () => requestCloseActiveTab(rootPath),
      shortcut: 'Ctrl+W',
    },
  ];
}

/** "Ir para arquivo…": accent-insensitive filter over the active project's file list. */
function FileResults({ query, onPick }: { query: string; onPick: (path: string) => void }) {
  const { t } = useT();
  const project = useActiveProject();
  const filesQuery = useProjectFiles(project);
  const hits = useMemo(() => matchFiles(filesQuery.data ?? [], query), [filesQuery.data, query]);

  if (!project) {
    return <div className="py-6 text-center text-xs text-muted">{t('palette.filesNoProject')}</div>;
  }
  if (filesQuery.isPending) {
    return <div className="py-6 text-center text-xs text-muted">{t('explorer.loadingFiles')}</div>;
  }
  if (hits.length === 0) {
    return <div className="py-6 text-center text-xs text-muted">{t('explorer.noSearchHits')}</div>;
  }
  return (
    <Command.Group heading={t('palette.groupFiles')} className="text-[11px] font-medium text-muted">
      {hits.map((hit) => (
        <Command.Item
          key={hit.path}
          value={hit.path}
          onSelect={() => onPick(hit.path)}
          className={ITEM}
        >
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{hit.name}</span>
          <span className="ml-auto truncate font-code text-[10px] text-muted">{hit.path}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const mode = useUiStore((s) => s.commandPaletteMode);
  const [fileQuery, setFileQuery] = useState('');
  const rootPath = useActiveProject()?.rootPath ?? null;
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const dispatcherLocation = useLayoutStore((s) => s.dispatcherLocation);
  const actions = useProjectActions();
  const projects = useProjectsList();
  const { t } = useT();

  // Ctrl+P / Ctrl+K are handled by the workspace shortcuts; Escape closes the palette.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && useUiStore.getState().commandPaletteOpen) {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setOpen]);

  // A fresh query each time the file finder opens.
  useEffect(() => {
    if (open && mode === 'files') {
      setFileQuery('');
    }
  }, [open, mode]);

  if (!open) {
    return null;
  }

  const runCommand = (command: PaletteCommand) => {
    command.run(useLayoutStore.getState());
    if (!command.keepOpen) {
      setOpen(false);
    }
  };

  const otherProjects = projects.filter((project) => project.id !== activeProjectId);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ground/75 px-4 pt-24 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.title')}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-line-strong/80 bg-panel shadow-2xl"
      >
        {mode === 'files' ? (
          <Command
            key="files"
            label={t('palette.goToFile')}
            shouldFilter={false}
            className="flex flex-col"
          >
            <div className="flex items-center gap-2 border-b border-line px-3">
              <FileText className="h-4 w-4 text-muted" />
              <Command.Input
                autoFocus
                value={fileQuery}
                onValueChange={setFileQuery}
                placeholder={t('palette.filesPlaceholder')}
                className="h-11 w-full bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
              />
            </div>
            <Command.List className="max-h-80 overflow-y-auto p-2 text-sm">
              <FileResults
                query={fileQuery}
                onPick={(path) => {
                  setOpen(false);
                  useLayoutStore.getState().openTab(fileTab(path));
                }}
              />
            </Command.List>
          </Command>
        ) : (
          <Command key="commands" label={t('palette.title')} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-line px-3">
              <Search className="h-4 w-4 text-muted" />
              <Command.Input
                autoFocus
                placeholder={t('palette.placeholder')}
                className="h-11 w-full bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
              />
            </div>

            <Command.List className="max-h-80 overflow-y-auto p-2 text-sm">
              <Command.Empty className="py-6 text-center text-xs text-muted">
                {t('palette.empty')}
              </Command.Empty>

              <Command.Group
                heading={t('palette.groupNavigation')}
                className="mb-2 text-[11px] font-medium text-muted"
              >
                {workspaceCommands(dispatcherLocation, rootPath).map((command) => {
                  const Icon = command.icon;
                  const label = t(command.label);
                  return (
                    <Command.Item
                      key={command.id}
                      value={`${label} ${command.id}`}
                      onSelect={() => runCommand(command)}
                      className={ITEM}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="flex-1">{label}</span>
                      {command.shortcut && (
                        <kbd className="font-code text-[10px] text-muted">{command.shortcut}</kbd>
                      )}
                    </Command.Item>
                  );
                })}
              </Command.Group>

              <Command.Group
                heading={t('palette.groupProjects')}
                className="text-[11px] font-medium text-muted"
              >
                <Command.Item
                  value={`${t('project.openFolder')} open-folder`}
                  onSelect={() => {
                    setOpen(false);
                    void actions.openFolder();
                  }}
                  className={ITEM}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1">{t('project.openFolder')}</span>
                  <kbd className="font-code text-[10px] text-muted">Ctrl+O</kbd>
                </Command.Item>
                <Command.Item
                  value={`${t('project.switch')} switch-project`}
                  onSelect={() => {
                    setOpen(false);
                    useUiStore.getState().setProjectSwitcherOpen(true);
                  }}
                  className={ITEM}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('project.switch')}</span>
                </Command.Item>
                {otherProjects.map((project) => (
                  <Command.Item
                    key={project.id}
                    value={`${project.name} ${project.rootPath}`}
                    onSelect={() => {
                      setOpen(false);
                      void actions.openProject(project.id);
                    }}
                    className={ITEM}
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span>{project.name}</span>
                    <span className="ml-auto truncate font-code text-[10px] text-muted">
                      {project.rootPath}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        )}
      </div>
    </div>
  );
}

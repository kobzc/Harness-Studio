import type { Project } from '@hs/protocol';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  Search,
  Send,
  Settings,
  Sparkles,
  TerminalSquare,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { translate } from '../lib/i18n';
import { useUiStore, VIEW_IDS, type ViewId } from '../store/ui';

export interface SidebarProps {
  projects?: Project[];
  onSelectProject?: (projectId: string) => void;
}

const VIEW_ICONS: Record<ViewId, ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  dispatcher: Send,
  explorer: FolderGit2,
  tasks: ListChecks,
  routing: GitBranch,
  promptlab: Sparkles,
  sessions: TerminalSquare,
};

export const COMPACT_SIDEBAR_WIDTH_PX = 56;
export const EXPANDED_SIDEBAR_WIDTH_PX = 240;

export function Sidebar({ projects = [], onSelectProject }: SidebarProps) {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const locale = useUiStore((s) => s.locale);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const setActiveProjectId = useUiStore((s) => s.setActiveProjectId);
  const coreStatus = useUiStore((s) => s.coreStatus);

  const t = (key: string) => translate(locale, key);

  const handleProjectChange = (projectId: string) => {
    setActiveProjectId(projectId || null);
    if (projectId && onSelectProject) {
      onSelectProject(projectId);
    }
  };

  const statusDotColor =
    coreStatus.state === 'ready'
      ? 'bg-emerald-400'
      : coreStatus.state === 'starting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  return (
    <aside
      data-testid="sidebar"
      data-collapsed={sidebarCollapsed ? 'true' : 'false'}
      style={{
        width: `${sidebarCollapsed ? COMPACT_SIDEBAR_WIDTH_PX : EXPANDED_SIDEBAR_WIDTH_PX}px`,
      }}
      className="flex h-full shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/95 text-slate-200 transition-[width] duration-150 select-none"
    >
      {/* Brand header */}
      <div className="flex h-12 items-center justify-between border-b border-slate-800/80 px-2.5">
        {!sidebarCollapsed && (
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
              aria-hidden="true"
            >
              <Activity className="h-4 w-4" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-slate-100">
              {t('app.name')}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          title={sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          className={`flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 ${
            sidebarCollapsed ? 'mx-auto' : ''
          }`}
        >
          {sidebarCollapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Project selector (expanded) */}
      {!sidebarCollapsed && (
        <div className="border-b border-slate-800/80 p-2.5">
          <label
            htmlFor="hs-active-project"
            className="mb-1 block text-[11px] font-medium tracking-wide text-slate-400 uppercase"
          >
            {t('sidebar.projectLabel')}
          </label>
          <select
            id="hs-active-project"
            aria-label={t('sidebar.projectLabel')}
            value={activeProjectId ?? ''}
            onChange={(e) => handleProjectChange(e.target.value)}
            className="w-full rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            {projects.length === 0 ? (
              <option value="">{t('sidebar.noProjects')}</option>
            ) : (
              <>
                {!activeProjectId && <option value="">{t('sidebar.projectLabel')}...</option>}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>
      )}

      {/* Command palette quick trigger */}
      <div className="p-2">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title={`${t('sidebar.search')} (Ctrl+K)`}
          aria-label={t('sidebar.search')}
          className={`flex w-full items-center rounded-md border border-slate-800 bg-slate-950/70 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-100 ${
            sidebarCollapsed ? 'justify-center p-2' : 'justify-between px-2.5 py-1.5'
          }`}
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 shrink-0" />
            {!sidebarCollapsed && <span>{t('sidebar.search')}</span>}
          </span>
          {!sidebarCollapsed && (
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              Ctrl+K
            </kbd>
          )}
        </button>
      </div>

      {/* 7 views navigation */}
      <nav aria-label="Main navigation" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-1">
        {VIEW_IDS.map((viewId) => {
          const Icon = VIEW_ICONS[viewId];
          const label = t(`nav.${viewId}`);
          const isActive = activeView === viewId;
          return (
            <button
              key={viewId}
              type="button"
              data-view-id={viewId}
              data-testid={`nav-item-${viewId}`}
              aria-current={isActive ? 'page' : undefined}
              title={label}
              onClick={() => setActiveView(viewId)}
              className={`flex w-full items-center rounded-md text-xs font-medium transition-colors ${
                sidebarCollapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2'
              } ${
                isActive
                  ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/30'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Footer: Core indicator + Settings */}
      <div className="border-t border-slate-800/80 p-2">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={t('sidebar.settings')}
          aria-label={t('sidebar.settings')}
          className={`flex w-full items-center rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-100 ${
            sidebarCollapsed ? 'justify-center p-2.5' : 'justify-between px-2.5 py-2'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Settings className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span>{t('sidebar.settings')}</span>}
          </span>
          {!sidebarCollapsed && (
            <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span className={`h-2 w-2 rounded-full ${statusDotColor}`} />
              <span>{t('sidebar.coreStatus')}</span>
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}

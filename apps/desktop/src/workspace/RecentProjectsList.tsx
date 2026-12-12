import type { Project } from '@hs/protocol';
import { Folder, X } from 'lucide-react';
import { useT } from '../i18n';
import { relativeTime } from '../lib/projects';

/**
 * Recent projects: open on click, "remove from recents" beside each (registration only).
 * Shared by the Welcome screen and the footer switcher; `roomy` is the Welcome sizing.
 */
export function RecentProjectsList({
  projects,
  activeProjectId,
  onOpen,
  onRemove,
  roomy = false,
}: {
  projects: Project[];
  activeProjectId?: string | null;
  onOpen: (project: Project) => void;
  onRemove: (project: Project) => void;
  roomy?: boolean;
}) {
  const { t, fmt } = useT();
  return (
    <ul aria-label={t('project.recent')} className="m-0 list-none space-y-1.5 p-0">
      {projects.map((project) => {
        const opened = relativeTime(project.lastOpenedAt, fmt);
        return (
          <li key={project.id} className="group flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpen(project)}
              aria-current={project.id === activeProjectId ? 'true' : undefined}
              className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-line bg-panel text-left transition-colors hover:bg-hover aria-[current=true]:bg-accent-soft ${roomy ? 'px-3 py-2' : 'px-2 py-1.5'}`}
            >
              <Folder size={16} aria-hidden="true" className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-fg">{project.name}</span>
                <span className="block truncate font-code text-[11px] text-subtle">
                  {project.rootPath}
                </span>
              </span>
              {opened && <span className="shrink-0 text-[11px] text-subtle">{opened}</span>}
            </button>
            <button
              type="button"
              onClick={() => onRemove(project)}
              aria-label={t('project.removeFromRecentsLabel', { name: project.name })}
              title={t('project.removeFromRecents')}
              className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

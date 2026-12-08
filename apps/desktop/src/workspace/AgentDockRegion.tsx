import { ArrowLeftToLine, ArrowRightToLine, ChevronsRight } from 'lucide-react';
import { useT } from '../i18n';
import { useLayoutStore } from '../store/layout';
import { AgentDock } from './agent-dock/AgentDock';

const ICON_BUTTON =
  'grid size-6 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-fg';

/**
 * Agent Dock region (right column): header with the dock/undock and collapse controls, then the
 * panes (`AgentDock`).
 */
export function AgentDockRegion() {
  const { t } = useT();
  const width = useLayoutStore((s) => s.dock.width);
  const hostsDispatcher = useLayoutStore((s) => s.dispatcherLocation === 'dock');
  const moveDispatcher = useLayoutStore((s) => s.moveDispatcher);
  const setDockVisible = useLayoutStore((s) => s.setDockVisible);

  const dockLabel = hostsDispatcher
    ? t('workspace.dock.undockDispatcher')
    : t('workspace.dock.dockDispatcher');

  return (
    <aside
      aria-label={t('workspace.dock.label')}
      style={{ width }}
      className="flex h-full shrink-0 flex-col overflow-hidden bg-surface @container"
    >
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3">
        <span className="flex-1 truncate font-head text-[11px] font-semibold tracking-wide text-muted uppercase">
          {t('workspace.dock.label')}
        </span>
        <button
          type="button"
          onClick={() => moveDispatcher(hostsDispatcher ? 'tab' : 'dock')}
          aria-label={dockLabel}
          title={dockLabel}
          className={ICON_BUTTON}
        >
          {hostsDispatcher ? (
            <ArrowLeftToLine className="size-3.5" aria-hidden="true" />
          ) : (
            <ArrowRightToLine className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setDockVisible(false)}
          aria-label={t('workspace.dock.collapse')}
          title={t('workspace.dock.collapse')}
          className={ICON_BUTTON}
        >
          <ChevronsRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <AgentDock />
    </aside>
  );
}

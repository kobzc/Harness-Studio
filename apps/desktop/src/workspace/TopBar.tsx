import { PanelLeft, PanelRight, Search } from 'lucide-react';
import { useT } from '../i18n';
import { QuotaOrbs } from '../indicators/QuotaOrbs';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { Brand } from './Brand';

const ICON_BUTTON =
  'grid size-6 place-items-center rounded text-chrome-fg transition-colors hover:bg-hover hover:text-fg aria-pressed:bg-accent-soft aria-pressed:text-fg';

/** Top bar = identity + search. Operational state lives in the status bar. */
export function TopBar() {
  const { t } = useT();
  const sidebarVisible = useLayoutStore((s) => s.sidebar.visible);
  const dockVisible = useLayoutStore((s) => s.dock.visible);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const toggleDock = useLayoutStore((s) => s.toggleDock);
  const setPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);

  return (
    <header
      data-testid="workspace-topbar"
      className="flex h-[38px] shrink-0 items-center gap-3 border-b border-line bg-chrome pr-2 pl-2 text-chrome-fg"
    >
      <Brand />
      <QuotaOrbs />
      <span className="flex-1" />
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-label={t('workspace.search.label')}
        className="flex h-[26px] w-[clamp(220px,28vw,380px)] items-center gap-2 rounded border border-line bg-surface/60 pr-2 pl-2.5 text-xs text-chrome-fg transition-colors hover:border-accent/45"
      >
        <Search className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate text-left">{t('workspace.search.placeholder')}</span>
        <kbd className="rounded border border-line-strong px-1 font-code text-[10px] text-muted">
          Ctrl+K
        </kbd>
      </button>
      <fieldset
        aria-label={t('workspace.layout.label')}
        className="m-0 flex min-w-0 items-center gap-0.5 border-0 p-0"
      >
        <button
          type="button"
          onClick={toggleSidebar}
          aria-pressed={sidebarVisible}
          aria-label={t('workspace.layout.toggleSidebar')}
          title={t('workspace.layout.toggleSidebar')}
          className={ICON_BUTTON}
        >
          <PanelLeft className="size-[15px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={toggleDock}
          aria-pressed={dockVisible}
          aria-label={t('workspace.layout.toggleDock')}
          title={t('workspace.layout.toggleDock')}
          className={ICON_BUTTON}
        >
          <PanelRight className="size-[15px]" aria-hidden="true" />
        </button>
      </fieldset>
    </header>
  );
}

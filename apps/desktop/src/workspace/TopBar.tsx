import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { PanelLeft, PanelRight, Search } from 'lucide-react';
import { useT } from '../i18n';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { Brand } from './Brand';

// Harness names are never translated (ADR-0022).
const HARNESS_NAMES: Record<ProviderId, string> = {
  codex: 'Codex',
  antigravity: 'Antigravity',
  claude: 'Claude',
};

const ORB_RING: Record<ProviderId, string> = {
  codex: 'border-codex',
  antigravity: 'border-antigravity',
  claude: 'border-claude',
};

/** Reserved quota-orb slots, one hollow ring per harness; Task 8 replaces them with real orbs. */
function QuotaOrbSlots() {
  const { t } = useT();
  return (
    <fieldset
      aria-label={t('workspace.orbs.label')}
      className="m-0 flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface/55 px-2 py-1"
    >
      {PROVIDER_IDS.map((provider) => (
        <span
          key={provider}
          role="img"
          aria-label={t('workspace.orbs.slot', { harness: HARNESS_NAMES[provider] })}
          title={t('workspace.orbs.slot', { harness: HARNESS_NAMES[provider] })}
          className={`block size-3 rounded-full border-2 ${ORB_RING[provider]}`}
        />
      ))}
    </fieldset>
  );
}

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
      <QuotaOrbSlots />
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

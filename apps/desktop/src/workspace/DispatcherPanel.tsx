import { ArrowRightToLine, ArrowUpToLine, ChevronDown, ChevronUp, Terminal, X } from 'lucide-react';
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useT } from '../i18n';
import { DEFAULT_PANEL_HEIGHT, PANEL_HEIGHT_BOUNDS, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { DispatcherSlot } from './DispatcherHost';
import { Splitter } from './Splitter';

/** The editor keeps at least this much height while the panel is not maximized. */
export const PANEL_EDITOR_RESERVE_PX = 120;

const ICON_BUTTON =
  'grid size-6 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-fg';
const TerminalPanel = lazy(() => import('./TerminalPanel'));

/**
 * Bottom panel under the editor (like the VS Code panel) hosting the Dispatcher while
 * `dispatcherLocation` is `panel`. The Dispatcher is the same instance in every location
 * (`DispatcherHost` re-parents it), so moving it here and back keeps conversation, draft and mode.
 * Resizable (drag, ArrowUp/ArrowDown, double-click resets), maximizable and collapsible (Ctrl+J).
 */
export function DispatcherPanelRegion({ children }: { children: ReactNode }) {
  const { t } = useT();
  const inPanel = useLayoutStore((s) => s.dispatcherLocation === 'panel');
  const panel = useLayoutStore((s) => s.panel);
  const setPanelHeight = useLayoutStore((s) => s.setPanelHeight);
  const containerRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number>(PANEL_HEIGHT_BOUNDS.max);
  const terminalOpen = useUiStore((s) => s.terminalOpen);
  const shown = terminalOpen || (inPanel && panel.visible);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const measure = () => {
      const height = element.clientHeight;
      if (height > 0) {
        setAvailable(
          Math.max(
            PANEL_HEIGHT_BOUNDS.min,
            Math.min(PANEL_HEIGHT_BOUNDS.max, height - PANEL_EDITOR_RESERVE_PX),
          ),
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = Math.min(panel.height, available);
  const maximized = shown && panel.maximized;

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col">
      <div hidden={maximized} className="min-h-0 flex-1">
        {children}
      </div>
      {shown && (
        <>
          {!maximized && (
            <Splitter
              label={t('workspace.panel.resize')}
              value={height}
              min={PANEL_HEIGHT_BOUNDS.min}
              max={available}
              defaultValue={Math.min(DEFAULT_PANEL_HEIGHT, available)}
              onChange={setPanelHeight}
              region="after"
              orientation="horizontal"
            />
          )}
          <DispatcherPanel
            style={maximized ? undefined : { height }}
            maximized={maximized}
            terminalOpen={terminalOpen}
          />
        </>
      )}
    </div>
  );
}

function DispatcherPanel({
  style,
  maximized,
  terminalOpen,
}: {
  style: CSSProperties | undefined;
  maximized: boolean;
  terminalOpen: boolean;
}) {
  const { t } = useT();
  const moveDispatcher = useLayoutStore((s) => s.moveDispatcher);
  const togglePanelMaximized = useLayoutStore((s) => s.togglePanelMaximized);
  const setPanelVisible = useLayoutStore((s) => s.setPanelVisible);
  const setTerminalOpen = useUiStore((s) => s.setTerminalOpen);
  const projectId = useUiStore((s) => s.activeProjectId);

  const maximizeLabel = maximized ? t('workspace.panel.restore') : t('workspace.panel.maximize');

  return (
    <section
      aria-label={t('workspace.panel.label')}
      data-testid="dispatcher-panel"
      style={style}
      className={`flex min-h-0 shrink-0 flex-col overflow-hidden bg-surface @container ${
        maximized ? 'flex-1' : ''
      }`}
    >
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3">
        <span className="flex-1 truncate font-head text-[11px] font-semibold tracking-wide text-muted uppercase">
          {t(terminalOpen ? 'terminal.title' : 'workspace.tab.dispatcher')}
        </span>
        {!terminalOpen && projectId && (
          <button
            type="button"
            onClick={() => setTerminalOpen(true)}
            aria-label={t('terminal.title')}
            title={t('terminal.title')}
            className={ICON_BUTTON}
          >
            <Terminal className="size-3.5" aria-hidden="true" />
          </button>
        )}
        {!terminalOpen && (
          <>
            <button
              type="button"
              onClick={() => moveDispatcher('tab')}
              aria-label={t('workspace.panel.toTabs')}
              title={t('workspace.panel.toTabs')}
              className={ICON_BUTTON}
            >
              <ArrowUpToLine className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => moveDispatcher('dock')}
              aria-label={t('workspace.panel.toDock')}
              title={t('workspace.panel.toDock')}
              className={ICON_BUTTON}
            >
              <ArrowRightToLine className="size-3.5" aria-hidden="true" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={togglePanelMaximized}
          aria-pressed={maximized}
          aria-label={maximizeLabel}
          title={maximizeLabel}
          className={ICON_BUTTON}
        >
          {maximized ? (
            <ChevronDown className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => (terminalOpen ? setTerminalOpen(false) : setPanelVisible(false))}
          aria-label={t('workspace.panel.collapse')}
          title={t('workspace.panel.collapse')}
          className={ICON_BUTTON}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className={terminalOpen ? 'hidden' : 'min-h-0 flex-1'}>
        <DispatcherSlot location="panel" />
      </div>
      {terminalOpen && projectId && (
        <Suspense fallback={null}>
          <TerminalPanel key={projectId} projectId={projectId} />
        </Suspense>
      )}
    </section>
  );
}

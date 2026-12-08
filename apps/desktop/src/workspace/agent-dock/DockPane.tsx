import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  Maximize2,
  MessageSquare,
  Minimize2,
} from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from 'react';
import { useT } from '../../i18n';
import { ContextRing } from '../../indicators/ContextRing';
import { formatProviderName } from '../../indicators/formatQuota';
import { PaneQuotaOrb } from '../../indicators/PaneQuotaOrb';
import { HARNESS_COLOR } from '../../indicators/QuotaOrb';
import { type DockPaneState, useLayoutStore } from '../../store/layout';
import { PaneMenu } from './PaneMenu';

export const PANE_DRAG_TYPE = 'text/x-hs-pane';

const ICON_BUTTON =
  'grid size-6 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-fg';

export interface DockPaneProps {
  pane: DockPaneState;
  /** Position among the visible panes (0-based) and how many are visible. */
  index: number;
  total: number;
  maximized: boolean;
  children: ReactNode;
}

/**
 * One Agent Dock pane (ADR-0018): header with drag handle, collapse, title, the harness quota
 * orb and the session context ring, maximize and a menu; body below. A pane is a view: closing
 * it never interrupts anything.
 */
export function DockPane({ pane, index, total, maximized, children }: DockPaneProps) {
  const { t } = useT();
  const togglePaneCollapsed = useLayoutStore((s) => s.togglePaneCollapsed);
  const toggleMaximizePane = useLayoutStore((s) => s.toggleMaximizePane);
  const movePane = useLayoutStore((s) => s.movePane);
  const reorderPane = useLayoutStore((s) => s.reorderPane);
  const closePane = useLayoutStore((s) => s.closePane);

  const handle = useRef<HTMLButtonElement>(null);
  const refocusHandle = useRef(false);
  // A keyed reorder can move the DOM node and drop focus: give it back to the handle.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the pane changes position
  useLayoutEffect(() => {
    if (refocusHandle.current) {
      refocusHandle.current = false;
      handle.current?.focus();
    }
  }, [index]);

  const isSession = pane.kind === 'session' && pane.provider !== null;
  const harness = pane.provider === null ? null : formatProviderName(pane.provider);
  const title = harness ?? t('workspace.tab.dispatcher');
  const label = harness ? t('workspace.dock.pane.session', { harness }) : title;
  const collapseLabel = pane.collapsed
    ? t('workspace.dock.pane.expand')
    : t('workspace.dock.pane.collapse');
  const maximizeLabel = maximized
    ? t('workspace.dock.pane.restore')
    : t('workspace.dock.pane.maximize');

  const move = (delta: -1 | 1) => {
    refocusHandle.current = true;
    movePane(pane.id, delta);
  };

  const onHeaderKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
      return;
    }
    event.preventDefault();
    move(event.key === 'ArrowUp' ? -1 : 1);
  };

  const onDragStart = (event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.setData(PANE_DRAG_TYPE, pane.id);
    event.dataTransfer.effectAllowed = 'move';
  };
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (Array.from(event.dataTransfer.types).includes(PANE_DRAG_TYPE)) {
      event.preventDefault();
    }
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    const dragged = event.dataTransfer.getData(PANE_DRAG_TYPE);
    if (dragged && dragged !== pane.id) {
      event.preventDefault();
      reorderPane(dragged, pane.id);
    }
  };

  return (
    <section
      aria-label={label}
      data-testid={`dock-pane-${pane.id}`}
      data-pane-kind={pane.kind}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      <div
        role="toolbar"
        aria-label={label}
        onKeyDown={onHeaderKeyDown}
        className="flex h-8 shrink-0 items-center gap-1 border-b border-line pr-1 pl-0.5"
      >
        <button
          ref={handle}
          type="button"
          draggable
          onDragStart={onDragStart}
          aria-label={t('workspace.dock.pane.drag')}
          title={t('workspace.dock.pane.drag')}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          className="grid h-full w-5 shrink-0 cursor-grab place-items-center text-subtle transition-colors hover:text-fg"
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-expanded={!pane.collapsed}
          aria-label={collapseLabel}
          title={collapseLabel}
          onClick={() => togglePaneCollapsed(pane.id)}
          className={ICON_BUTTON}
        >
          {pane.collapsed ? (
            <ChevronRight className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="size-3.5" aria-hidden="true" />
          )}
        </button>
        {pane.provider === null ? (
          <MessageSquare className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
        ) : (
          <span
            data-harness={pane.provider}
            className="size-2 shrink-0 rounded-full"
            style={{ background: HARNESS_COLOR[pane.provider] }}
            aria-hidden="true"
          />
        )}
        <span className="min-w-0 flex-1 truncate font-head text-xs font-semibold text-fg">
          {title}
        </span>
        {isSession && pane.provider !== null && (
          // biome-ignore lint/a11y/useSemanticElements: a labelled group of two indicators, not a form control set
          <span
            role="group"
            aria-label={t('workspace.dock.pane.metrics')}
            className="flex shrink-0 items-center gap-1.5"
          >
            <PaneQuotaOrb provider={pane.provider} />
            {/* No session telemetry exists in this phase: both values are unknown, never 0. */}
            <ContextRing usedTokens={null} windowTokens={null} size={16} />
          </span>
        )}
        <button
          type="button"
          aria-label={maximizeLabel}
          title={maximizeLabel}
          onClick={() => toggleMaximizePane(pane.id)}
          className={ICON_BUTTON}
        >
          {maximized ? (
            <Minimize2 className="size-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <PaneMenu
          canMoveUp={index > 0}
          canMoveDown={index < total - 1}
          onMoveUp={() => move(-1)}
          onMoveDown={() => move(1)}
          onClose={isSession ? () => closePane(pane.id) : undefined}
        />
      </div>
      {/* The body stays mounted when collapsed (the Dispatcher keeps its state and slot). */}
      <div
        data-testid="pane-body"
        hidden={pane.collapsed}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {children}
      </div>
    </section>
  );
}

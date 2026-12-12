import { Bot } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { selectVisiblePanes, useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { DirectActivity } from '../../views/dispatcher/DirectActivity';
import { OperationalDetails } from '../../views/runs/OperationalRuns';
import { RunDetails } from '../../views/runs/RunDetails';
import { DispatcherSlot } from '../DispatcherHost';
import { ErrorBoundary } from '../ErrorBoundary';
import { DockPane } from './DockPane';
import { PaneSplitter } from './PaneSplitter';
import { PANE_MIN_HEIGHT, type PaneWeights, resizeWeights, weightOf } from './paneWeights';

/**
 * The Agent Dock body: ordered panes with splitters, collapse, maximize and reorder, plus the
 * empty state while there is no session pane.
 */
export function AgentDock() {
  const { t } = useT();
  const projectId = useUiStore((s) => s.activeProjectId);
  const dockPanes = useLayoutStore((s) => s.dockPanes);
  const maximizedPaneId = useLayoutStore((s) => s.maximizedPaneId);
  const [weights, setWeights] = useState<PaneWeights>({});
  const wrappers = useRef(new Map<string, HTMLElement>());

  const visible = selectVisiblePanes({ dockPanes });
  const shown = maximizedPaneId ? visible.filter((pane) => pane.id === maximizedPaneId) : visible;
  const hasSession = visible.some((pane) => pane.kind === 'session');

  const resize = (aId: string, bId: string, deltaPx: number) => {
    const a = wrappers.current.get(aId);
    const b = wrappers.current.get(bId);
    if (!a || !b) {
      return;
    }
    const total = weightOf(weights, aId) + weightOf(weights, bId);
    setWeights((current) =>
      resizeWeights(current, aId, bId, deltaPx, (a.offsetHeight + b.offsetHeight) / total),
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {visible.length > 0 && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {visible.map((pane, index) => {
            const isShown = shown.includes(pane);
            const shownIndex = shown.indexOf(pane);
            const next = shown[shownIndex + 1];
            const splitBelow = isShown && next && !pane.collapsed && !next.collapsed;
            const share = weightOf(weights, pane.id);
            const nextShare = next ? weightOf(weights, next.id) : 0;
            return (
              <Fragment key={pane.id}>
                <div
                  ref={(element) => {
                    if (element) {
                      wrappers.current.set(pane.id, element);
                    } else {
                      wrappers.current.delete(pane.id);
                    }
                  }}
                  hidden={!isShown}
                  className="flex min-h-0 flex-col"
                  style={
                    pane.collapsed
                      ? { flex: 'none' }
                      : { flex: `${share} 1 0px`, minHeight: PANE_MIN_HEIGHT }
                  }
                >
                  <DockPane
                    pane={pane}
                    index={index}
                    total={visible.length}
                    maximized={maximizedPaneId === pane.id}
                  >
                    <ErrorBoundary>
                      {pane.kind === 'dispatcher' ? (
                        <DispatcherSlot location="dock" />
                      ) : pane.id.startsWith('direct_') ? (
                        <DirectActivity projectId={projectId} id={pane.id.slice(7)} />
                      ) : projectId ? (
                        pane.id.startsWith('op_') ? (
                          <OperationalDetails
                            key={projectId}
                            projectId={projectId}
                            runId={pane.id}
                          />
                        ) : (
                          <RunDetails key={projectId} projectId={projectId} runId={pane.id} />
                        )
                      ) : (
                        <div className="grid flex-1 place-items-center p-4 text-center text-xs text-muted">
                          {t('workspace.dock.empty')}
                        </div>
                      )}
                    </ErrorBoundary>
                  </DockPane>
                </div>
                {isShown &&
                  next &&
                  (splitBelow ? (
                    <PaneSplitter
                      label={t('workspace.dock.pane.resize')}
                      value={(share / (share + nextShare)) * 100}
                      onDelta={(delta) => resize(pane.id, next.id, delta)}
                    />
                  ) : (
                    <div className="h-px shrink-0 bg-line" />
                  ))}
              </Fragment>
            );
          })}
        </div>
      )}
      {!hasSession && visible.length === 0 && (
        <div className="grid flex-1 place-items-center p-6 text-center">
          <div className="space-y-2">
            <Bot className="mx-auto size-6 text-subtle" aria-hidden="true" />
            <p className="text-xs text-muted">{t('workspace.dock.empty')}</p>
            <button
              type="button"
              className="rounded-lg border border-line px-3 py-2 text-xs text-accent hover:bg-hover"
              onClick={() => useLayoutStore.getState().showSidebar('sessions')}
            >
              {t('direct.history')}
            </button>
          </div>
        </div>
      )}
      {!hasSession && visible.length > 0 && (
        <p className="shrink-0 border-t border-line px-3 py-2 text-center text-[11px] text-muted">
          {t('workspace.dock.empty')}
        </p>
      )}
    </div>
  );
}

import type { FixtureRunSummary } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { coreCall } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';

export const runKey = (projectId: string) => ['fixture-runs', projectId] as const;

export function useFixtureRuns(projectId: string, taskId?: string, limit = 10, enabled = true) {
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery({
    queryKey: [...runKey(projectId), 'list', taskId, limit],
    enabled: ready && projectId !== '' && enabled,
    queryFn: () => coreCall('runs.list', { projectId, taskId, limit }),
  });
}

export function openRunInDock(
  run: Pick<FixtureRunSummary, 'id' | 'provider'> & { projectId: string | null },
) {
  if (useUiStore.getState().activeProjectId !== run.projectId) return;
  const layout = useLayoutStore.getState();
  layout.addSessionPane({ id: run.id, provider: run.provider });
  if (layout.maximizedPaneId && layout.maximizedPaneId !== run.id) {
    layout.toggleMaximizePane(layout.maximizedPaneId);
  }
  const pane = useLayoutStore.getState().dockPanes.find((entry) => entry.id === run.id);
  if (pane?.collapsed) layout.togglePaneCollapsed(run.id);
  layout.setDockVisible(true);
}

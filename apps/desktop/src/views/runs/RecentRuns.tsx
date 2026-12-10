import { useT } from '../../i18n';
import { useUiStore } from '../../store/ui';
import { OperationalHistory } from './OperationalRuns';
import { openRunInDock, useFixtureRuns } from './queries';
import { RunIdentity, runButton } from './RunDetails';

export function RecentRuns({ routing = false }: { routing?: boolean }) {
  const { t } = useT();
  const projectId = useUiStore((s) => s.activeProjectId) ?? '';
  const runs = useFixtureRuns(projectId, undefined, 5);
  if (!runs.data?.length) return <OperationalHistory projectId={projectId} />;

  return (
    <section className="space-y-2 rounded-lg border border-line bg-panel/50 p-3 text-xs">
      <h3 className="font-head font-semibold text-fg">
        {t(routing ? 'runs.recentRoutes' : 'runs.recent')}
      </h3>
      <ul className="divide-y divide-line">
        {runs.data.map((run) => (
          <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>
              <RunIdentity run={run} />{' '}
              {routing && (
                <span className="text-muted">
                  · {t('runs.route', { version: run.policyVersion })} ·{' '}
                  {t(`dispatcher.preview.${run.route.reason}`)}
                </span>
              )}
            </span>
            <button className={runButton} type="button" onClick={() => openRunInDock(run)}>
              {t('runs.openDock')}
            </button>
          </li>
        ))}
      </ul>
      <OperationalHistory projectId={projectId} />
    </section>
  );
}

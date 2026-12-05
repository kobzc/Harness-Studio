import type { Project } from '@hs/protocol';
import { translate } from '../../lib/i18n';
import { useUiStore, VIEW_IDS } from '../../store/ui';

export interface OverviewViewProps {
  projects?: Project[];
}

export function OverviewView({ projects = [] }: OverviewViewProps) {
  const locale = useUiStore((s) => s.locale);
  const coreStatus = useUiStore((s) => s.coreStatus);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const t = (key: string) => translate(locale, key);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <div className="space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">{t('nav.overview')}</h1>
        <p className="text-sm text-slate-400">{t('view.overview.description')}</p>
      </header>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium tracking-wide text-slate-400 uppercase">
            {t('overview.coreCardTitle')}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                coreStatus.state === 'ready'
                  ? 'bg-emerald-400'
                  : coreStatus.state === 'starting'
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
              }`}
            />
            <span className="font-mono text-sm text-slate-100">{coreStatus.state}</span>
          </div>
          {coreStatus.detail && (
            <p className="mt-1.5 text-xs text-slate-400">{coreStatus.detail}</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium tracking-wide text-slate-400 uppercase">
            {t('overview.projectCardTitle')}
          </div>
          {activeProject ? (
            <div className="mt-2 space-y-1">
              <div className="text-sm font-medium text-slate-100">{activeProject.name}</div>
              <div className="truncate font-mono text-xs text-slate-400">
                {activeProject.rootPath}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">{t('overview.noActiveProject')}</p>
          )}
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
          {t('overview.quickNavTitle')}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {VIEW_IDS.filter((id) => id !== 'overview').map((viewId) => (
            <button
              key={viewId}
              type="button"
              onClick={() => setActiveView(viewId)}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left transition hover:border-indigo-500/40 hover:bg-slate-900"
            >
              <div className="text-sm font-medium text-slate-100">{t(`nav.${viewId}`)}</div>
              <p className="mt-1 text-xs text-slate-400">{t(`view.${viewId}.description`)}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default OverviewView;

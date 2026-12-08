import { useT } from '../../i18n';
import { useActiveProject } from '../../lib/projects';
import { type TabRef, useLayoutStore } from '../../store/layout';
import { DiffViewer } from './DiffViewer';
import { useFileVersions, useGitChanges } from './queries';
import { fileTab } from './tabs';

/** A `diff` tab: HEAD against the working tree for one changed file (read-only). */
export function DiffTab({ tab }: { tab: TabRef }) {
  const { t } = useT();
  const project = useActiveProject();
  const path = tab.path ?? '';
  const versions = useFileVersions(project, path);
  const change = useGitChanges(project).data?.find((item) => item.path === path);
  const working = versions.data?.working ?? null;

  if (!project) {
    return (
      <div className="grid h-full place-items-center p-6 text-xs text-muted">
        {t('explorer.loadingDiff')}
      </div>
    );
  }

  return (
    <DiffViewer
      path={path}
      rootPath={project.rootPath}
      head={versions.data?.head ?? null}
      working={working}
      kind={change?.kind}
      loading={versions.isPending}
      error={versions.isError ? t('explorer.diffFailed') : null}
      onOpenFile={
        versions.isSuccess && working !== null
          ? () => useLayoutStore.getState().openTab(fileTab(path))
          : undefined
      }
    />
  );
}

export default DiffTab;

import type { FileChange } from '@hs/protocol';
import { FileText, FolderOpen, FolderTree, GitCompareArrows, Layers, Search } from 'lucide-react';
import { type ComponentType, useMemo, useState } from 'react';
import { type MessageKey, useT } from '../../i18n';
import { matchFiles } from '../../lib/fileMatch';
import { useActiveProject, useProjectActions } from '../../lib/projects';
import { useLayoutStore } from '../../store/layout';
import { navigateToView } from '../../workspace/navigation';
import { ChangesMode } from './ChangesMode';
import { fsErrorText } from './fsErrorText';
import { MapMode } from './MapMode';
import { useGitChanges, useProjectFiles } from './queries';
import { TreeMode } from './TreeMode';
import { diffTab, fileTab } from './tabs';

export type ExplorerMode = 'changes' | 'map' | 'tree';

const MODES: ReadonlyArray<{
  id: ExplorerMode;
  label: MessageKey;
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: 'changes', label: 'explorer.mode.changes', icon: GitCompareArrows },
  { id: 'map', label: 'explorer.mode.map', icon: Layers },
  { id: 'tree', label: 'explorer.mode.tree', icon: FolderTree },
];

function StatePanel({
  testId,
  text,
  tone = 'muted',
  onRetry,
}: {
  testId: string;
  text: string;
  tone?: 'muted' | 'error';
  onRetry?: () => void;
}) {
  const { t } = useT();
  return (
    <div
      data-testid={testId}
      role={tone === 'error' ? 'alert' : undefined}
      className={`space-y-2 p-4 text-xs ${tone === 'error' ? 'text-fg' : 'text-muted'}`}
    >
      <p>{text}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-line-strong px-2 py-0.5 text-xs text-fg hover:bg-hover"
        >
          {t('explorer.retry')}
        </button>
      )}
    </div>
  );
}

/**
 * Explorer side bar (R.3): Alterações / Mapa / Árvore over `fs_list_files` + `git.status` of the
 * active project, and an accent-insensitive quick filter. Files open in `file` tabs, changes in
 * `diff` tabs; the watcher that refreshes these lists lives in the workspace shell.
 */
export function ExplorerView() {
  const { t } = useT();
  const project = useActiveProject();
  const { openFolder } = useProjectActions();
  // `null` = the user has not picked a mode yet: Alterações, or Árvore for a non-Git folder (M4).
  const [pickedMode, setMode] = useState<ExplorerMode | null>(null);
  const [query, setQuery] = useState('');

  const filesQuery = useProjectFiles(project);
  const changesQuery = useGitChanges(project);
  const files = filesQuery.data ?? [];
  const changes = changesQuery.data ?? [];
  const notGitRepo = changesQuery.data === null;
  const mode: ExplorerMode =
    pickedMode ?? (notGitRepo || changesQuery.isError ? 'tree' : 'changes');

  const activePath = useLayoutStore((s) => {
    const active = s.editor.tabs.find((tab) => tab.id === s.editor.activeTabId);
    return active && (active.kind === 'file' || active.kind === 'diff')
      ? (active.path ?? null)
      : null;
  });

  const changesByPath = useMemo(() => {
    const map = new Map<string, FileChange>();
    for (const change of changes) {
      map.set(change.path, change);
    }
    return map;
  }, [changes]);

  const hits = useMemo(() => (query.trim() ? matchFiles(files, query) : []), [files, query]);

  if (!project) {
    return (
      <div
        data-testid="explorer-empty-project"
        className="flex flex-col items-center gap-3 p-6 text-center"
      >
        <FolderOpen className="size-7 text-subtle" aria-hidden="true" />
        <p className="text-xs text-muted">{t('explorer.noActiveProject')}</p>
        <button
          type="button"
          onClick={() => void openFolder()}
          className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-medium text-fg hover:bg-hover"
        >
          {t('project.openFolder')}
        </button>
      </div>
    );
  }

  const openFile = (path: string) => useLayoutStore.getState().openTab(fileTab(path));
  const openChange = (change: FileChange) =>
    useLayoutStore.getState().openTab(diffTab(change.path));

  const filesState = filesQuery.isPending ? (
    <StatePanel testId="explorer-files-loading" text={t('explorer.loadingFiles')} />
  ) : filesQuery.isError ? (
    <StatePanel
      testId="explorer-files-error"
      tone="error"
      text={t('explorer.filesFailed', { reason: fsErrorText(t, filesQuery.error) })}
      onRetry={() => void filesQuery.refetch()}
    />
  ) : files.every((entry) => entry.isDir) ? (
    <StatePanel testId="explorer-files-empty" text={t('explorer.noFiles')} />
  ) : null;

  let body: React.ReactNode;
  if (query.trim()) {
    body =
      filesState ??
      (hits.length === 0 ? (
        <StatePanel testId="explorer-search-empty" text={t('explorer.noSearchHits')} />
      ) : (
        <ul data-testid="explorer-search-results" className="py-1">
          {hits.map((hit) => (
            <li key={hit.path}>
              <button
                type="button"
                onClick={() => openFile(hit.path)}
                title={hit.path}
                className={`flex w-full min-w-0 flex-col px-3 py-1 text-left transition ${
                  activePath === hit.path ? 'bg-accent-soft text-fg' : 'text-fg hover:bg-hover'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate text-xs">
                  <FileText className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
                  {hit.name}
                </span>
                <span className="truncate pl-5 font-code text-[10px] text-muted">{hit.path}</span>
              </button>
            </li>
          ))}
        </ul>
      ));
  } else if (mode === 'changes') {
    body = notGitRepo ? (
      <StatePanel testId="explorer-not-git" text={t('explorer.notGitRepo')} />
    ) : changesQuery.isError ? (
      <StatePanel
        testId="explorer-changes-error"
        tone="error"
        text={t('explorer.changesFailed')}
        onRetry={() => void changesQuery.refetch()}
      />
    ) : (
      <ChangesMode
        changes={changes}
        selectedPath={activePath}
        onSelect={openChange}
        loading={changesQuery.isPending}
      />
    );
  } else {
    const Mode = mode === 'map' ? MapMode : TreeMode;
    body = filesState ?? (
      <Mode
        files={files}
        changesByPath={changesByPath}
        selectedPath={activePath}
        onSelectFile={openFile}
      />
    );
  }

  return (
    <div data-testid="explorer-view" className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-line px-2 pb-2">
        <div
          role="tablist"
          aria-label={t('explorer.modeLabel')}
          className="grid grid-cols-3 gap-0.5 rounded-md border border-line bg-ground p-0.5 text-[11px]"
        >
          {MODES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id && !query.trim()}
              onClick={() => {
                setMode(id);
                setQuery('');
              }}
              className={`inline-flex min-w-0 items-center justify-center gap-1 rounded px-1 py-1 font-medium transition ${
                mode === id && !query.trim() ? 'bg-accent-soft text-fg' : 'text-muted hover:text-fg'
              }`}
            >
              <Icon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{t(label)}</span>
              {id === 'changes' && changes.length > 0 && (
                <span className="rounded bg-surface-2 px-1 font-code text-[10px] text-fg">
                  {changes.length}
                </span>
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md bg-panel px-2 py-1.5 text-xs text-accent hover:bg-hover"
          onClick={() => navigateToView('tasks')}
        >
          <FileText size={14} />
          {t('sdd.open')}
        </button>
        <label className="flex items-center gap-1.5 rounded-md border border-line bg-ground px-2 focus-within:border-accent">
          <Search className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setQuery('');
              } else if (event.key === 'Enter' && hits[0]) {
                openFile(hits[0].path);
              }
            }}
            aria-label={t('explorer.quickSearchLabel')}
            placeholder={t('explorer.quickSearchPlaceholder')}
            className="h-7 w-full min-w-0 bg-transparent text-xs text-fg placeholder:text-subtle focus:outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
}

export default ExplorerView;

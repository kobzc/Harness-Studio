import type { FileChange, Project, WorktreeInfo } from '@hs/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileCode2,
  FolderGit2,
  FolderTree,
  GitBranch,
  GitCompareArrows,
  Layers,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { coreCall } from '../../lib/core';
import {
  type FileEntry,
  fsListFiles,
  fsReadFile,
  fsSearchFiles,
  fsWatchProject,
  type ReadFileResult,
  type SearchHit,
  subscribeFsChanged,
} from '../../lib/fs';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { ChangesMode } from './ChangesMode';
import { DiffViewer } from './DiffViewer';
import { FileViewer } from './FileViewer';
import { MapMode } from './MapMode';
import { TreeMode } from './TreeMode';

export type ExplorerMode = 'changes' | 'map' | 'tree';
export type ViewerPaneMode = 'diff' | 'file';

export interface ExplorerViewProps {
  projects?: Project[];
}

export function ExplorerView({ projects: providedProjects }: ExplorerViewProps) {
  const queryClient = useQueryClient();
  const locale = useUiStore((s) => s.locale);
  const coreStatus = useUiStore((s) => s.coreStatus);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const t = (key: string) => translate(locale, key);

  const isCoreReady = coreStatus.state === 'ready';

  const fallbackProjectsQuery = useQuery<Project[]>({
    queryKey: ['projects'],
    queryFn: () => coreCall('projects.list', {}),
    enabled: isCoreReady && providedProjects === undefined,
    initialData: [],
  });

  const projects = providedProjects ?? fallbackProjectsQuery.data;
  const activeProject = useMemo(
    () => projects.find((project) => project.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  const [mode, setMode] = useState<ExplorerMode>('changes');
  const [selectedWorktreePath, setSelectedWorktreePath] = useState<string>('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [viewerMode, setViewerMode] = useState<ViewerPaneMode>('diff');

  // Ctrl+P Quick Open state
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [quickActiveIndex, setQuickActiveIndex] = useState(0);
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  // Reset per-project explorer state when active project root changes.
  const activeProjectRoot = activeProject?.rootPath ?? '';
  useEffect(() => {
    setSelectedWorktreePath(activeProjectRoot);
    setSelectedPath(null);
    setViewerMode('diff');
    setQuickOpenVisible(false);
    setQuickQuery('');
    setDebouncedQuery('');
  }, [activeProjectRoot]);

  const worktreesQuery = useQuery<WorktreeInfo[]>({
    queryKey: ['git', 'worktrees', activeProject?.id],
    queryFn: () => {
      if (!activeProject) {
        return Promise.resolve([]);
      }
      return coreCall('git.worktrees', { projectId: activeProject.id });
    },
    enabled: isCoreReady && activeProject !== null,
  });

  const worktrees = worktreesQuery.data ?? [];
  const effectiveRootPath = selectedWorktreePath || activeProject?.rootPath || '';

  const gitStatusQuery = useQuery<FileChange[]>({
    queryKey: ['git', 'status', activeProject?.id, effectiveRootPath],
    queryFn: () => {
      if (!activeProject) {
        return Promise.resolve([]);
      }
      const params: { projectId: string; worktreePath?: string } = {
        projectId: activeProject.id,
      };
      if (effectiveRootPath && effectiveRootPath !== activeProject.rootPath) {
        params.worktreePath = effectiveRootPath;
      }
      return coreCall('git.status', params);
    },
    enabled: isCoreReady && activeProject !== null,
  });

  const filesQuery = useQuery<FileEntry[]>({
    queryKey: ['fs', 'list', effectiveRootPath],
    queryFn: () => fsListFiles(effectiveRootPath),
    enabled: effectiveRootPath.length > 0,
  });

  const changes = gitStatusQuery.data ?? [];
  const files = filesQuery.data ?? [];

  const changesByPath = useMemo(() => {
    const map = new Map<string, FileChange>();
    for (const change of changes) {
      map.set(change.path, change);
    }
    return map;
  }, [changes]);

  const selectedChange = selectedPath ? (changesByPath.get(selectedPath) ?? null) : null;
  const effectiveViewerMode: ViewerPaneMode =
    viewerMode === 'diff' && !selectedChange ? 'file' : viewerMode;
  const activeProjectIdValue = activeProject?.id ?? null;

  const fileVersionsQuery = useQuery<{ head: string | null; working: string | null }>({
    queryKey: ['git', 'fileVersions', activeProjectIdValue, selectedPath],
    queryFn: () => {
      if (!activeProjectIdValue || !selectedPath) {
        return Promise.resolve({ head: null, working: null });
      }
      return coreCall('git.fileVersions', {
        projectId: activeProjectIdValue,
        path: selectedPath,
      });
    },
    enabled:
      isCoreReady &&
      activeProjectIdValue !== null &&
      selectedPath !== null &&
      effectiveViewerMode === 'diff',
  });

  const readFileQuery = useQuery<ReadFileResult>({
    queryKey: ['fs', 'read', effectiveRootPath, selectedPath],
    queryFn: () => {
      if (!effectiveRootPath || !selectedPath) {
        throw new Error('No file selected');
      }
      return fsReadFile(effectiveRootPath, selectedPath);
    },
    enabled:
      effectiveRootPath.length > 0 && selectedPath !== null && effectiveViewerMode === 'file',
  });

  // Watch active project/worktree via Rust FS watcher and invalidate queries on fs://changed.
  useEffect(() => {
    if (!effectiveRootPath || !activeProjectIdValue) {
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;

    void fsWatchProject(effectiveRootPath).catch(() => {});

    void subscribeFsChanged(() => {
      if (!active) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['fs', 'list', effectiveRootPath] });
      void queryClient.invalidateQueries({ queryKey: ['git', 'status', activeProjectIdValue] });
      void queryClient.invalidateQueries({ queryKey: ['fs', 'read', effectiveRootPath] });
      void queryClient.invalidateQueries({
        queryKey: ['git', 'fileVersions', activeProjectIdValue],
      });
    }).then((dispose) => {
      if (active) {
        unlisten = dispose;
      } else {
        dispose();
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [activeProjectIdValue, effectiveRootPath, queryClient]);

  // Global Ctrl+P shortcut for fuzzy file finder.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        if (!activeProject) {
          return;
        }
        event.preventDefault();
        setQuickOpenVisible((prev) => !prev);
      } else if (event.key === 'Escape' && quickOpenVisible) {
        event.preventDefault();
        setQuickOpenVisible(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeProject, quickOpenVisible]);

  // Focus quick-open input when modal opens.
  useEffect(() => {
    if (quickOpenVisible) {
      setQuickActiveIndex(0);
      queueMicrotask(() => {
        quickInputRef.current?.focus();
      });
    }
  }, [quickOpenVisible]);

  // Debounce fuzzy search query (short 90ms debounce for responsive typing).
  useEffect(() => {
    if (!quickOpenVisible) {
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(quickQuery);
      setQuickActiveIndex(0);
    }, 90);
    return () => {
      window.clearTimeout(timer);
    };
  }, [quickOpenVisible, quickQuery]);

  const searchQuery = useQuery<SearchHit[]>({
    queryKey: ['fs', 'search', effectiveRootPath, debouncedQuery],
    queryFn: () => fsSearchFiles(effectiveRootPath, debouncedQuery, 30),
    enabled: quickOpenVisible && effectiveRootPath.length > 0,
  });

  const searchHits = searchQuery.data ?? [];

  const handleSelectChange = (change: FileChange) => {
    setSelectedPath(change.path);
    setViewerMode('diff');
  };

  const handleSelectFile = (path: string) => {
    setSelectedPath(path);
    setViewerMode('file');
  };

  const handlePickSearchHit = (hit: SearchHit) => {
    setSelectedPath(hit.path);
    setViewerMode('file');
    setQuickOpenVisible(false);
    setQuickQuery('');
    setDebouncedQuery('');
  };

  const handleQuickInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setQuickActiveIndex((idx) => (searchHits.length > 0 ? (idx + 1) % searchHits.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setQuickActiveIndex((idx) =>
        searchHits.length > 0 ? (idx - 1 + searchHits.length) % searchHits.length : 0,
      );
    } else if (event.key === 'Enter' && searchHits.length > 0) {
      event.preventDefault();
      const target = searchHits[quickActiveIndex] ?? searchHits[0];
      if (target) {
        handlePickSearchHit(target);
      }
    }
  };

  if (!activeProject) {
    return (
      <div
        data-testid="explorer-empty-project"
        className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center"
      >
        <FolderGit2 className="h-9 w-9 text-slate-600" aria-hidden="true" />
        <h1 className="text-base font-semibold text-slate-200">{t('nav.explorer')}</h1>
        <p className="max-w-md text-xs text-slate-400">{t('explorer.noActiveProject')}</p>
      </div>
    );
  }

  return (
    <div data-testid="explorer-view" className="flex h-full min-h-0 flex-col bg-slate-950">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/70 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold tracking-tight text-slate-100">
            {t('nav.explorer')}
          </h1>

          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label={t('explorer.modeLabel')}
            className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'changes'}
              onClick={() => setMode('changes')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'changes'
                  ? 'bg-indigo-500/20 text-indigo-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('explorer.mode.changes')}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-300">
                {changes.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === 'map'}
              onClick={() => setMode('map')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'map'
                  ? 'bg-indigo-500/20 text-indigo-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('explorer.mode.map')}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === 'tree'}
              onClick={() => setMode('tree')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'tree'
                  ? 'bg-indigo-500/20 text-indigo-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <FolderTree className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('explorer.mode.tree')}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Worktree selector */}
          <div className="flex items-center gap-1.5">
            <GitBranch className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <select
              aria-label={t('explorer.worktreeLabel')}
              value={effectiveRootPath}
              onChange={(event) => {
                setSelectedWorktreePath(event.target.value);
                setSelectedPath(null);
              }}
              className="max-w-56 rounded-md border border-slate-700/80 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              {worktrees.length === 0 ? (
                <option value={activeProject.rootPath}>{activeProject.name}</option>
              ) : (
                worktrees.map((wt) => (
                  <option key={wt.path} value={wt.path}>
                    {wt.branch ?? wt.headSha?.slice(0, 7) ?? wt.path}
                    {wt.isMain ? ` (${t('explorer.mainWorktree')})` : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Quick Open trigger */}
          <button
            type="button"
            onClick={() => setQuickOpenVisible(true)}
            className="inline-flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 transition hover:border-indigo-500/50 hover:text-slate-100"
          >
            <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>{t('explorer.quickOpen')}</span>
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              Ctrl+P
            </kbd>
          </button>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Navigation Panel */}
        <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-slate-800 bg-slate-950/90">
          {mode === 'changes' && (
            <ChangesMode
              changes={changes}
              selectedPath={selectedPath}
              onSelect={handleSelectChange}
              loading={gitStatusQuery.isLoading}
            />
          )}
          {mode === 'map' && (
            <MapMode
              files={files}
              changesByPath={changesByPath}
              selectedPath={selectedPath}
              onSelectFile={handleSelectFile}
              loading={filesQuery.isLoading}
            />
          )}
          {mode === 'tree' && (
            <TreeMode
              files={files}
              changesByPath={changesByPath}
              selectedPath={selectedPath}
              onSelectFile={handleSelectFile}
              loading={filesQuery.isLoading}
            />
          )}
        </aside>

        {/* Right Read-Only Inspector Panel */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
          {selectedPath ? (
            <>
              {selectedChange && (
                <div className="flex items-center gap-1 border-b border-slate-800 bg-slate-900/40 px-3 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewerMode('diff')}
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-medium transition ${
                      viewerMode === 'diff'
                        ? 'bg-indigo-500/20 text-indigo-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('explorer.viewDiff')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewerMode('file')}
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-medium transition ${
                      viewerMode === 'file'
                        ? 'bg-indigo-500/20 text-indigo-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('explorer.viewFile')}
                  </button>
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-hidden">
                {effectiveViewerMode === 'diff' ? (
                  <DiffViewer
                    path={selectedPath}
                    rootPath={effectiveRootPath}
                    head={fileVersionsQuery.data?.head ?? null}
                    working={fileVersionsQuery.data?.working ?? null}
                    kind={selectedChange?.kind}
                    loading={fileVersionsQuery.isLoading}
                    error={
                      fileVersionsQuery.error instanceof Error
                        ? fileVersionsQuery.error.message
                        : null
                    }
                  />
                ) : (
                  <FileViewer
                    path={selectedPath}
                    rootPath={effectiveRootPath}
                    file={readFileQuery.data ?? null}
                    loading={readFileQuery.isLoading}
                    error={
                      readFileQuery.error instanceof Error ? readFileQuery.error.message : null
                    }
                  />
                )}
              </div>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-slate-400">
              <FileCode2 className="h-8 w-8 text-slate-600" aria-hidden="true" />
              <p className="text-xs">{t('explorer.emptySelection')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Ctrl+P Fuzzy File Quick-Open Modal */}
      {quickOpenVisible && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-20">
          <button
            type="button"
            aria-label={t('settings.close')}
            onClick={() => setQuickOpenVisible(false)}
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('explorer.quickOpenTitle')}
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-slate-800 px-3">
              <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                ref={quickInputRef}
                type="text"
                data-testid="quick-open-input"
                value={quickQuery}
                onChange={(event) => setQuickQuery(event.target.value)}
                onKeyDown={handleQuickInputKeyDown}
                placeholder={t('explorer.quickOpenPlaceholder')}
                className="h-11 w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                aria-label={t('settings.close')}
                onClick={() => setQuickOpenVisible(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2">
              {searchQuery.isLoading ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  {t('explorer.searching')}
                </div>
              ) : searchHits.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  {t('explorer.noSearchHits')}
                </div>
              ) : (
                searchHits.map((hit, index) => (
                  <button
                    key={hit.path}
                    type="button"
                    data-testid={`quick-open-hit-${hit.path}`}
                    onClick={() => handlePickSearchHit(hit)}
                    onMouseEnter={() => setQuickActiveIndex(index)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition ${
                      index === quickActiveIndex
                        ? 'bg-indigo-500/20 text-indigo-100'
                        : 'text-slate-200 hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="truncate font-mono">{hit.path}</span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                      {hit.name}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ExplorerView;

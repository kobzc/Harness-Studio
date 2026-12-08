import type { FileChange, Project } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { type FileEntry, fsListFiles } from '../../lib/fs';
import { useUiStore } from '../../store/ui';

/**
 * Queries shared by the Explorer side bar, the file/diff tabs and the palette. The watcher
 * (`useProjectWatcher`) invalidates these keys on `fs://changed`.
 */

export const filesKey = (rootPath: string) => ['fs', 'list', rootPath] as const;
export const gitStatusKey = (projectId: string) => ['git', 'status', projectId] as const;
export const fileVersionsKey = (projectId: string, path: string) =>
  ['git', 'fileVersions', projectId, path] as const;

/** `fs_list_files` of the active project root (D-03: the Explorer list comes from here). */
export function useProjectFiles(project: Project | null) {
  const rootPath = project?.rootPath ?? '';
  return useQuery<FileEntry[]>({
    queryKey: filesKey(rootPath),
    queryFn: () => fsListFiles(rootPath),
    enabled: rootPath.length > 0,
  });
}

/**
 * `git.status` of the active project. `null` = the folder is not a Git repository
 * (E_NOT_A_GIT_REPO): a stable answer for a plain folder (D-02), not a failure, so it is neither
 * retried nor shown as an error (M4).
 */
export function useGitChanges(project: Project | null) {
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const projectId = project?.id ?? '';
  return useQuery<FileChange[] | null>({
    queryKey: gitStatusKey(projectId),
    queryFn: async () => {
      try {
        return await coreCall('git.status', { projectId });
      } catch (error) {
        if (coreErrorInfo(error).code === 'E_NOT_A_GIT_REPO') {
          return null;
        }
        throw error;
      }
    },
    enabled: isCoreReady && projectId.length > 0,
  });
}

export function useFileVersions(project: Project | null, path: string) {
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const projectId = project?.id ?? '';
  return useQuery<{ head: string | null; working: string | null }>({
    queryKey: fileVersionsKey(projectId, path),
    queryFn: () => coreCall('git.fileVersions', { projectId, path }),
    enabled: isCoreReady && projectId.length > 0 && path.length > 0,
  });
}

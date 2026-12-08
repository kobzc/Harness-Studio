import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { fsWatchProject, subscribeFsChanged } from '../lib/fs';
import { useActiveProject } from '../lib/projects';
import { diskChanged } from '../store/editorBuffers';

/**
 * Watches the active project root (Rust `notify` watcher) for the whole workspace, not just the
 * Explorer: `fs://changed` refreshes the file list, Git status and diffs, and lets open editor
 * buffers reload (clean) or flag the change (dirty).
 */
export function useProjectWatcher(): void {
  const queryClient = useQueryClient();
  const project = useActiveProject();
  const rootPath = project?.rootPath ?? null;
  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!rootPath || !projectId) {
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;

    void fsWatchProject(rootPath).catch(() => {});
    void subscribeFsChanged((event) => {
      if (!active || event.rootPath !== rootPath) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['fs', 'list', rootPath] });
      void queryClient.invalidateQueries({ queryKey: ['git', 'status', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['git', 'fileVersions', projectId] });
      void diskChanged(rootPath, event.changedPaths);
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
  }, [projectId, rootPath, queryClient]);
}

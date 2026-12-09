import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  fsWatchProject,
  subscribeFsChanged,
  subscribeFsWatchDisconnected,
  toFsError,
} from '../lib/fs';
import { useActiveProject } from '../lib/projects';
import { diskChanged } from '../store/editorBuffers';
import { useUiStore } from '../store/ui';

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
  const isCoreReady = useUiStore((state) => state.coreStatus.state === 'ready');

  useEffect(() => {
    if (!isCoreReady) {
      return;
    }
    if (!rootPath || !projectId) {
      void fsWatchProject(null, null).catch(() => {});
      return;
    }
    let active = true;
    let pending = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const disposers: Array<() => void> = [];
    const keepListener = (dispose: () => void) => {
      if (active) {
        disposers.push(dispose);
      } else {
        dispose();
      }
    };
    const isCurrentProject = () => {
      const state = useUiStore.getState();
      return active && state.coreStatus.state === 'ready' && state.activeProjectId === projectId;
    };
    const scheduleRetry = () => {
      clearTimeout(retry);
      if (isCurrentProject()) {
        retry = setTimeout(watch, 1000);
      }
    };
    const watch = () => {
      if (!isCurrentProject()) {
        return;
      }
      if (pending) {
        scheduleRetry();
        return;
      }
      pending = true;
      void fsWatchProject(rootPath, projectId)
        .catch((error) => {
          if (toFsError(error).code === 'E_CORE_UNAVAILABLE') {
            scheduleRetry();
          }
        })
        .finally(() => {
          pending = false;
        });
    };

    void Promise.all([
      subscribeFsChanged((event) => {
        if (!active || event.rootPath !== rootPath) {
          return;
        }
        void queryClient.invalidateQueries({ queryKey: ['fs', 'list', rootPath] });
        void queryClient.invalidateQueries({ queryKey: ['git', 'status', projectId] });
        void queryClient.invalidateQueries({ queryKey: ['git', 'fileVersions', projectId] });
        void diskChanged(rootPath, event.changedPaths);
      }).then(keepListener),
      subscribeFsWatchDisconnected((id) => {
        if (id === projectId) {
          scheduleRetry();
        }
      }).then(keepListener),
    ])
      .then(watch)
      .catch(() => {});

    return () => {
      active = false;
      clearTimeout(retry);
      for (const dispose of disposers) {
        dispose();
      }
    };
  }, [isCoreReady, projectId, rootPath, queryClient]);
}

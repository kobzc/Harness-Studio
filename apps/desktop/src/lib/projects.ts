import type { Project } from '@hs/protocol';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Formatters } from '../i18n';
import { useLayoutStore } from '../store/layout';
import { type ProjectActionError, useUiStore } from '../store/ui';
import { coreCall, coreErrorInfo } from './core';
import { pickFolder } from './native';

/**
 * Project queries and actions shared by the Welcome screen, the footer switcher and the
 * command palette. Every `projects.*` query lives under the `['projects']` key prefix, so one
 * invalidation refreshes them all.
 */

export const PROJECTS_KEY = ['projects'] as const;
export const RECENT_PROJECTS_KEY = ['projects', 'recent'] as const;

/** Registered projects (same cache entry the Explorer and the footer read). */
export function useProjectsList(): Project[] {
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery<Project[]>({
    queryKey: PROJECTS_KEY,
    queryFn: () => coreCall('projects.list', {}),
    enabled: isCoreReady,
    initialData: [],
  }).data;
}

/** The active project (from `projects.list`), or `null` when none is open or it is not listed. */
export function useActiveProject(): Project | null {
  const projects = useProjectsList();
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  return useMemo(
    () => projects.find((project) => project.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
}

/** Up to 10 projects by last-opened time, as `projects.recent` returns them. */
export function useRecentProjects(enabled = true): Project[] {
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  return (
    useQuery<Project[]>({
      queryKey: RECENT_PROJECTS_KEY,
      queryFn: () => coreCall('projects.recent', {}),
      enabled: isCoreReady && enabled,
    }).data ?? []
  );
}

const RELATIVE_STEPS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 30],
  ['month', 12],
  ['year', Number.POSITIVE_INFINITY],
];

/** "2 days ago" style text for an ISO timestamp, or `null` when there is none/it is invalid. */
export function relativeTime(
  iso: string | null | undefined,
  fmt: Formatters,
  now: number = Date.now(),
): string | null {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(time)) {
    return null;
  }
  let value = (time - now) / 1000;
  for (const [unit, size] of RELATIVE_STEPS) {
    if (Math.abs(value) < size) {
      return fmt.relative(Math.round(value), unit);
    }
    value /= size;
  }
  return null;
}

function normalizePath(path: string): string {
  return path
    .replace(/[\\/]+$/, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

function toActionError(error: unknown, fallbackPath?: string): ProjectActionError {
  const info = coreErrorInfo(error);
  return { code: info.code, path: info.path ?? fallbackPath, detail: info.message };
}

let folderDialogOpen = false;
let openSequence = 0;

export function projectSelectionGeneration(): number {
  return openSequence;
}

async function listProjects(qc: QueryClient): Promise<Project[]> {
  return qc.fetchQuery({
    queryKey: PROJECTS_KEY,
    queryFn: () => coreCall('projects.list', {}),
    staleTime: 0,
  });
}

async function existingProjectId(
  qc: QueryClient,
  info: ReturnType<typeof coreErrorInfo>,
  pickedPath: string,
): Promise<string | null> {
  const fromData = info.data?.project;
  if (typeof fromData === 'object' && fromData !== null && 'id' in fromData) {
    const id = (fromData as { id: unknown }).id;
    if (typeof id === 'string') {
      return id;
    }
  }
  // The Tauri proxy flattens RPC errors to text, so the existing project is found by path.
  const wanted = normalizePath(info.path ?? pickedPath);
  const projects = await listProjects(qc);
  return projects.find((project) => normalizePath(project.rootPath) === wanted)?.id ?? null;
}

export interface ProjectActions {
  /** Native folder dialog → `projects.add` → `projects.open`. Resolves `true` when a project opened. */
  openFolder: () => Promise<boolean>;
  /** `projects.open`; the UI's active project changes only after it resolves. */
  openProject: (id: string) => Promise<boolean>;
  /** Hides the project from recents (`projects.clearRecent`); never deletes the registration. */
  removeFromRecents: (id: string) => Promise<boolean>;
}

export function useProjectActions(): ProjectActions {
  const qc = useQueryClient();
  return useMemo(() => {
    const fail = (error: unknown, fallbackPath?: string) => {
      useUiStore.getState().setProjectError(toActionError(error, fallbackPath));
      // The error must be visible: with a project open it lives in the switcher popover.
      if (useUiStore.getState().activeProjectId) {
        useUiStore.getState().setProjectSwitcherOpen(true);
      }
      return false;
    };

    const openProject = async (
      id: string,
      fallbackPath?: string,
      sequence = ++openSequence,
    ): Promise<boolean> => {
      useUiStore.getState().setProjectError(null);
      try {
        await coreCall('projects.open', { id });
      } catch (error) {
        return sequence === openSequence ? fail(error, fallbackPath) : false;
      }
      if (sequence !== openSequence) {
        return false;
      }
      await qc.invalidateQueries({ queryKey: PROJECTS_KEY });
      if (sequence !== openSequence) {
        return false;
      }
      const ui = useUiStore.getState();
      ui.setProjectError(null);
      ui.setProjectSwitcherOpen(false);
      if (ui.activeProjectId === id) {
        useLayoutStore.getState().showSidebar('explorer');
      } else {
        // Applied by useLayoutPersistence once the project's own layout has loaded.
        ui.setRevealExplorerFor(id);
        ui.setActiveProjectId(id);
      }
      return true;
    };

    const openFolder = async (): Promise<boolean> => {
      if (folderDialogOpen) {
        return false;
      }
      folderDialogOpen = true;
      const beforeDialog = openSequence;
      useUiStore.getState().setProjectError(null);
      try {
        let picked: string | null;
        try {
          picked = await pickFolder();
        } catch (error) {
          return beforeDialog === openSequence ? fail(error) : false;
        }
        if (!picked || beforeDialog !== openSequence) {
          return false;
        }
        const sequence = ++openSequence;
        try {
          const project = await coreCall('projects.add', { rootPath: picked });
          return sequence === openSequence
            ? await openProject(project.id, picked, sequence)
            : false;
        } catch (error) {
          if (sequence !== openSequence) {
            return false;
          }
          const info = coreErrorInfo(error);
          if (info.code === 'E_ALREADY_REGISTERED') {
            const id = await existingProjectId(qc, info, picked).catch(() => null);
            if (sequence !== openSequence) {
              return false;
            }
            if (id) {
              return await openProject(id, picked, sequence);
            }
          }
          return fail(error, picked);
        }
      } finally {
        folderDialogOpen = false;
      }
    };

    const removeFromRecents = async (id: string): Promise<boolean> => {
      const activeId = useUiStore.getState().activeProjectId;
      const sequence = activeId === id || activeId === null ? ++openSequence : openSequence;
      useUiStore.getState().setProjectError(null);
      try {
        await coreCall('projects.clearRecent', { id });
      } catch (error) {
        return sequence === openSequence ? fail(error) : false;
      }
      await qc.invalidateQueries({ queryKey: PROJECTS_KEY });
      const ui = useUiStore.getState();
      if (sequence === openSequence && ui.activeProjectId === id) {
        // The core cleared the persisted selection too.
        ui.setActiveProjectId(null);
      }
      return true;
    };

    return { openFolder, openProject: (id) => openProject(id), removeFromRecents };
  }, [qc]);
}

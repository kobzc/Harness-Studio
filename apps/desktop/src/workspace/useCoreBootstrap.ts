import { GeminiDockSettingsSchema } from '@hs/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isLocale } from '../i18n';
import { applyQuotaUpdate } from '../indicators/useQuota';
import {
  coreCall,
  getCoreStatus,
  subscribeCoreNotification,
  subscribeCoreStatus,
} from '../lib/core';
import { PROJECTS_KEY, projectSelectionGeneration } from '../lib/projects';
import { isQuotaOrbMode, useUiStore } from '../store/ui';
import { DEFAULT_THEME, isThemeMode, isThemeName } from '../theme/theme';

/**
 * Follows the core status/notification events and hydrates the global preferences once the
 * core is ready. Returns `true` after the preferences were read (layout loading waits for it,
 * so the first layout loaded is the active project's).
 */
export function useCoreBootstrap(): boolean {
  const qc = useQueryClient();
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const { setCoreStatus } = useUiStore.getState();
    let active = true;
    let unlistenStatus: (() => void) | undefined;
    let unlistenNotification: (() => void) | undefined;

    // Subscribe FIRST, then read the status: a `ready` emitted between a concurrent read and the
    // listener registration would otherwise be lost and the UI would stay on "Iniciando" (I2).
    // An event received after the read was issued is newer than (or equal to) its snapshot, so
    // the snapshot only applies when no event arrived meanwhile.
    let statusEvents = 0;
    void subscribeCoreStatus((status) => {
      statusEvents += 1;
      if (active) {
        setCoreStatus(status);
      }
    })
      .then((unlisten) => {
        if (active) {
          unlistenStatus = unlisten;
        } else {
          unlisten();
        }
      })
      .catch(() => undefined)
      .then(() => {
        if (!active) {
          return;
        }
        const eventsBeforeRead = statusEvents;
        return getCoreStatus().then((status) => {
          if (active && statusEvents === eventsBeforeRead) {
            setCoreStatus(status);
          }
        });
      })
      .catch(() => undefined);

    void subscribeCoreNotification((notification) => {
      if (!active) {
        return;
      }
      if (notification.method === 'quota.updated') {
        applyQuotaUpdate(qc, notification.params);
        void qc.invalidateQueries({ queryKey: ['dispatch'] });
      } else if (notification.method === 'policy.updated') {
        void qc.invalidateQueries({ queryKey: ['routing'] });
        void qc.invalidateQueries({ queryKey: ['dispatch', notification.params.projectId] });
      } else if (notification.method === 'storage.pressure') {
        qc.setQueryData(['storage', 'pressure'], notification.params);
      } else if (notification.method === 'run.event' && notification.params.projectId) {
        const { projectId } = notification.params;
        void qc.invalidateQueries({ queryKey: ['fixture-runs', projectId] });
        if (notification.params.type !== 'run.progress') {
          void qc.invalidateQueries({ queryKey: ['tasks', projectId] });
          if (notification.params.taskId)
            void qc.invalidateQueries({
              queryKey: ['task-plan', projectId, notification.params.taskId],
            });
          void qc.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
        }
      } else if (notification.method === 'projects.removed') {
        void qc.invalidateQueries({ queryKey: PROJECTS_KEY });
      } else if (notification.method === 'core.status') {
        statusEvents += 1;
        setCoreStatus(notification.params);
      }
    }).then((unlisten) => {
      if (active) {
        unlistenNotification = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      active = false;
      unlistenStatus?.();
      unlistenNotification?.();
    };
  }, [qc]);

  useEffect(() => {
    if (!isCoreReady) {
      return;
    }
    void qc.invalidateQueries({ queryKey: ['fixture-runs'] });
    void qc.invalidateQueries({ queryKey: ['sessions'] });
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    void qc.invalidateQueries({ queryKey: ['verify-latest'] });
    let cancelled = false;
    const generation = projectSelectionGeneration();
    const previousProject = useUiStore.getState().activeProjectId;
    const canRestoreProject = () =>
      !cancelled &&
      useUiStore.getState().coreStatus.state === 'ready' &&
      generation === projectSelectionGeneration() &&
      previousProject === useUiStore.getState().activeProjectId;
    void Promise.allSettled([
      coreCall('settings.get', { key: 'theme' }),
      coreCall('settings.get', { key: 'theme_name' }),
      coreCall('settings.get', { key: 'locale' }),
      coreCall('settings.get', { key: 'active_project_id' }),
      coreCall('settings.get', { key: 'gemini_dock' }),
      coreCall('settings.get', { key: 'quota_orb_mode' }),
    ]).then(async ([themeRes, themeNameRes, localeRes, projectRes, dockRes, orbModeRes]) => {
      const savedProjectId =
        projectRes.status === 'fulfilled' && typeof projectRes.value === 'string'
          ? projectRes.value
          : null;
      // A persisted project that is no longer registered is cleared (Welcome is shown). When
      // the list cannot be read, the id is kept: an outage must not forget the project.
      let staleProjectId = false;
      if (savedProjectId !== null && canRestoreProject()) {
        try {
          const projects = await coreCall('projects.list', {});
          staleProjectId = !projects.some((project) => project.id === savedProjectId);
          if (staleProjectId && canRestoreProject()) {
            await coreCall('settings.set', { key: 'active_project_id', value: null }).catch(
              () => undefined,
            );
          }
        } catch {
          staleProjectId = false;
        }
      }
      if (cancelled) {
        return;
      }
      const ui = useUiStore.getState();
      // The core is the source of truth. A key it never stored (fresh data dir) means the
      // default, not the localStorage mirror: WebView storage outlives HARNESS_STUDIO_DATA_DIR,
      // so the mirror may carry another install's choice (QA-F). A failed read keeps the mirror.
      if (themeRes.status === 'fulfilled') {
        if (isThemeMode(themeRes.value)) {
          ui.setTheme(themeRes.value);
        } else if (themeRes.value === null || themeRes.value === undefined) {
          ui.setTheme(DEFAULT_THEME.mode);
        }
      }
      if (themeNameRes.status === 'fulfilled') {
        if (isThemeName(themeNameRes.value)) {
          ui.setThemeName(themeNameRes.value);
        } else if (themeNameRes.value === null || themeNameRes.value === undefined) {
          ui.setThemeName(DEFAULT_THEME.name);
        }
      }
      if (localeRes.status === 'fulfilled' && isLocale(localeRes.value)) {
        ui.setLocale(localeRes.value);
      }
      if (savedProjectId !== null && !staleProjectId && canRestoreProject()) {
        ui.setActiveProjectId(savedProjectId);
      }
      if (dockRes.status === 'fulfilled' && dockRes.value !== null && dockRes.value !== undefined) {
        const parsed = GeminiDockSettingsSchema.safeParse(dockRes.value);
        if (parsed.success) {
          ui.setGeminiDock(parsed.data);
        }
      }
      if (orbModeRes.status === 'fulfilled' && isQuotaOrbMode(orbModeRes.value)) {
        ui.setQuotaOrbMode(orbModeRes.value);
      }
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [isCoreReady, qc]);

  return hydrated;
}

import { GeminiDockSettingsSchema } from '@hs/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isLocale } from '../i18n';
import {
  coreCall,
  getCoreStatus,
  subscribeCoreNotification,
  subscribeCoreStatus,
} from '../lib/core';
import { useUiStore } from '../store/ui';
import { isThemeMode, isThemeName } from '../theme/theme';

/**
 * Follows the core status/notification events and hydrates the global preferences once the
 * core is ready. Returns `true` after the preferences were read (layout loading waits for it,
 * so the first layout loaded is the active project's).
 *
 * TODO(Task 10): emit `perf.mark first-useful-data` once per process, after the first observed
 * quota is displayed — never from an empty list (D-05). The removed Overview used to emit it.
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

    void getCoreStatus().then((status) => {
      if (active) {
        setCoreStatus(status);
      }
    });

    void subscribeCoreStatus((status) => {
      if (active) {
        setCoreStatus(status);
      }
    }).then((unlisten) => {
      if (active) {
        unlistenStatus = unlisten;
      } else {
        unlisten();
      }
    });

    void subscribeCoreNotification((notification) => {
      if (!active) {
        return;
      }
      if (notification.method === 'quota.updated') {
        void qc.invalidateQueries({ queryKey: ['quota'] });
      } else if (notification.method === 'policy.updated') {
        void qc.invalidateQueries({ queryKey: ['routing'] });
      } else if (notification.method === 'core.status') {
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
    let cancelled = false;
    void Promise.allSettled([
      coreCall('settings.get', { key: 'theme' }),
      coreCall('settings.get', { key: 'theme_name' }),
      coreCall('settings.get', { key: 'locale' }),
      coreCall('settings.get', { key: 'active_project_id' }),
      coreCall('settings.get', { key: 'gemini_dock' }),
    ]).then(([themeRes, themeNameRes, localeRes, projectRes, dockRes]) => {
      if (cancelled) {
        return;
      }
      const ui = useUiStore.getState();
      if (themeRes.status === 'fulfilled' && isThemeMode(themeRes.value)) {
        ui.setTheme(themeRes.value);
      }
      if (themeNameRes.status === 'fulfilled' && isThemeName(themeNameRes.value)) {
        ui.setThemeName(themeNameRes.value);
      }
      if (localeRes.status === 'fulfilled' && isLocale(localeRes.value)) {
        ui.setLocale(localeRes.value);
      }
      if (projectRes.status === 'fulfilled' && typeof projectRes.value === 'string') {
        ui.setActiveProjectId(projectRes.value);
      }
      if (dockRes.status === 'fulfilled' && dockRes.value !== null && dockRes.value !== undefined) {
        const parsed = GeminiDockSettingsSchema.safeParse(dockRes.value);
        if (parsed.success) {
          ui.setGeminiDock(parsed.data);
        }
      }
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [isCoreReady]);

  return hydrated;
}

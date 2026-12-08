import { useEffect, useRef } from 'react';
import { coreCall } from '../lib/core';
import { createLayoutPersistence, type LayoutPersistence, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { registerExitFlush } from './appClose';

/**
 * Loads `layout:<activeProjectId>` (or `layout:_none`) whenever the active project changes
 * and saves layout changes debounced. `enabled` waits for the global preferences; activation
 * re-runs whenever the core becomes ready again, which retries a failed load or save.
 */
export function useLayoutPersistence(enabled: boolean): void {
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const persistence = useRef<LayoutPersistence | null>(null);

  useEffect(() => {
    const instance = createLayoutPersistence({
      load: (key) => coreCall('settings.get', { key }),
      save: (key, value) => coreCall('settings.set', { key, value }),
    });
    persistence.current = instance;
    const flush = () => void instance.flush();
    window.addEventListener('beforeunload', flush);
    // The window close awaits this save before the core is stopped (I1, reviewer Minor 7).
    const unregisterExitFlush = registerExitFlush(() => instance.flush());
    return () => {
      unregisterExitFlush();
      window.removeEventListener('beforeunload', flush);
      instance.dispose();
      persistence.current = null;
    };
  }, []);

  useEffect(() => {
    if (enabled && isCoreReady) {
      void persistence.current?.activate(activeProjectId).then(() => {
        // An explicit open shows the Explorer, after the project's own layout replaced ours.
        const ui = useUiStore.getState();
        if (activeProjectId !== null && ui.revealExplorerFor === activeProjectId) {
          ui.setRevealExplorerFor(null);
          useLayoutStore.getState().showSidebar('explorer');
        }
      });
    }
  }, [enabled, isCoreReady, activeProjectId]);
}

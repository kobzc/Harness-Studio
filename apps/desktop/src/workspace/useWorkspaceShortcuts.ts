import { useEffect } from 'react';
import { useProjectActions } from '../lib/projects';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';

/** True for text inputs, selects and contenteditable elements. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') {
    return true;
  }
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

/**
 * Ctrl+P / Ctrl+K palette (also while typing), Ctrl+B side bar, Ctrl+J Agent Dock,
 * Ctrl+O open a folder, Ctrl+W close the active tab (the Dispatcher tab is not closable).
 */
export function useWorkspaceShortcuts(): void {
  const { openFolder } = useProjectActions();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'k' || key === 'p') {
        event.preventDefault();
        const ui = useUiStore.getState();
        ui.setCommandPaletteOpen(!ui.commandPaletteOpen);
        return;
      }
      if (key === 'o') {
        event.preventDefault();
        void openFolder();
        return;
      }
      if (isTypingTarget(event.target)) {
        return;
      }
      const layout = useLayoutStore.getState();
      if (key === 'b') {
        event.preventDefault();
        layout.toggleSidebar();
      } else if (key === 'j') {
        event.preventDefault();
        layout.toggleDock();
      } else if (key === 'w') {
        event.preventDefault();
        layout.closeActiveTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openFolder]);
}

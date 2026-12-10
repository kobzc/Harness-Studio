import { useEffect, useRef } from 'react';
import { getAppWindowTransport, toggleFullscreen } from '../lib/appWindow';
import { useActiveProject, useProjectActions } from '../lib/projects';
import { bufferKey, saveBuffer } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { requestCloseActiveTab } from './closeTab';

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

/** `Ctrl+S`: saves the active `file` tab (no-op for other tabs or read-only files). */
export function saveActiveFileTab(rootPath: string | null): void {
  const { editor } = useLayoutStore.getState();
  const tab = editor.tabs.find((candidate) => candidate.id === editor.activeTabId);
  if (tab?.kind === 'file' && tab.path && rootPath) {
    void saveBuffer(bufferKey(rootPath, tab.path));
  }
}

/**
 * Ctrl+K palette and Ctrl+P "Ir para arquivo…" (also while typing), Ctrl+S save the active file
 * (also inside the editor), Ctrl+B side bar, Ctrl+J bottom panel while the Dispatcher lives there
 * (otherwise the Agent Dock), Ctrl+O open a folder, Ctrl+W close
 * the active tab (the Dispatcher tab is not closable; unsaved edits ask first).
 */
export function useWorkspaceShortcuts(): void {
  const { openFolder } = useProjectActions();
  const project = useActiveProject();
  const projectRef = useRef(project);
  projectRef.current = project;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'F11' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        getAppWindowTransport()
      ) {
        event.preventDefault();
        if (!event.repeat) {
          void toggleFullscreen();
        }
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'k' || key === 'p') {
        event.preventDefault();
        const ui = useUiStore.getState();
        const mode = key === 'p' ? 'files' : 'commands';
        const isOpenInMode = ui.commandPaletteOpen && ui.commandPaletteMode === mode;
        ui.setCommandPaletteOpen(!isOpenInMode, mode);
        return;
      }
      const projectId = useUiStore.getState().activeProjectId;
      const ownsLayout = useLayoutStore.getState().layoutProjectId === projectId;
      const rootPath = projectRef.current?.id === projectId ? projectRef.current.rootPath : null;
      if (key === 's') {
        event.preventDefault();
        if (ownsLayout) {
          saveActiveFileTab(rootPath);
        }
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
        if (layout.dispatcherLocation === 'panel') {
          layout.togglePanel();
        } else {
          layout.toggleDock();
        }
      } else if (key === 'w') {
        event.preventDefault();
        if (ownsLayout) {
          requestCloseActiveTab(rootPath);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openFolder]);
}

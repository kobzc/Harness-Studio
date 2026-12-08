import {
  bufferKey,
  dropBuffer,
  isDirty,
  saveBuffer,
  useEditorBuffers,
} from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';

/**
 * Closes a tab, unless it is a `file` tab with unsaved edits: then it becomes the active tab and
 * the "Salvar / Descartar / Cancelar" confirmation opens (ADR-0017 §7). A closed file tab drops
 * its buffer. `rootPath` is the active project's root (buffers are keyed by root + path).
 */
export function requestCloseTab(tabId: string, rootPath: string | null): void {
  const layout = useLayoutStore.getState();
  const tab = layout.editor.tabs.find((candidate) => candidate.id === tabId);
  if (!tab) {
    return;
  }
  if (tab.kind !== 'file' || !tab.path || !rootPath) {
    layout.closeTab(tabId);
    return;
  }
  const key = bufferKey(rootPath, tab.path);
  if (isDirty(useEditorBuffers.getState().buffers[key])) {
    layout.activateTab(tabId);
    useEditorBuffers.getState().setPendingClose({ tabId, key });
    return;
  }
  layout.closeTab(tabId);
  dropBuffer(key);
}

export function requestCloseActiveTab(rootPath: string | null): void {
  const { activeTabId } = useLayoutStore.getState().editor;
  if (activeTabId) {
    requestCloseTab(activeTabId, rootPath);
  }
}

export type CloseChoice = 'save' | 'discard' | 'cancel';

/** Answers the pending confirmation. "Salvar" closes only if the save succeeded. */
export async function resolvePendingClose(choice: CloseChoice): Promise<void> {
  const store = useEditorBuffers.getState();
  const pending = store.pendingClose;
  if (!pending) {
    return;
  }
  store.setPendingClose(null);
  if (choice === 'cancel') {
    return;
  }
  if (choice === 'save' && (await saveBuffer(pending.key)) !== 'saved') {
    // A conflict or failure stays visible in the tab, which keeps its edits.
    return;
  }
  useLayoutStore.getState().closeTab(pending.tabId);
  dropBuffer(pending.key);
}

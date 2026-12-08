import {
  bufferKey,
  dropBuffer,
  isDirty,
  saveBuffer,
  useEditorBuffers,
} from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';

/**
 * Closes a tab, unless it is a `file` tab with unsaved edits: then it becomes the active tab and
 * the "Salvar / Descartar / Cancelar" confirmation opens (ADR-0017 §7). A closed file tab drops
 * its buffer. `rootPath` is the active project's root (buffers are keyed by root + path).
 */
export function requestCloseTab(tabId: string, rootPath: string | null): void {
  const layout = useLayoutStore.getState();
  const store = useEditorBuffers.getState();
  const projectId = useUiStore.getState().activeProjectId;
  if (layout.layoutProjectId !== projectId || store.appClose || store.pendingClose?.saving) {
    return;
  }
  const tab = layout.editor.tabs.find((candidate) => candidate.id === tabId);
  if (!tab) {
    return;
  }
  if (tab.kind !== 'file' || !tab.path || !rootPath) {
    layout.closeTab(tabId);
    return;
  }
  const key = bufferKey(rootPath, tab.path);
  const buffer = store.buffers[key];
  if (isDirty(buffer) || buffer?.saving) {
    layout.activateTab(tabId);
    store.setPendingClose({ tabId, key, projectId, saving: false });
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
  if (choice === 'cancel') {
    store.setPendingClose(null);
    return;
  }
  if (pending.saving || store.buffers[pending.key]?.saving || store.appClose) {
    return;
  }
  const layout = useLayoutStore.getState();
  const tab = layout.editor.tabs.find((candidate) => candidate.id === pending.tabId);
  if (
    !tab ||
    pending.projectId !== useUiStore.getState().activeProjectId ||
    layout.layoutProjectId !== pending.projectId
  ) {
    store.setPendingClose(null);
    return;
  }
  if (choice === 'save') {
    const attempt = { ...pending, saving: true };
    store.setPendingClose(attempt);
    const result = await saveBuffer(pending.key);
    const current = useEditorBuffers.getState();
    if (current.pendingClose !== attempt) {
      return;
    }
    current.setPendingClose(null);
    const currentLayout = useLayoutStore.getState();
    if (
      result !== 'saved' ||
      current.appClose ||
      isDirty(current.buffers[pending.key]) ||
      useUiStore.getState().activeProjectId !== pending.projectId ||
      !currentLayout.editor.tabs.includes(tab)
    ) {
      return;
    }
  } else {
    store.setPendingClose(null);
  }
  layout.closeTab(pending.tabId);
  dropBuffer(pending.key);
}

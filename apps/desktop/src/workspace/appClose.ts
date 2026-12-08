import { getAppWindowTransport } from '../lib/appWindow';
import { type FileBuffer, isDirty, saveBuffer, useEditorBuffers } from '../store/editorBuffers';

/**
 * App close (I1, spec ED-03, ADR-0017 §7). Buffers live only in memory, so closing the window
 * with unsaved edits asks "Salvar / Descartar / Cancelar" first; a clean close still waits for
 * the pending layout save, so the core is not stopped before the last layout change is stored.
 */

/** Longest wait for the exit flushes: a dead or stuck core must not keep the window open. */
export const EXIT_FLUSH_TIMEOUT_MS = 3000;

const exitFlushers = new Set<() => Promise<void>>();

/** Registers work to await before the window is destroyed (e.g. the layout save). */
export function registerExitFlush(flush: () => Promise<void>): () => void {
  exitFlushers.add(flush);
  return () => {
    exitFlushers.delete(flush);
  };
}

/** Runs every registered flush, bounded by `EXIT_FLUSH_TIMEOUT_MS`; never rejects. */
export async function flushBeforeExit(timeoutMs: number = EXIT_FLUSH_TIMEOUT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  const all = Promise.allSettled([...exitFlushers].map((flush) => flush())).then(() => undefined);
  await Promise.race([all, timeout]);
  clearTimeout(timer);
}

/** Every dirty buffer, across all project roots (not only the active project). */
export function dirtyBuffers(): Array<{ key: string; buffer: FileBuffer }> {
  return Object.entries(useEditorBuffers.getState().buffers)
    .filter(([, buffer]) => isDirty(buffer))
    .map(([key, buffer]) => ({ key, buffer }));
}

/** `onCloseRequested` handler: keeps the window open while anything is unsaved. */
export async function handleCloseRequested(event: { preventDefault(): void }): Promise<void> {
  const store = useEditorBuffers.getState();
  if (store.appClose !== null || dirtyBuffers().length > 0) {
    event.preventDefault();
    if (store.appClose === null) {
      store.setAppClose({ saveFailed: false, saving: false });
    }
    return;
  }
  await flushBeforeExit();
}

async function exitNow(): Promise<void> {
  await flushBeforeExit();
  const transport = getAppWindowTransport();
  useEditorBuffers.getState().setAppClose(null);
  await transport?.destroy();
}

export type AppCloseChoice = 'save' | 'discard' | 'cancel';

/** Answers the app-close confirmation. "Salvar" saves every dirty buffer; any failure aborts. */
export async function resolveAppClose(choice: AppCloseChoice): Promise<void> {
  const store = useEditorBuffers.getState();
  const pending = store.appClose;
  if (!pending || pending.saving) {
    return;
  }
  if (choice === 'cancel') {
    store.setAppClose(null);
    return;
  }
  if (choice === 'save') {
    store.setAppClose({ saveFailed: false, saving: true });
    const outcomes = await Promise.all(dirtyBuffers().map(({ key }) => saveBuffer(key)));
    if (outcomes.some((outcome) => outcome !== 'saved') || dirtyBuffers().length > 0) {
      // A conflict or write error stays visible in its tab, which keeps its edits.
      useEditorBuffers.getState().setAppClose({ saveFailed: true, saving: false });
      return;
    }
  }
  await exitNow();
}

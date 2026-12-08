import { ConfirmDialog } from '../components/ConfirmDialog';
import { useT } from '../i18n';
import { useEditorBuffers } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { resolvePendingClose } from './closeTab';

/** "Salvar / Descartar / Cancelar" before closing a tab with unsaved edits. */
export function CloseDirtyTabDialog() {
  const { t } = useT();
  const projectId = useUiStore((s) => s.activeProjectId);
  const pending = useEditorBuffers((s) => (s.appClose ? null : s.pendingClose));
  const writing = useEditorBuffers((s) => !!(pending && s.buffers[pending.key]?.saving));
  const title = useLayoutStore(
    (s) => s.editor.tabs.find((tab) => tab.id === pending?.tabId)?.title ?? '',
  );
  if (!pending || pending.projectId !== projectId) {
    return null;
  }
  return (
    <ConfirmDialog
      title={t('editor.close.title', { name: title })}
      body={t('editor.close.body')}
      onCancel={() => void resolvePendingClose('cancel')}
      actions={[
        {
          label: t('editor.close.save'),
          tone: 'primary',
          disabled: pending.saving || writing,
          onSelect: () => void resolvePendingClose('save'),
        },
        {
          label: t('editor.close.discard'),
          tone: 'danger',
          disabled: pending.saving || writing,
          onSelect: () => void resolvePendingClose('discard'),
        },
        { label: t('editor.cancel'), onSelect: () => void resolvePendingClose('cancel') },
      ]}
    />
  );
}

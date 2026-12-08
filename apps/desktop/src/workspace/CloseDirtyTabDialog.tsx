import { ConfirmDialog } from '../components/ConfirmDialog';
import { useT } from '../i18n';
import { useEditorBuffers } from '../store/editorBuffers';
import { useLayoutStore } from '../store/layout';
import { resolvePendingClose } from './closeTab';

/** "Salvar / Descartar / Cancelar" before closing a tab with unsaved edits. */
export function CloseDirtyTabDialog() {
  const { t } = useT();
  const pending = useEditorBuffers((s) => s.pendingClose);
  const title = useLayoutStore(
    (s) => s.editor.tabs.find((tab) => tab.id === pending?.tabId)?.title ?? '',
  );
  if (!pending) {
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
          onSelect: () => void resolvePendingClose('save'),
        },
        {
          label: t('editor.close.discard'),
          tone: 'danger',
          onSelect: () => void resolvePendingClose('discard'),
        },
        { label: t('editor.cancel'), onSelect: () => void resolvePendingClose('cancel') },
      ]}
    />
  );
}

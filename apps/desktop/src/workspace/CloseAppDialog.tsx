import { ConfirmDialog } from '../components/ConfirmDialog';
import { useT } from '../i18n';
import { isDirty, useEditorBuffers } from '../store/editorBuffers';
import { resolveAppClose } from './appClose';

const LISTED_FILES = 5;

/** "N arquivos não salvos": Salvar (all) / Descartar / Cancelar before the app window closes. */
export function CloseAppDialog() {
  const { t, plural } = useT();
  const pending = useEditorBuffers((s) => s.appClose);
  const dirtyPaths = useEditorBuffers((s) =>
    Object.values(s.buffers)
      .filter((buffer) => isDirty(buffer))
      .map((buffer) => buffer.relPath)
      .join('\n'),
  );
  if (!pending) {
    return null;
  }
  const paths = dirtyPaths ? dirtyPaths.split('\n') : [];
  const listed = paths.slice(0, LISTED_FILES).join(', ');
  const files =
    paths.length > LISTED_FILES
      ? t('editor.appClose.moreFiles', { files: listed, count: paths.length - LISTED_FILES })
      : listed;
  const body = [
    t('editor.appClose.body', { files }),
    pending.saveFailed ? t('editor.appClose.saveFailed') : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <ConfirmDialog
      title={plural('editor.appClose.title', paths.length)}
      body={body}
      onCancel={() => void resolveAppClose('cancel')}
      actions={[
        {
          label: t('editor.close.save'),
          tone: 'primary',
          disabled: pending.saving,
          onSelect: () => void resolveAppClose('save'),
        },
        {
          label: t('editor.close.discard'),
          tone: 'danger',
          disabled: pending.saving,
          onSelect: () => void resolveAppClose('discard'),
        },
        { label: t('editor.cancel'), onSelect: () => void resolveAppClose('cancel') },
      ]}
    />
  );
}

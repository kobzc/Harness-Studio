import type { UseT } from '../../i18n';
import { toFsError } from '../../lib/fs';

/** Translated text for a failed `fs_*` command (the code picks the message, never the OS text). */
export function fsErrorText(t: UseT['t'], error: unknown): string {
  const fsError = toFsError(error);
  return t(`fsErrors.${fsError.code}`, { path: fsError.path ?? '' });
}

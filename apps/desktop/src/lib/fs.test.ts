import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/locales/en';
import { es } from '../i18n/locales/es';
import { ptBR } from '../i18n/locales/pt-BR';
import { FS_ERROR_CODES, FsError, fsReadFile, fsWriteFile, setFsTransport, toFsError } from './fs';

describe('fs IPC errors', () => {
  afterEach(() => {
    setFsTransport(null);
  });

  it('maps the Rust { code, path?, detail? } payload to FsError; unknown shapes become E_IO', () => {
    const conflict = toFsError({ code: 'E_CONFLICT', path: 'a.md', detail: 'changed' });
    expect(conflict).toBeInstanceOf(FsError);
    expect(conflict).toMatchObject({ code: 'E_CONFLICT', path: 'a.md', detail: 'changed' });

    // Writes into `.git` (also via 8.3 names or links) have their own code.
    expect(toFsError({ code: 'E_PROTECTED_PATH', path: 'GIT~1/config' })).toMatchObject({
      code: 'E_PROTECTED_PATH',
      path: 'GIT~1/config',
    });
    for (const catalog of [en, ptBR, es]) {
      for (const code of FS_ERROR_CODES) {
        expect(catalog[`fsErrors.${code}` as keyof typeof catalog]).toBeTruthy();
      }
    }

    expect(toFsError({ code: 'E_SOMETHING_NEW' }).code).toBe('E_IO');
    expect(toFsError('fs_read_file task failed')).toMatchObject({
      code: 'E_IO',
      detail: 'fs_read_file task failed',
    });
    expect(toFsError(new Error('boom')).detail).toBe('boom');
  });

  it('rejects reads and writes with FsError and sends expectedHash (null = create only)', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'fs_read_file') {
        throw { code: 'E_PATH_ESCAPES', path: '../x' };
      }
      return { path: 'n.md', hash: 'h', sizeBytes: 1 };
    });
    setFsTransport({ invoke: invoke as never, listen: vi.fn(async () => () => {}) });

    await expect(fsReadFile('C:\\repo', '../x')).rejects.toMatchObject({
      name: 'FsError',
      code: 'E_PATH_ESCAPES',
    });
    await fsWriteFile('C:\\repo', 'n.md', 'x', null);
    expect(invoke).toHaveBeenLastCalledWith('fs_write_file', {
      rootPath: 'C:\\repo',
      relPath: 'n.md',
      content: 'x',
      expectedHash: null,
    });
  });
});

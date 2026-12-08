import { afterEach, describe, expect, it, vi } from 'vitest';
import { setNativeTransport } from '../../lib/native';
import { buildVsCodeFileUri, joinProjectPath, openInVsCode, setUriOpener } from './openInVsCode';

describe('buildVsCodeFileUri', () => {
  it('encodes Windows paths with spaces and Portuguese accents into vscode://file/...', () => {
    const absPath =
      'C:\\Users\\PrgLu\\Projetos\\Harness Studio\\Relatórios de planejamento\\ação.md';
    expect(buildVsCodeFileUri(absPath)).toBe(
      'vscode://file/C:/Users/PrgLu/Projetos/Harness%20Studio/Relat%C3%B3rios%20de%20planejamento/a%C3%A7%C3%A3o.md',
    );
  });

  it('encodes special URI characters (#, %, ?) while preserving drive letter and slashes', () => {
    const absPath = 'D:\\Work\\100% Ready\\issue #42\\what?.ts';
    expect(buildVsCodeFileUri(absPath)).toBe(
      'vscode://file/D:/Work/100%25%20Ready/issue%20%2342/what%3F.ts',
    );
  });

  it('appends optional :line and :line:col suffixes', () => {
    const absPath = 'C:\\Users\\PrgLu\\Projetos\\Harness Studio\\src\\index.ts';
    expect(buildVsCodeFileUri(absPath, 42)).toBe(
      'vscode://file/C:/Users/PrgLu/Projetos/Harness%20Studio/src/index.ts:42',
    );
    expect(buildVsCodeFileUri(absPath, 42, 7)).toBe(
      'vscode://file/C:/Users/PrgLu/Projetos/Harness%20Studio/src/index.ts:42:7',
    );
  });

  it('handles POSIX absolute paths with spaces and accents', () => {
    const absPath = '/home/dev/Harness Studio/Relatórios/resumo.md';
    expect(buildVsCodeFileUri(absPath, 10)).toBe(
      'vscode://file/home/dev/Harness%20Studio/Relat%C3%B3rios/resumo.md:10',
    );
  });

  it('strips Windows extended-length path prefixes (\\\\?\\ and //?/) before drive-letter handling', () => {
    expect(
      buildVsCodeFileUri('\\\\?\\C:\\Users\\PrgLu\\Projetos\\Harness Studio\\ação.md', 8),
    ).toBe('vscode://file/C:/Users/PrgLu/Projetos/Harness%20Studio/a%C3%A7%C3%A3o.md:8');
    expect(buildVsCodeFileUri('//?/D:/Work/Harness Studio/file.ts')).toBe(
      'vscode://file/D:/Work/Harness%20Studio/file.ts',
    );
  });
});

describe('joinProjectPath', () => {
  it('joins Windows root and relative path cleanly without duplicate separators', () => {
    expect(joinProjectPath('C:\\Users\\PrgLu\\Harness Studio\\', 'docs/spec/v3.md')).toBe(
      'C:/Users/PrgLu/Harness Studio/docs/spec/v3.md',
    );
  });
});

describe('openInVsCode', () => {
  afterEach(() => {
    setUriOpener(null);
  });

  it('invokes the configured opener with the encoded vscode:// URI', async () => {
    const opener = vi.fn();
    setUriOpener(opener);

    const uri = await openInVsCode(
      'C:\\Users\\PrgLu\\Projetos\\Harness Studio\\Relatórios de planejamento\\ação.md',
      15,
      3,
    );

    const expected =
      'vscode://file/C:/Users/PrgLu/Projetos/Harness%20Studio/Relat%C3%B3rios%20de%20planejamento/a%C3%A7%C3%A3o.md:15:3';
    expect(uri).toBe(expected);
    expect(opener).toHaveBeenCalledTimes(1);
    expect(opener).toHaveBeenCalledWith(expected);
  });
});

describe('openInVsCode without a custom opener', () => {
  afterEach(() => {
    setNativeTransport(null);
  });

  it('opens the vscode:// URI through native openExternal', async () => {
    const openExternal = vi.fn(async () => undefined);
    setNativeTransport({
      pickFolder: vi.fn(async () => null),
      openExternal,
      revealInFolder: vi.fn(async () => undefined),
    });

    const uri = await openInVsCode('C:\\Users\\x\\Harness Studio\\a.md', 3);
    expect(uri).toBe('vscode://file/C:/Users/x/Harness%20Studio/a.md:3');
    expect(openExternal).toHaveBeenCalledWith(uri);
  });
});

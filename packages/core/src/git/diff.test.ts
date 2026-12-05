import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getDiffNumstat, getFileVersions, getUnifiedDiff } from './diff.js';
import { GitError } from './git.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init', '--quiet', '-b', 'main']);
  gitSync(dir, ['config', 'user.email', 'test@harness.local']);
  gitSync(dir, ['config', 'user.name', 'Harness Test']);
  gitSync(dir, ['config', 'core.autocrlf', 'false']);
}

describe('git/diff', () => {
  const tempDirs: string[] = [];

  function makeRepo(): string {
    const dir = mkdtempSync(join(tmpdir(), 'hs-git-diff-'));
    tempDirs.push(dir);
    initRepo(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('returns head and working versions for modified, untracked, deleted, and accented files', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'ação.md'), 'versão 1\n', 'utf8');
    writeFileSync(join(repo, 'deleted.txt'), 'old content\n', 'utf8');
    gitSync(repo, ['add', '-A']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    // Modified accented file
    writeFileSync(join(repo, 'docs', 'ação.md'), 'versão 2\ncom acentuação\n', 'utf8');
    // Untracked file
    writeFileSync(join(repo, 'new-file.txt'), 'brand new\n', 'utf8');
    // Deleted file
    rmSync(join(repo, 'deleted.txt'));

    expect(await getFileVersions(repo, 'docs/ação.md')).toEqual({
      head: 'versão 1\n',
      working: 'versão 2\ncom acentuação\n',
    });

    expect(await getFileVersions(repo, 'new-file.txt')).toEqual({
      head: null,
      working: 'brand new\n',
    });

    expect(await getFileVersions(repo, 'deleted.txt')).toEqual({
      head: 'old content\n',
      working: null,
    });
  });

  it('returns head: null on unborn HEAD repo and null for both head and working binary content', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'draft.txt'), 'hello unborn\n', 'utf8');
    writeFileSync(join(repo, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]));

    expect(await getFileVersions(repo, 'draft.txt')).toEqual({
      head: null,
      working: 'hello unborn\n',
    });

    expect(await getFileVersions(repo, 'blob.bin')).toEqual({
      head: null,
      working: null,
    });

    // Commit binary file and verify HEAD binary also safely returns null
    gitSync(repo, ['add', 'blob.bin']);
    gitSync(repo, ['commit', '--quiet', '-m', 'add binary']);
    expect(await getFileVersions(repo, 'blob.bin')).toEqual({
      head: null,
      working: null,
    });
  });

  it('rejects path escape attempts with GitError(PATH_ESCAPES)', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'inside.txt'), 'ok\n', 'utf8');
    gitSync(repo, ['add', 'inside.txt']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    for (const badPath of [
      '../outside.txt',
      'docs/../../outside.txt',
      'C:/Windows/win.ini',
      '.git/config',
    ]) {
      await expect(getFileVersions(repo, badPath)).rejects.toBeInstanceOf(GitError);
      await expect(getFileVersions(repo, badPath)).rejects.toMatchObject({
        code: 'PATH_ESCAPES',
      });
    }
  });

  it('rejects directory symlink/junction escape in getFileVersions with PATH_ESCAPES', async () => {
    const repo = makeRepo();
    const outsideDir = mkdtempSync(join(tmpdir(), 'hs-git-outside-'));
    tempDirs.push(outsideDir);

    writeFileSync(join(outsideDir, 'secret.txt'), 'top-secret\n', 'utf8');
    const linkPath = join(repo, 'link');
    symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

    await expect(getFileVersions(repo, 'link/secret.txt')).rejects.toBeInstanceOf(GitError);
    await expect(getFileVersions(repo, 'link/secret.txt')).rejects.toMatchObject({
      code: 'PATH_ESCAPES',
    });
  });

  it('rejects option-injection base refs in getDiffNumstat and getUnifiedDiff without creating files', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const x = 1;\n', 'utf8');
    gitSync(repo, ['add', 'app.ts']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    await expect(getDiffNumstat(repo, { base: '--output=pwn.txt' })).rejects.toMatchObject({
      name: 'GitError',
      code: 'INVALID_REF',
    });
    await expect(getUnifiedDiff(repo, { base: '--output=pwn.txt' })).rejects.toMatchObject({
      name: 'GitError',
      code: 'INVALID_REF',
    });
    expect(existsSync(join(repo, 'pwn.txt'))).toBe(false);
  });

  it('produces unified diff and numstat entries for report building', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'app.ts'), 'export const x = 1;\n', 'utf8');
    gitSync(repo, ['add', 'app.ts']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    writeFileSync(join(repo, 'app.ts'), 'export const x = 2;\nexport const y = 3;\n', 'utf8');

    const numstat = await getDiffNumstat(repo, { base: 'HEAD' });
    expect(numstat).toEqual([
      {
        path: 'app.ts',
        added: 2,
        removed: 1,
        isBinary: false,
      },
    ]);

    const patch = await getUnifiedDiff(repo, { base: 'HEAD', paths: ['app.ts'] });
    expect(patch).toContain('-export const x = 1;');
    expect(patch).toContain('+export const x = 2;');
    expect(patch).toContain('+export const y = 3;');
  });
});

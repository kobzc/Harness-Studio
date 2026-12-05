import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitError, getHeadSha, runGit, validateRelativeRepoPath } from './git.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init', '--quiet']);
  gitSync(dir, ['config', 'user.email', 'test@harness.local']);
  gitSync(dir, ['config', 'user.name', 'Harness Test']);
  gitSync(dir, ['config', 'core.autocrlf', 'false']);
}

describe('git/git', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix = 'hs-git-core-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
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

  it('runs git safely with core.quotepath=false and outputs raw UTF-8 accented paths', async () => {
    const repo = makeTempDir();
    initRepo(repo);
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'ação.md'), '# Ação\n', 'utf8');

    const res = await runGit(repo, ['status', '--porcelain', '--untracked-files=all']);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('docs/ação.md');
    expect(res.stdout).not.toContain('\\303\\247');
  });

  it('returns null from getHeadSha on unborn HEAD and returns 40-char SHA after commit', async () => {
    const repo = makeTempDir();
    initRepo(repo);

    expect(await getHeadSha(repo)).toBeNull();

    writeFileSync(join(repo, 'README.md'), 'hello\n', 'utf8');
    gitSync(repo, ['add', 'README.md']);
    gitSync(repo, ['commit', '--quiet', '-m', 'initial']);

    const sha = await getHeadSha(repo);
    expect(sha).toMatch(/^[0-9a-f]{40,64}$/);
  });

  it('throws GitError on non-git directory when allowNonZero is false', async () => {
    const plain = makeTempDir();

    await expect(runGit(plain, ['rev-parse', '--show-toplevel'])).rejects.toBeInstanceOf(GitError);
    await expect(runGit(plain, ['rev-parse', '--show-toplevel'])).rejects.toMatchObject({
      code: 'GIT_COMMAND_FAILED',
    });
    await expect(getHeadSha(plain)).rejects.toMatchObject({
      code: 'GIT_COMMAND_FAILED',
    });
  });

  it('validates relative repo paths and rejects escapes, absolute paths, drives, colons, and NUL', () => {
    expect(validateRelativeRepoPath('docs/ação.md')).toBe('docs/ação.md');
    expect(validateRelativeRepoPath('docs\\sub pasta\\ação.md')).toBe('docs/sub pasta/ação.md');
    expect(validateRelativeRepoPath('README.md')).toBe('README.md');

    const invalidPaths = [
      '',
      '../outside.txt',
      'docs/../../outside.txt',
      '..',
      '.',
      './docs/a.md',
      '/etc/passwd',
      '\\Windows\\System32',
      'C:\\Users\\test\\a.txt',
      'C:/Users/test/a.txt',
      'HEAD:README.md',
      'docs/file:stream.txt',
      'docs/bad\0name.txt',
      'docs//double.md',
      'docs/trailing/',
    ];

    for (const candidate of invalidPaths) {
      expect(() => validateRelativeRepoPath(candidate)).toThrowError(GitError);
      try {
        validateRelativeRepoPath(candidate);
      } catch (err) {
        expect((err as GitError).code).toBe('PATH_ESCAPES');
      }
    }
  });
});

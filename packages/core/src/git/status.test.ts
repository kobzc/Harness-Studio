import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getGitStatus } from './status.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function initCommittedRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init', '--quiet', '-b', 'main']);
  gitSync(dir, ['config', 'user.email', 'test@harness.local']);
  gitSync(dir, ['config', 'user.name', 'Harness Test']);
  gitSync(dir, ['config', 'core.autocrlf', 'false']);
}

describe('git/status', () => {
  const tempDirs: string[] = [];

  function makeRepo(): string {
    const dir = mkdtempSync(join(tmpdir(), 'hs-git-status-'));
    tempDirs.push(dir);
    initCommittedRepo(dir);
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

  it('reports modified, added, deleted, renamed (with origPath), untracked, accented, spaced, and binary files', async () => {
    const repo = makeRepo();

    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'keep-mod.txt'), 'line1\nline2\nline3\n', 'utf8');
    writeFileSync(join(repo, 'to-delete.txt'), 'bye1\nbye2\n', 'utf8');
    writeFileSync(join(repo, 'old name.txt'), 'same1\nsame2\nsame3\nsame4\n', 'utf8');
    writeFileSync(
      join(repo, 'rename-edit-old.txt'),
      'alpha\nbeta\ngamma\ndelta\nepsilon\nzeta\n',
      'utf8',
    );
    writeFileSync(join(repo, 'docs', 'ação.md'), 'linha 1\n', 'utf8');
    writeFileSync(join(repo, 'tracked.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    gitSync(repo, ['add', '-A']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    // modified
    writeFileSync(join(repo, 'keep-mod.txt'), 'line1\nline2-changed\nline3\nline4\n', 'utf8');
    // modified accented file
    writeFileSync(join(repo, 'docs', 'ação.md'), 'linha 1\nlinha 2\n', 'utf8');
    // modified tracked binary
    writeFileSync(
      join(repo, 'tracked.bin'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x02, 0x03]),
    );
    // deleted
    rmSync(join(repo, 'to-delete.txt'));
    // renamed (staged, pure rename)
    gitSync(repo, ['mv', 'old name.txt', 'new name.txt']);
    // renamed + edited (staged rename with line additions/removals)
    gitSync(repo, ['mv', 'rename-edit-old.txt', 'rename-edit-new.txt']);
    writeFileSync(
      join(repo, 'rename-edit-new.txt'),
      'alpha\nbeta-edited\ngamma\ndelta\nepsilon\nzeta\neta\n',
      'utf8',
    );
    gitSync(repo, ['add', 'rename-edit-new.txt']);
    // added (staged new file)
    writeFileSync(join(repo, 'added-staged.txt'), 'a1\na2\na3\n', 'utf8');
    gitSync(repo, ['add', 'added-staged.txt']);
    // untracked text with spaces & accents
    writeFileSync(join(repo, 'docs', 'novo relatório.md'), 'um\ndois\ntrês\n', 'utf8');
    // untracked binary with NUL byte -> added: null, removed: null
    writeFileSync(join(repo, 'untracked.bin'), Buffer.from([0x01, 0x02, 0x00, 0x03, 0x04]));

    const changes = await getGitStatus(repo);
    const byPath = new Map(changes.map((c) => [c.path, c]));

    // Deterministic sort order by path
    const paths = changes.map((c) => c.path);
    const sorted = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(paths).toEqual(sorted);

    expect(byPath.get('keep-mod.txt')).toEqual({
      path: 'keep-mod.txt',
      kind: 'modified',
      added: 2,
      removed: 1,
      lastAgent: null,
    });

    expect(byPath.get('docs/ação.md')).toEqual({
      path: 'docs/ação.md',
      kind: 'modified',
      added: 1,
      removed: 0,
      lastAgent: null,
    });

    expect(byPath.get('tracked.bin')).toEqual({
      path: 'tracked.bin',
      kind: 'modified',
      added: null,
      removed: null,
      lastAgent: null,
    });

    expect(byPath.get('to-delete.txt')).toEqual({
      path: 'to-delete.txt',
      kind: 'deleted',
      added: 0,
      removed: 2,
      lastAgent: null,
    });

    expect(byPath.get('new name.txt')).toEqual({
      path: 'new name.txt',
      origPath: 'old name.txt',
      kind: 'renamed',
      added: 0,
      removed: 0,
      lastAgent: null,
    });

    expect(byPath.get('rename-edit-new.txt')).toEqual({
      path: 'rename-edit-new.txt',
      origPath: 'rename-edit-old.txt',
      kind: 'renamed',
      added: 2,
      removed: 1,
      lastAgent: null,
    });

    expect(byPath.get('added-staged.txt')).toEqual({
      path: 'added-staged.txt',
      kind: 'added',
      added: 3,
      removed: 0,
      lastAgent: null,
    });

    expect(byPath.get('docs/novo relatório.md')).toEqual({
      path: 'docs/novo relatório.md',
      kind: 'untracked',
      added: 3,
      removed: 0,
      lastAgent: null,
    });

    expect(byPath.get('untracked.bin')).toEqual({
      path: 'untracked.bin',
      kind: 'untracked',
      added: null,
      removed: null,
      lastAgent: null,
    });
  });

  it('reports conflicted entries cleanly during a merge conflict', async () => {
    const repo = makeRepo();

    writeFileSync(join(repo, 'conflict.txt'), 'base\n', 'utf8');
    gitSync(repo, ['add', 'conflict.txt']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    gitSync(repo, ['checkout', '--quiet', '-b', 'feature']);
    writeFileSync(join(repo, 'conflict.txt'), 'feature-change\n', 'utf8');
    gitSync(repo, ['commit', '--quiet', '-am', 'feature']);

    gitSync(repo, ['checkout', '--quiet', 'main']);
    writeFileSync(join(repo, 'conflict.txt'), 'main-change\n', 'utf8');
    gitSync(repo, ['commit', '--quiet', '-am', 'main']);

    expect(() => gitSync(repo, ['merge', 'feature'])).toThrow();

    const changes = await getGitStatus(repo);
    expect(changes).toContainEqual(
      expect.objectContaining({
        path: 'conflict.txt',
        kind: 'conflicted',
        lastAgent: null,
      }),
    );
  });

  it('returns an empty array for a clean committed repository', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'clean.txt'), 'ok\n', 'utf8');
    gitSync(repo, ['add', 'clean.txt']);
    gitSync(repo, ['commit', '--quiet', '-m', 'clean']);

    expect(await getGitStatus(repo)).toEqual([]);
  });

  it('does not read untracked files through ancestor directory junctions escaping repo root', async () => {
    const repo = makeRepo();
    const outsideDir = mkdtempSync(join(tmpdir(), 'hs-git-status-outside-'));
    tempDirs.push(outsideDir);

    writeFileSync(join(outsideDir, 'secret.txt'), 'line1\nline2\nline3\n', 'utf8');
    symlinkSync(
      outsideDir,
      join(repo, 'escape-dir'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const changes = await getGitStatus(repo);
    const leaked = changes.find((c) => c.path.includes('escape-dir'));
    if (leaked) {
      expect(leaked.added).toBeNull();
      expect(leaked.removed).toBeNull();
    }
  });

  it('handles unborn HEAD repos with staged and untracked files cleanly', async () => {
    const repo = makeRepo();

    writeFileSync(join(repo, 'staged.txt'), 'one\ntwo\n', 'utf8');
    gitSync(repo, ['add', 'staged.txt']);
    writeFileSync(join(repo, 'untracked.txt'), 'alpha\nbeta\ngamma', 'utf8');

    const changes = await getGitStatus(repo);
    expect(changes).toEqual([
      {
        path: 'staged.txt',
        kind: 'added',
        added: 2,
        removed: 0,
        lastAgent: null,
      },
      {
        path: 'untracked.txt',
        kind: 'untracked',
        added: 3,
        removed: 0,
        lastAgent: null,
      },
    ]);
  });
});

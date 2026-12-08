import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listUntrackedFiles, treeStateHash } from './tree-hash.js';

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

describe('git/tree-hash', () => {
  const tempDirs: string[] = [];

  function makeRepo(): string {
    const dir = mkdtempSync(join(tmpdir(), 'hs-git-hash-'));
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

  it('is deterministic/stable across repeated calls and sensitive to tracked edits, staging, and untracked changes', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, '.gitignore'), 'ignored.log\n*.tmp\n', 'utf8');
    writeFileSync(join(repo, 'tracked.txt'), 'v1\n', 'utf8');
    gitSync(repo, ['add', '-A']);
    gitSync(repo, ['commit', '--quiet', '-m', 'base']);

    const hashBase1 = await treeStateHash(repo);
    const hashBase2 = await treeStateHash(repo);
    expect(hashBase1).toMatch(/^[0-9a-f]{64}$/);
    expect(hashBase2).toBe(hashBase1);

    // Ignored file must NOT change treeStateHash
    writeFileSync(join(repo, 'ignored.log'), 'noise\n', 'utf8');
    expect(await treeStateHash(repo)).toBe(hashBase1);
    expect(await listUntrackedFiles(repo)).toEqual([]);

    // Creating an untracked non-ignored file MUST change treeStateHash
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'ação.md'), 'draft 1\n', 'utf8');
    expect(await listUntrackedFiles(repo)).toEqual(['docs/ação.md']);
    const hashUntracked1 = await treeStateHash(repo);
    expect(hashUntracked1).not.toBe(hashBase1);
    expect(await treeStateHash(repo)).toBe(hashUntracked1);

    // Editing untracked file MUST change treeStateHash
    writeFileSync(join(repo, 'docs', 'ação.md'), 'draft 2\n', 'utf8');
    const hashUntracked2 = await treeStateHash(repo);
    expect(hashUntracked2).not.toBe(hashUntracked1);

    // Renaming untracked file MUST change treeStateHash
    renameSync(join(repo, 'docs', 'ação.md'), join(repo, 'docs', 'ação-renomeada.md'));
    const hashUntrackedRenamed = await treeStateHash(repo);
    expect(hashUntrackedRenamed).not.toBe(hashUntracked2);

    // Deleting untracked file returns to base hash
    rmSync(join(repo, 'docs', 'ação-renomeada.md'));
    expect(await treeStateHash(repo)).toBe(hashBase1);

    // Editing a tracked file MUST change treeStateHash
    writeFileSync(join(repo, 'tracked.txt'), 'v2\n', 'utf8');
    const hashEdited = await treeStateHash(repo);
    expect(hashEdited).not.toBe(hashBase1);

    // Staging the edited file MUST change treeStateHash (index vs working-tree state changed)
    gitSync(repo, ['add', 'tracked.txt']);
    const hashStaged = await treeStateHash(repo);
    expect(hashStaged).not.toBe(hashEdited);
    expect(hashStaged).not.toBe(hashBase1);
  }, 15_000); // Each snapshot runs several real Git processes on Windows.

  it('detects 1-byte edits inside tracked binary files', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'data.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
    gitSync(repo, ['add', 'data.bin']);
    gitSync(repo, ['commit', '--quiet', '-m', 'binary']);

    const h0 = await treeStateHash(repo);
    writeFileSync(join(repo, 'data.bin'), Buffer.from([0x00, 0x01, 0x02, 0x04]));
    const h1 = await treeStateHash(repo);
    writeFileSync(join(repo, 'data.bin'), Buffer.from([0x00, 0x01, 0x02, 0x05]));
    const h2 = await treeStateHash(repo);

    expect(h1).not.toBe(h0);
    expect(h2).not.toBe(h1);
  });

  it('handles unborn HEAD repositories cleanly', async () => {
    const repo = makeRepo();
    const emptyHash = await treeStateHash(repo);
    expect(emptyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await treeStateHash(repo)).toBe(emptyHash);

    writeFileSync(join(repo, 'first.txt'), 'hello\n', 'utf8');
    const withFile = await treeStateHash(repo);
    expect(withFile).not.toBe(emptyHash);
  });
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listWorktrees } from './worktrees.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function normalizeForCompare(p: string): string {
  const real = realpathSync(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

describe('git/worktrees', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('lists main worktree and linked worktrees including spaces and Portuguese accents', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-git-wt-'));
    tempDirs.push(sandbox);

    const mainRepo = join(sandbox, 'Repo Principal');
    const linkedWt = join(sandbox, 'Worktree Ação Extra');

    mkdirSync(mainRepo, { recursive: true });
    gitSync(mainRepo, ['init', '--quiet', '-b', 'main']);
    gitSync(mainRepo, ['config', 'user.email', 'test@harness.local']);
    gitSync(mainRepo, ['config', 'user.name', 'Harness Test']);
    gitSync(mainRepo, ['config', 'core.autocrlf', 'false']);

    writeFileSync(join(mainRepo, 'README.md'), 'hello\n', 'utf8');
    gitSync(mainRepo, ['add', 'README.md']);
    gitSync(mainRepo, ['commit', '--quiet', '-m', 'init']);

    gitSync(mainRepo, ['worktree', 'add', '--quiet', '-b', 'feat/acao', linkedWt]);

    const worktrees = await listWorktrees(mainRepo);
    expect(worktrees).toHaveLength(2);

    const mainEntry = worktrees[0];
    const linkedEntry = worktrees[1];

    expect(mainEntry).toBeDefined();
    expect(linkedEntry).toBeDefined();
    if (!mainEntry || !linkedEntry) {
      return;
    }

    expect(mainEntry.isMain).toBe(true);
    expect(mainEntry.branch).toBe('main');
    expect(mainEntry.headSha).toMatch(/^[0-9a-f]{40,64}$/);
    expect(normalizeForCompare(mainEntry.path)).toBe(normalizeForCompare(mainRepo));

    expect(linkedEntry.isMain).toBe(false);
    expect(linkedEntry.branch).toBe('feat/acao');
    expect(linkedEntry.headSha).toBe(mainEntry.headSha);
    expect(normalizeForCompare(linkedEntry.path)).toBe(normalizeForCompare(linkedWt));
  });

  it('marks detached worktree properly with branch: null and detached: true', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-git-wt-detached-'));
    tempDirs.push(sandbox);

    const mainRepo = join(sandbox, 'main-repo');
    const detachedWt = join(sandbox, 'detached-wt');

    mkdirSync(mainRepo, { recursive: true });
    gitSync(mainRepo, ['init', '--quiet', '-b', 'main']);
    gitSync(mainRepo, ['config', 'user.email', 'test@harness.local']);
    gitSync(mainRepo, ['config', 'user.name', 'Harness Test']);
    gitSync(mainRepo, ['config', 'core.autocrlf', 'false']);

    writeFileSync(join(mainRepo, 'a.txt'), 'a\n', 'utf8');
    gitSync(mainRepo, ['add', 'a.txt']);
    gitSync(mainRepo, ['commit', '--quiet', '-m', 'init']);

    gitSync(mainRepo, ['worktree', 'add', '--quiet', '--detach', detachedWt, 'HEAD']);

    const worktrees = await listWorktrees(mainRepo);
    const detached = worktrees.find((w) => !w.isMain);
    expect(detached).toBeDefined();
    expect(detached?.branch).toBeNull();
    expect(detached?.detached).toBe(true);
  });

  it('handles unborn HEAD main worktree with headSha: null', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-git-wt-unborn-'));
    tempDirs.push(sandbox);

    const repo = join(sandbox, 'empty-repo');
    mkdirSync(repo, { recursive: true });
    gitSync(repo, ['init', '--quiet', '-b', 'main']);

    const worktrees = await listWorktrees(repo);
    expect(worktrees).toHaveLength(1);
    expect(worktrees[0]?.isMain).toBe(true);
    expect(worktrees[0]?.headSha).toBeNull();
    expect(worktrees[0]?.branch).toBe('main');
  });
});

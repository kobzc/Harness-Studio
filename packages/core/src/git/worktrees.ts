import { resolve } from 'node:path';
import type { WorktreeInfo } from '@hs/protocol';
import { type RunGitOptions, runGit } from './git.js';

const ALL_ZERO_SHA_REGEX = /^0+$/;
const REFS_HEADS_PREFIX = 'refs/heads/';

/** Parses `git worktree list --porcelain` output into structured `WorktreeInfo[]`. */
export function parseWorktreeListPorcelain(stdout: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = [];
  const blocks = stdout
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!block) {
      continue;
    }

    let rawPath: string | null = null;
    let headSha: string | null = null;
    let branch: string | null = null;
    let bare = false;
    let detached = false;
    let locked = false;
    let prunable = false;

    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trimEnd();
      if (line.startsWith('worktree ')) {
        rawPath = line.slice('worktree '.length);
      } else if (line.startsWith('HEAD ')) {
        const sha = line.slice('HEAD '.length).trim().toLowerCase();
        headSha = sha.length > 0 && !ALL_ZERO_SHA_REGEX.test(sha) ? sha : null;
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        branch = ref.startsWith(REFS_HEADS_PREFIX) ? ref.slice(REFS_HEADS_PREFIX.length) : ref;
      } else if (line === 'bare') {
        bare = true;
      } else if (line === 'detached') {
        detached = true;
      } else if (line === 'locked' || line.startsWith('locked ')) {
        locked = true;
      } else if (line === 'prunable' || line.startsWith('prunable ')) {
        prunable = true;
      }
    }

    if (rawPath !== null && rawPath.length > 0) {
      worktrees.push({
        path: resolve(rawPath),
        headSha,
        branch: detached ? null : branch,
        isMain: index === 0,
        bare,
        detached,
        locked,
        prunable,
      });
    }
  }

  return worktrees;
}

/** Lists all Git worktrees (main + linked) for `repoRoot`. */
export async function listWorktrees(
  repoRoot: string,
  options: RunGitOptions = {},
): Promise<WorktreeInfo[]> {
  const res = await runGit(repoRoot, ['worktree', 'list', '--porcelain'], options);
  return parseWorktreeListPorcelain(res.stdout);
}

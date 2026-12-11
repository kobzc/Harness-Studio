import { createHash } from 'node:crypto';
import type { Project, WriteDraft, WriteReview } from '@hs/protocol';
import { runGit } from '../git/git.js';
import { isolatedGitConfig } from '../git/isolated-worktree.js';
import { registeredOperationalWorktree } from '../git/project-workspace.js';
import { redact } from '../raw/redact.js';
import { OperationError } from './errors.js';

const sha = /^[a-f0-9]{40}$|^[a-f0-9]{64}$/;

export async function writeReview(
  project: Project,
  attempt: WriteDraft,
  dataDir: string,
): Promise<WriteReview> {
  const tree = attempt.worktree;
  const owned = tree ? await registeredOperationalWorktree(project, dataDir, tree) : null;
  if (!tree || !/^draft_[A-Z0-9]{26}$/.test(attempt.id) || !sha.test(attempt.baseSha) || !owned) {
    throw new OperationError('REVIEW_UNAVAILABLE', 'No isolated worktree is available to review.');
  }
  const config = await isolatedGitConfig(tree, dataDir);
  const git = (args: string[], cwd = tree) =>
    runGit(cwd, [...config, ...args], {
      disableLazyFetch: true,
      maxStdoutBytes: 256 * 1024,
    });
  const head = (await git(['rev-parse', '--verify', 'HEAD'])).stdout.trim();
  if (!sha.test(head) || head === attempt.baseSha)
    throw new OperationError(
      'REVIEW_UNAVAILABLE',
      'The worktree needs a committed change to review.',
    );
  await git(['merge-base', '--is-ancestor', attempt.baseSha, head]);
  const status = await git([
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
    '--ignore-submodules=none',
  ]);
  if (status.truncated || status.stdout.length)
    throw new OperationError(
      'REVIEW_DIRTY',
      'Commit the proposed changes inside the worktree before review.',
    );
  const diff = await git([
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--no-renames',
    '--submodule=short',
    attempt.baseSha,
    head,
    '--',
  ]);
  if (
    diff.truncated ||
    !diff.stdout ||
    /^Binary files |^Submodule |^[+-]Subproject commit |^(?:new|deleted) file mode (?:120000|160000)|^(?:old|new) mode (?:120000|160000)/m.test(
      diff.stdout,
    )
  )
    throw new OperationError('REVIEW_UNAVAILABLE', 'The change needs an external Git review.');
  if (redact(diff.stdout) !== diff.stdout)
    throw new OperationError(
      'REVIEW_PRIVATE',
      'The diff contains private text and needs an external Git review.',
    );
  const digest = createHash('sha256')
    .update(project.id)
    .update(attempt.id)
    .update(attempt.baseSha)
    .update(head)
    .update(diff.stdout)
    .digest('hex');
  const branch = `harness-review/${attempt.id}`;
  const ref = await runGit(
    owned.repository,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
    {
      allowNonZero: true,
      disableLazyFetch: true,
    },
  );
  return {
    baseSha: attempt.baseSha,
    headSha: head,
    digest,
    diff: diff.stdout,
    branch,
    published: ref.code === 0 && ref.stdout.trim() === head,
  };
}

/** Creates only the reviewed local ref. The original checkout, index and branch are untouched. */
export async function publishWriteReview(
  project: Project,
  attempt: WriteDraft,
  digest: string,
  dataDir: string,
  revalidate: () => void,
): Promise<WriteReview> {
  const review = await writeReview(project, attempt, dataDir);
  if (review.digest !== digest)
    throw new OperationError('REVIEW_CHANGED', 'The approved changes have changed.');
  const owned = await registeredOperationalWorktree(project, dataDir, attempt.worktree);
  if (!owned)
    throw new OperationError('REVIEW_UNAVAILABLE', 'The worktree is no longer registered.');
  const config = await isolatedGitConfig(owned.repository, dataDir);
  revalidate();
  if (!review.published) {
    // git branch creates an exclusive ref and fails if another actor already owns the name.
    await runGit(
      owned.repository,
      [...config, 'branch', '--no-track', '--', review.branch, review.headSha],
      { disableLazyFetch: true },
    );
  }
  return { ...review, published: true };
}

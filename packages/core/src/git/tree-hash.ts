import { createHash } from 'node:crypto';
import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  getHeadSha,
  isPathInsideRoot,
  type RunGitOptions,
  runGit,
} from './git.js';

/** Lists all untracked non-ignored files in deterministic code-point order. */
export async function listUntrackedFiles(
  repoRoot: string,
  options: RunGitOptions = {},
): Promise<string[]> {
  const res = await runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z'], options);
  if (res.stdout.length === 0) {
    return [];
  }
  return res.stdout
    .split('\0')
    .filter((entry) => entry.length > 0)
    .sort(compareCodePoints);
}

async function hashWorkingEntry(
  canonicalRoot: string,
  relPath: string,
): Promise<{ status: string; size: number; digest: string }> {
  const targetPath = resolve(canonicalRoot, relPath);
  if (!isPathInsideRoot(canonicalRoot, targetPath)) {
    return { status: 'OUTSIDE', size: 0, digest: '' };
  }

  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) {
      const linkTarget = await readlink(targetPath);
      const digest = createHash('sha256').update(linkTarget, 'utf8').digest('hex');
      return { status: 'SYMLINK', size: Buffer.byteLength(linkTarget, 'utf8'), digest };
    }
    if (!info.isFile()) {
      return { status: 'NONFILE', size: 0, digest: '' };
    }
    const realTarget = await realpath(targetPath);
    if (!isPathInsideRoot(canonicalRoot, realTarget)) {
      return { status: 'OUTSIDE', size: 0, digest: '' };
    }
    const content = await readFile(realTarget);
    const digest = createHash('sha256').update(content).digest('hex');
    return { status: 'FILE', size: content.length, digest };
  } catch {
    return { status: 'MISSING', size: 0, digest: '' };
  }
}

function feedFramed(hash: ReturnType<typeof createHash>, label: string, payload: string): void {
  hash.update(label, 'utf8');
  hash.update('\0');
  hash.update(String(Buffer.byteLength(payload, 'utf8')), 'utf8');
  hash.update('\0');
  hash.update(payload, 'utf8');
  hash.update('\0');
}

/**
 * Computes a deterministic SHA-256 hash of the repository tree state covering:
 * 1. Current `HEAD` SHA (or `'UNBORN'`),
 * 2. Staged index state (`git diff --cached --raw -z` + `git diff --cached`),
 * 3. Unstaged working tree changes (`git diff --raw -z` + `git diff` + raw working bytes),
 * 4. All untracked non-ignored files (`path`, `size`, and SHA-256 content hash).
 */
export async function treeStateHash(
  repoRoot: string,
  options: RunGitOptions = {},
): Promise<string> {
  const canonicalRoot = await canonicalizeRepoPath(repoRoot);

  const [headSha, cachedRaw, cachedDiff, wtRaw, wtDiff, wtNames, untracked] = await Promise.all([
    getHeadSha(canonicalRoot, options),
    runGit(canonicalRoot, ['diff', '--cached', '--raw', '-z'], options),
    runGit(canonicalRoot, ['diff', '--cached'], options),
    runGit(canonicalRoot, ['diff', '--raw', '-z'], options),
    runGit(canonicalRoot, ['diff'], options),
    runGit(canonicalRoot, ['diff', '--name-only', '-z'], options),
    listUntrackedFiles(canonicalRoot, options),
  ]);

  const hash = createHash('sha256');
  feedFramed(hash, 'HEAD', headSha ?? 'UNBORN');
  feedFramed(hash, 'CACHED_RAW', cachedRaw.stdout);
  feedFramed(hash, 'CACHED_DIFF', cachedDiff.stdout);
  feedFramed(hash, 'WT_RAW', wtRaw.stdout);
  feedFramed(hash, 'WT_DIFF', wtDiff.stdout);

  const modifiedWorkingPaths = Array.from(
    new Set(wtNames.stdout.split('\0').filter((entry) => entry.length > 0)),
  ).sort(compareCodePoints);

  feedFramed(hash, 'WT_FILES_COUNT', String(modifiedWorkingPaths.length));
  for (const relPath of modifiedWorkingPaths) {
    const entry = await hashWorkingEntry(canonicalRoot, relPath);
    feedFramed(hash, 'WT_FILE', `${relPath}\0${entry.status}\0${entry.size}\0${entry.digest}`);
  }

  feedFramed(hash, 'UNTRACKED_COUNT', String(untracked.length));
  for (const relPath of untracked) {
    const entry = await hashWorkingEntry(canonicalRoot, relPath);
    feedFramed(
      hash,
      'UNTRACKED_FILE',
      `${relPath}\0${entry.status}\0${entry.size}\0${entry.digest}`,
    );
  }

  return hash.digest('hex');
}

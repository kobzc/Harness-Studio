import { createHash } from 'node:crypto';
import { lstat, open, readFile, readlink, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  getHeadSha,
  isPathInsideRoot,
  type RunGitOptions,
  runGit,
  sameFilesystemPath,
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

/** Fixture continuity fingerprints the Git index and raw workspace bytes without diff drivers or filters. */
export async function fixtureTreeSnapshot(
  root: string,
): Promise<{ headSha: string; treeStateHash: string }> {
  const git = async (args: string[], allowNonZero = false) => {
    const result = await runGit(root, ['-c', 'core.fsmonitor=false', ...args], { allowNonZero });
    if (result.truncated) throw new Error('Git output exceeded the checkpoint capture limit.');
    return result;
  };
  const top = await git(['rev-parse', '--show-toplevel']);
  if (!sameFilesystemPath(root, await realpath(top.stdout.trim()))) {
    throw new Error('Fixture continuity requires the registered Git worktree root.');
  }
  const readHead = async () => {
    const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD'], true);
    if (head.code === 1) return 'UNBORN';
    if (head.code !== 0 || !/^[a-f0-9]{40,64}$/i.test(head.stdout.trim())) {
      throw new Error('Unable to read the current Git revision.');
    }
    return head.stdout.trim();
  };
  const readIndex = () => git(['ls-files', '--stage', '-z']);
  const readUntracked = () => git(['ls-files', '--others', '--exclude-standard', '-z']);
  const [headSha, idx, extra] = await Promise.all([readHead(), readIndex(), readUntracked()]);
  const hash = createHash('sha256');
  feedFramed(hash, 'HEAD', headSha);
  feedFramed(hash, 'INDEX', idx.stdout);
  feedFramed(hash, 'UNTRACKED', extra.stdout);
  const paths = new Set(extra.stdout.split('\0').filter(Boolean));
  for (const entry of idx.stdout.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    if (tab < 1) throw new Error('Invalid Git index entry.');
    if (!entry.startsWith('160000 ')) paths.add(entry.slice(tab + 1));
  }
  for (const path of [...paths].sort(compareCodePoints)) {
    if (path.includes('\uFFFD'))
      throw new Error('A Git path could not be decoded for the checkpoint.');
    const target = resolve(root, path);
    if (!isPathInsideRoot(root, target)) throw new Error('A Git path escaped the project root.');
    const parent = await realpath(resolve(target, '..')).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (parent !== null && !sameFilesystemPath(parent, root) && !isPathInsideRoot(root, parent)) {
      throw new Error('A Git path parent escaped the project root.');
    }
    const entry = await lstat(target).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (entry === null) {
      feedFramed(hash, path, 'missing');
    } else if (entry.isSymbolicLink()) {
      feedFramed(hash, path, `symlink:${await readlink(target)}`);
    } else if (entry.isFile()) {
      const resolved = await realpath(target);
      if (!isPathInsideRoot(root, resolved))
        throw new Error('A Git file escaped the project root.');
      const file = await open(resolved, 'r');
      try {
        const before = await file.stat();
        if (!before.isFile()) throw new Error('A Git file changed during checkpoint capture.');
        const digest = createHash('sha256');
        for await (const chunk of file.createReadStream({ autoClose: false })) digest.update(chunk);
        const after = await file.stat();
        if (
          before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs ||
          before.ctimeMs !== after.ctimeMs
        ) {
          throw new Error('A Git file changed during checkpoint capture.');
        }
        feedFramed(hash, path, `file:${digest.digest('hex')}`);
      } finally {
        await file.close();
      }
    } else {
      feedFramed(hash, path, 'nonfile');
    }
  }
  const [afterHead, afterIndex, afterUntracked] = await Promise.all([
    readHead(),
    readIndex(),
    readUntracked(),
  ]);
  if (
    afterHead !== headSha ||
    afterIndex.stdout !== idx.stdout ||
    afterUntracked.stdout !== extra.stdout
  ) {
    throw new Error('Git changed during checkpoint capture. Try again with a stable checkout.');
  }
  return { headSha, treeStateHash: hash.digest('hex') };
}

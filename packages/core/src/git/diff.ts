import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  GitError,
  isBinaryBuffer,
  isPathInsideRoot,
  type RunGitOptions,
  runGit,
  validateGitRef,
  validateRelativeRepoPath,
} from './git.js';

const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface FileVersions {
  head: string | null;
  working: string | null;
}

export interface GetFileVersionsOptions extends RunGitOptions {
  maxFileBytes?: number;
}

export interface DiffNumstatEntry {
  path: string;
  origPath?: string;
  added: number | null;
  removed: number | null;
  isBinary: boolean;
}

export interface GetDiffNumstatOptions extends RunGitOptions {
  base?: string;
  cached?: boolean;
}

export interface GetUnifiedDiffOptions extends RunGitOptions {
  base?: string;
  cached?: boolean;
  paths?: string[];
  contextLines?: number;
}

/** Parses `git diff --numstat -z` output, including NUL-delimited rename entries and binary `-` markers. */
export function parseDiffNumstatZ(stdout: string): DiffNumstatEntry[] {
  const entries: DiffNumstatEntry[] = [];
  if (stdout.length === 0) {
    return entries;
  }

  const tokens = stdout.split('\0');
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined || token.length === 0) {
      i += 1;
      continue;
    }

    const tab1 = token.indexOf('\t');
    const tab2 = tab1 === -1 ? -1 : token.indexOf('\t', tab1 + 1);
    if (tab1 === -1 || tab2 === -1) {
      i += 1;
      continue;
    }

    const addedStr = token.slice(0, tab1);
    const removedStr = token.slice(tab1 + 1, tab2);
    const rest = token.slice(tab2 + 1);

    const isBinary = addedStr === '-' || removedStr === '-';
    const parsedAdded = isBinary ? null : Number.parseInt(addedStr, 10);
    const parsedRemoved = isBinary ? null : Number.parseInt(removedStr, 10);
    const added = parsedAdded !== null && Number.isFinite(parsedAdded) ? parsedAdded : null;
    const removed = parsedRemoved !== null && Number.isFinite(parsedRemoved) ? parsedRemoved : null;

    if (rest.length === 0) {
      const origPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 3;
      if (newPath !== undefined && newPath.length > 0) {
        entries.push({
          path: newPath,
          ...(origPath !== undefined && origPath.length > 0 ? { origPath } : {}),
          added,
          removed,
          isBinary,
        });
      }
      continue;
    }

    entries.push({
      path: rest,
      added,
      removed,
      isBinary,
    });
    i += 1;
  }

  entries.sort((a, b) => compareCodePoints(a.path, b.path));
  return entries;
}

/** Returns per-file line diff statistics via `git diff --numstat -z -M`. */
export async function getDiffNumstat(
  repoRoot: string,
  options: GetDiffNumstatOptions = {},
): Promise<DiffNumstatEntry[]> {
  const args = ['diff', '--numstat', '-z', '-M'];
  if (options.cached) {
    args.push('--cached');
  }
  if (options.base !== undefined) {
    const validatedBase = validateGitRef(options.base);
    args.push('--end-of-options', validatedBase);
  }

  const res = await runGit(repoRoot, args, options);
  return parseDiffNumstatZ(res.stdout);
}

/** Returns a unified diff string, optionally scoped to `base`, `--cached`, `contextLines`, and `paths`. */
export async function getUnifiedDiff(
  repoRoot: string,
  options: GetUnifiedDiffOptions = {},
): Promise<string> {
  const args = ['diff', '-M'];
  if (options.cached) {
    args.push('--cached');
  }
  if (options.contextLines !== undefined) {
    args.push(`-U${Math.max(0, Math.floor(options.contextLines))}`);
  }
  if (options.base !== undefined) {
    const validatedBase = validateGitRef(options.base);
    args.push('--end-of-options', validatedBase);
  }
  if (options.paths && options.paths.length > 0) {
    const validatedPaths = options.paths.map((p) => validateRelativeRepoPath(p));
    args.push('--', ...validatedPaths);
  }

  const res = await runGit(repoRoot, args, options);
  return res.stdout;
}

async function readHeadFileVersion(
  canonicalRoot: string,
  normalizedRelPath: string,
  maxFileBytes: number,
  options: RunGitOptions,
): Promise<string | null> {
  const res = await runGit(canonicalRoot, ['show', `HEAD:${normalizedRelPath}`], {
    ...options,
    maxStdoutBytes: maxFileBytes,
    allowNonZero: true,
  });

  if (res.code === 0) {
    if (res.truncated || res.stdout.slice(0, 8000).includes('\0')) {
      return null;
    }
    return res.stdout;
  }

  if (/not a git repository/i.test(res.stderr)) {
    throw new GitError('GIT_COMMAND_FAILED', `Not a Git repository: ${canonicalRoot}`, {
      exitCode: res.code,
      stderr: res.stderr,
    });
  }

  return null;
}

async function readWorkingFileVersion(
  canonicalRoot: string,
  targetPath: string,
  maxFileBytes: number,
): Promise<string | null> {
  try {
    await lstat(targetPath);
  } catch {
    return null;
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = await realpath(targetPath);
  } catch {
    return null;
  }

  if (!isPathInsideRoot(canonicalRoot, canonicalTarget)) {
    throw new GitError('PATH_ESCAPES', `File path escapes repository root: ${targetPath}`);
  }

  let fileStat: Awaited<ReturnType<typeof stat>>;
  try {
    fileStat = await stat(canonicalTarget);
  } catch {
    return null;
  }

  if (!fileStat.isFile() || fileStat.size > maxFileBytes) {
    return null;
  }

  const buf = await readFile(canonicalTarget);
  if (isBinaryBuffer(buf)) {
    return null;
  }

  return buf.toString('utf8');
}

/**
 * Reads `HEAD` and working-tree text versions of `relPath` inside `repoRoot`,
 * enforcing strict path-escape and symlink containment checks.
 */
export async function getFileVersions(
  repoRoot: string,
  relPath: string,
  options: GetFileVersionsOptions = {},
): Promise<FileVersions> {
  const normalizedPath = validateRelativeRepoPath(relPath);
  const canonicalRoot = await canonicalizeRepoPath(repoRoot);
  const targetPath = resolve(canonicalRoot, normalizedPath);

  if (!isPathInsideRoot(canonicalRoot, targetPath)) {
    throw new GitError('PATH_ESCAPES', `Path escapes repository root: ${relPath}`);
  }

  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const [head, working] = await Promise.all([
    readHeadFileVersion(canonicalRoot, normalizedPath, maxFileBytes, options),
    readWorkingFileVersion(canonicalRoot, targetPath, maxFileBytes),
  ]);

  return { head, working };
}

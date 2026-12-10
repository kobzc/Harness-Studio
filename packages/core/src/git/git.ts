import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { buildChildEnv } from '../proc/env.js';
import { resolveCommand } from '../proc/resolve-command.js';
import { type SafeChildResult, spawnSafe } from '../proc/run.js';

const DEFAULT_GIT_TIMEOUT_MS = 15_000;
const BINARY_SNIFF_BYTES = 8000;
const GIT_SHA_REGEX = /^[0-9a-f]{40,64}$/i;
const WINDOWS_DRIVE_REGEX = /^[A-Za-z]:/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional validation rejecting ASCII control chars in git refs
const CONTROL_OR_SPACE_REGEX = /[\x00-\x1f\x7f\s]/;

export type GitErrorCode =
  | 'GIT_NOT_FOUND'
  | 'GIT_COMMAND_FAILED'
  | 'GIT_TIMEOUT'
  | 'PATH_ESCAPES'
  | 'INVALID_WORKTREE'
  | 'INVALID_REF';

/** Domain error thrown by Git core operations with a stable machine-readable `code`. */
export class GitError extends Error {
  readonly code: GitErrorCode;
  readonly exitCode?: number | null;
  readonly stderr?: string;

  constructor(
    code: GitErrorCode,
    message: string,
    details?: { exitCode?: number | null; stderr?: string },
  ) {
    super(message);
    this.name = 'GitError';
    this.code = code;
    this.exitCode = details?.exitCode;
    this.stderr = details?.stderr;
  }
}

export interface RunGitOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  allowNonZero?: boolean;
  /** For local worktree admission, missing objects must remain local failures. */
  disableLazyFetch?: boolean;
}

export type RunGitResult = SafeChildResult;

/** Deterministic UTF-16/UTF-8 code-point ordering independent of system locale. */
export function compareCodePoints(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/**
 * Checks whether a buffer appears to be binary using Git's standard NUL-byte heuristic
 * over the first 8000 bytes.
 */
export function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, BINARY_SNIFF_BYTES);
  return buf.subarray(0, limit).includes(0);
}

/** Counts lines in a UTF-8 text buffer matching `git diff --numstat` semantics. */
export function countTextLines(buf: Buffer): number {
  if (buf.length === 0) {
    return 0;
  }
  let lines = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0a) {
      lines += 1;
    }
  }
  if (buf[buf.length - 1] !== 0x0a) {
    lines += 1;
  }
  return lines;
}

/**
 * Validates and normalizes a repository-relative path, rejecting traversal (`..`),
 * absolute paths, Windows drive prefixes, colons (`:`), and NUL/control characters.
 */
export function validateRelativeRepoPath(relPath: string): string {
  if (relPath.length === 0) {
    throw new GitError('PATH_ESCAPES', 'Repository path must not be empty');
  }
  if (relPath.includes('\0') || relPath.includes('\r') || relPath.includes('\n')) {
    throw new GitError('PATH_ESCAPES', 'Repository path contains illegal control characters');
  }
  if (WINDOWS_DRIVE_REGEX.test(relPath) || relPath.includes(':')) {
    throw new GitError(
      'PATH_ESCAPES',
      `Repository path must not contain drive or colon: ${relPath}`,
    );
  }
  if (relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw new GitError('PATH_ESCAPES', `Repository path must be relative: ${relPath}`);
  }

  const normalized = relPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.toLowerCase() === '.git'
    ) {
      throw new GitError('PATH_ESCAPES', `Repository path escapes or is not canonical: ${relPath}`);
    }
  }

  return normalized;
}

/**
 * Validates a Git revision/ref argument (e.g. `HEAD`, `main`, commit SHA),
 * rejecting option-flag injection (`-`), whitespace, NUL, and control characters.
 */
export function validateGitRef(ref: string): string {
  if (ref.length === 0 || ref.startsWith('-') || CONTROL_OR_SPACE_REGEX.test(ref)) {
    throw new GitError('INVALID_REF', `Invalid Git ref: ${JSON.stringify(ref)}`);
  }
  return ref;
}

/** Returns true when `candidatePath` is strictly contained within `rootDir`. */
export function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
  const rel = relative(rootDir, candidatePath);
  if (rel.length === 0) {
    return false;
  }
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../')) {
    return false;
  }
  return !isAbsolute(rel);
}

/** Resolves a filesystem path to its canonical realpath when it exists, or `path.resolve` otherwise. */
export async function canonicalizeRepoPath(targetPath: string): Promise<string> {
  const resolved = resolve(targetPath);
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

/** Compares two canonical paths respecting Windows case-insensitivity. */
export function sameFilesystemPath(a: string, b: string): boolean {
  if (process.platform === 'win32') {
    return a.toLowerCase() === b.toLowerCase();
  }
  return a === b;
}

/**
 * Executes Git strictly via `resolveCommand('git')` + `spawnSafe` (never `shell: true`),
 * always passing `-c core.quotepath=false` so UTF-8 paths with accents are preserved verbatim,
 * and `-c safe.bareRepository=explicit` so a bare repo laid out inside a project subfolder is never discovered.
 */
export async function runGit(
  cwd: string,
  args: string[],
  options: RunGitOptions = {},
): Promise<RunGitResult> {
  const childEnv = buildChildEnv(options.env ?? process.env, {
    LC_ALL: 'C',
    LANG: 'C',
    ...(options.disableLazyFetch ? { GIT_NO_LAZY_FETCH: '1' } : {}),
  });
  let gitCmd: Awaited<ReturnType<typeof resolveCommand>>;
  try {
    gitCmd = await resolveCommand('git', childEnv);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GitError('GIT_NOT_FOUND', `Unable to resolve git executable: ${detail}`);
  }

  const child = spawnSafe(
    gitCmd,
    ['-c', 'core.quotepath=false', '-c', 'safe.bareRepository=explicit', ...args],
    {
      cwd,
      env: childEnv,
      timeoutMs: options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
      maxStdoutBytes: options.maxStdoutBytes,
    },
  );

  const result = await child.result;
  if (result.timedOut) {
    throw new GitError('GIT_TIMEOUT', `git ${args[0] ?? ''} timed out`, {
      exitCode: result.code,
      stderr: result.stderr,
    });
  }

  if (!options.allowNonZero && result.code !== 0) {
    const detail = result.stderr.trim() || `exit code ${String(result.code)}`;
    throw new GitError('GIT_COMMAND_FAILED', `git ${args[0] ?? ''} failed: ${detail}`, {
      exitCode: result.code,
      stderr: result.stderr,
    });
  }

  return result;
}

/**
 * Returns the current `HEAD` commit SHA, or `null` when the repository has an unborn `HEAD`
 * (no commits yet). Throws `GitError` if `cwd` is not a Git repository.
 */
export async function getHeadSha(cwd: string, options: RunGitOptions = {}): Promise<string | null> {
  const res = await runGit(cwd, ['rev-parse', '--verify', 'HEAD'], {
    ...options,
    allowNonZero: true,
  });

  if (res.code === 0) {
    const sha = res.stdout.trim().toLowerCase();
    return GIT_SHA_REGEX.test(sha) ? sha : null;
  }

  if (/not a git repository/i.test(res.stderr)) {
    throw new GitError('GIT_COMMAND_FAILED', `Not a Git repository: ${cwd}`, {
      exitCode: res.code,
      stderr: res.stderr,
    });
  }

  if (
    /Needed a single revision|unknown revision|ambiguous argument 'HEAD'|not a valid object name/i.test(
      res.stderr,
    )
  ) {
    return null;
  }

  throw new GitError(
    'GIT_COMMAND_FAILED',
    `Failed to resolve HEAD SHA: ${res.stderr.trim() || `exit code ${String(res.code)}`}`,
    {
      exitCode: res.code,
      stderr: res.stderr,
    },
  );
}

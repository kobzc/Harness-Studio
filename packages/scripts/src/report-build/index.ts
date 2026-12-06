import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readlink, realpath, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type {
  FileChange,
  FileChangeKind,
  SpecItemStatus,
  Task,
  VerifyResult,
  VerifyStatus,
} from '@hs/protocol';
import { canonicalizePath, isPathInsideRepo } from '../verify-bundle/config.js';
import { buildSafeVerifyEnv } from '../verify-bundle/index.js';
import {
  type ReportJson,
  type ReportSpecTotals,
  type ReportTaskMetadata,
  renderReportMarkdown,
} from './render-md.js';
import { extractSymbols, isSupportedSymbolFile, type SymbolExtractionResult } from './symbols.js';

export {
  type ReportJson,
  type ReportSpecTotals,
  type ReportTaskMetadata,
  renderReportMarkdown,
} from './render-md.js';
export {
  type ExtractedSymbol,
  extractSymbols,
  HEURISTIC_REGEX_DISCLAIMER,
  isSupportedSymbolFile,
  type SymbolExtractionResult,
  type SymbolKind,
  type SymbolLanguage,
} from './symbols.js';

export const SUMMARY_TOKEN_TARGET = 120;

const DEFAULT_GIT_TIMEOUT_MS = 15_000;
const MAX_SYMBOL_FILE_BYTES = 512 * 1024;
const MAX_SYMBOL_FILES = 50;
const GIT_SHA_REGEX = /^[0-9a-f]{40,64}$/i;

export interface BuildReportInput {
  projectName: string;
  task?: Pick<Task, 'id' | 'title' | 'class' | 'specRef' | 'baseSha' | 'baselineChanges'> | null;
  baseRef?: string | null;
  headSha: string | null;
  treeStateHash: string;
  changes: readonly FileChange[];
  untracked?: readonly string[];
  baselineChanges?: readonly FileChange[];
  verification?: VerifyResult | null;
  specItems?: readonly SpecItemStatus[];
  fileContents?: Readonly<Record<string, string>>;
  summary?: string;
  generatedAt?: string;
}

export interface BuiltReport {
  markdown: string;
  json: ReportJson;
}

export interface ReportFromRepoDeps {
  getHeadSha?: (repoRoot: string, env: Record<string, string>) => Promise<string | null>;
  treeStateHash?: (repoRoot: string, env: Record<string, string>) => Promise<string>;
  getGitStatus?: (repoRoot: string, env: Record<string, string>) => Promise<FileChange[]>;
  listUntrackedFiles?: (repoRoot: string, env: Record<string, string>) => Promise<string[]>;
  now?: () => Date;
}

export interface BuildReportFromRepoOptions {
  repoRoot: string;
  projectName?: string;
  task?: BuildReportInput['task'];
  baseRef?: string | null;
  baselineChanges?: readonly FileChange[];
  verification?: VerifyResult | null;
  specItems?: readonly SpecItemStatus[];
  summary?: string;
  generatedAt?: string;
  baseEnv?: NodeJS.ProcessEnv;
  deps?: ReportFromRepoDeps;
}

function compareCodePoints(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/** Deterministic whitespace token estimator used for the 120-token conciseness target. */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return trimmed.split(/\s+/).filter((tok) => tok.length > 0).length;
}

function fileChangesMatch(a: FileChange, b: FileChange): boolean {
  return (
    a.path === b.path &&
    a.kind === b.kind &&
    a.added === b.added &&
    a.removed === b.removed &&
    (a.origPath ?? null) === (b.origPath ?? null)
  );
}

/**
 * Selects tracked (non-untracked) changes attributable to the task, excluding untouched
 * pre-existing baseline changes while preserving baseline files edited further during the task.
 */
export function selectTaskChanges(
  changes: readonly FileChange[],
  baselineChanges: readonly FileChange[],
): FileChange[] {
  const baselineByPath = new Map<string, FileChange>();
  for (const entry of baselineChanges) {
    baselineByPath.set(entry.path, entry);
  }

  return changes
    .filter((change) => {
      if (change.kind === 'untracked') {
        return false;
      }
      const baselineMatch = baselineByPath.get(change.path);
      if (baselineMatch && fileChangesMatch(change, baselineMatch)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => compareCodePoints(a.path, b.path));
}

function summarizeSpecItems(items: readonly SpecItemStatus[]): ReportSpecTotals {
  let doneVerified = 0;
  let doneUnverified = 0;
  let verifiedStale = 0;
  let pending = 0;

  for (const item of items) {
    if (item.status === 'done_verified') {
      doneVerified += 1;
    } else if (item.status === 'done_unverified') {
      doneUnverified += 1;
    } else if (item.status === 'verified_stale') {
      verifiedStale += 1;
    } else {
      pending += 1;
    }
  }

  return {
    total: items.length,
    doneVerified,
    doneUnverified,
    verifiedStale,
    pending,
  };
}

function isVerificationStale(
  verification: VerifyResult,
  currentTreeStateHash: string,
  currentHeadSha: string | null,
): boolean {
  if (verification.status === 'stale') {
    return true;
  }
  if (
    verification.treeStateHash !== currentTreeStateHash ||
    verification.treeStateHashAfter !== currentTreeStateHash
  ) {
    return true;
  }
  if (
    currentHeadSha !== null &&
    verification.headSha.length > 0 &&
    verification.headSha !== 'UNBORN' &&
    verification.headSha.toLowerCase() !== currentHeadSha.toLowerCase()
  ) {
    return true;
  }
  return false;
}

/**
 * Builds a deterministic post-task report (`markdown` + structured `json`).
 *
 * Guarantees:
 * - Strictly separates task changes from pre-existing baseline changes;
 * - Always renders untracked files in their own dedicated section;
 * - Marks verification runs on outdated `treeStateHash` or `HEAD` as `stale`;
 * - Flags summaries exceeding 120 tokens as over target and NEVER truncates them;
 * - Extracts code symbols explicitly labeled as `heuristic-regex`.
 */
export function buildReport(input: BuildReportInput): BuiltReport {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const summary = input.summary ?? '';
  const summaryTokenCount = estimateTokens(summary);
  const summaryOverTarget = summaryTokenCount > SUMMARY_TOKEN_TARGET;

  // Collect untracked files deterministically from both `untracked` and `changes`.
  const untrackedSet = new Set<string>();
  for (const relPath of input.untracked ?? []) {
    if (relPath.length > 0) {
      untrackedSet.add(relPath);
    }
  }
  for (const change of input.changes) {
    if (change.kind === 'untracked' && change.path.length > 0) {
      untrackedSet.add(change.path);
    }
  }
  const untracked = Array.from(untrackedSet).sort(compareCodePoints);

  // Baseline changes (prefer explicit input.baselineChanges, fallback to task.baselineChanges)
  const rawBaseline = input.baselineChanges ?? input.task?.baselineChanges ?? [];
  const baselineChanges = [...rawBaseline].sort((a, b) => compareCodePoints(a.path, b.path));

  // Task changes: tracked (non-untracked) changes that are new or changed beyond baseline
  const taskChanges = selectTaskChanges(input.changes, baselineChanges);
  const taskChangePaths = new Set(taskChanges.map((change) => change.path));

  // Heuristic regex symbol extraction strictly scoped to task changes (never untouched baseline files)
  const symbols: SymbolExtractionResult[] = [];
  if (input.fileContents) {
    const sortedPaths = Object.keys(input.fileContents)
      .filter((filePath) => taskChangePaths.has(filePath))
      .sort(compareCodePoints);
    for (const filePath of sortedPaths) {
      const content = input.fileContents[filePath];
      if (content === undefined) {
        continue;
      }
      const extracted = extractSymbols(content, filePath);
      if (extracted.symbols.length > 0) {
        symbols.push(extracted);
      }
    }
  }

  // Verification status & staleness check
  const verification = input.verification ?? null;
  let verificationStale = false;
  let verificationEffectiveStatus: VerifyStatus | 'missing' = 'missing';
  if (verification) {
    verificationStale = isVerificationStale(verification, input.treeStateHash, input.headSha);
    verificationEffectiveStatus = verificationStale ? 'stale' : verification.status;
  }

  // Spec checklist sorted deterministically
  const specItems = [...(input.specItems ?? [])].sort((a, b) => {
    const fileCmp = compareCodePoints(a.file, b.file);
    if (fileCmp !== 0) {
      return fileCmp;
    }
    if (a.line !== b.line) {
      return a.line - b.line;
    }
    return compareCodePoints(a.id, b.id);
  });
  const specTotals = summarizeSpecItems(specItems);

  const taskMeta: ReportTaskMetadata | null = input.task
    ? {
        id: input.task.id,
        title: input.task.title,
        class: input.task.class,
        specRef: input.task.specRef,
        baseSha: input.task.baseSha,
      }
    : null;

  const baseRef = input.baseRef ?? input.task?.baseSha ?? null;

  const json: ReportJson = {
    projectName: input.projectName,
    task: taskMeta,
    baseRef,
    headSha: input.headSha,
    treeStateHash: input.treeStateHash,
    generatedAt,
    summary,
    summaryTokenCount,
    summaryTokenTarget: SUMMARY_TOKEN_TARGET,
    summaryOverTarget,
    taskChanges,
    baselineChanges,
    untracked,
    symbols,
    verification,
    verificationStale,
    verificationEffectiveStatus,
    specItems,
    specTotals,
  };

  const markdown = renderReportMarkdown(json);
  return { markdown, json };
}

async function runStandaloneGit(
  cwd: string,
  args: string[],
  env: Record<string, string>,
  allowNonZero = false,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const gitEnv: Record<string, string> = {
    ...env,
    LC_ALL: 'C',
    LANG: 'C',
  };

  return new Promise((resolveDone, rejectDone) => {
    const child = spawn('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      env: gitEnv,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        rejectDone(new Error(`git ${args[0] ?? ''} timed out`));
      }
    }, DEFAULT_GIT_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdoutChunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    });

    child.once('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        rejectDone(err);
      }
    });

    child.once('close', (code) => {
      clearTimeout(timer);
      if (settled) {
        return;
      }
      settled = true;
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (!allowNonZero && code !== 0) {
        rejectDone(new Error(`git ${args[0] ?? ''} failed: ${stderr.trim() || String(code)}`));
        return;
      }
      resolveDone({ code, stdout, stderr });
    });
  });
}

async function standaloneGetHeadSha(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string | null> {
  const res = await runStandaloneGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], env, true);
  if (res.code === 0) {
    const sha = res.stdout.trim().toLowerCase();
    return GIT_SHA_REGEX.test(sha) ? sha : null;
  }
  if (/not a git repository/i.test(res.stderr)) {
    throw new Error(`Not a Git repository: ${repoRoot}`);
  }
  return null;
}

async function standaloneListUntracked(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string[]> {
  const res = await runStandaloneGit(
    repoRoot,
    ['ls-files', '--others', '--exclude-standard', '-z'],
    env,
  );
  if (res.stdout.length === 0) {
    return [];
  }
  return res.stdout
    .split('\0')
    .filter((entry) => entry.length > 0)
    .sort(compareCodePoints);
}

function feedFramed(hash: ReturnType<typeof createHash>, label: string, payload: string): void {
  hash.update(label, 'utf8');
  hash.update('\0');
  hash.update(String(Buffer.byteLength(payload, 'utf8')), 'utf8');
  hash.update('\0');
  hash.update(payload, 'utf8');
  hash.update('\0');
}

async function hashWorkingEntry(
  canonicalRoot: string,
  relPath: string,
): Promise<{ status: string; size: number; digest: string }> {
  const targetPath = resolve(canonicalRoot, relPath);
  if (!isPathInsideRepo(canonicalRoot, targetPath, false)) {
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
    if (!isPathInsideRepo(canonicalRoot, realTarget, false)) {
      return { status: 'OUTSIDE', size: 0, digest: '' };
    }
    const content = await readFile(realTarget);
    const digest = createHash('sha256').update(content).digest('hex');
    return { status: 'FILE', size: content.length, digest };
  } catch {
    return { status: 'MISSING', size: 0, digest: '' };
  }
}

async function standaloneTreeStateHash(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string> {
  const canonicalRoot = await canonicalizePath(repoRoot);
  const [headSha, cachedRaw, cachedDiff, wtRaw, wtDiff, wtNames, untracked] = await Promise.all([
    standaloneGetHeadSha(canonicalRoot, env),
    runStandaloneGit(canonicalRoot, ['diff', '--cached', '--raw', '-z'], env),
    runStandaloneGit(canonicalRoot, ['diff', '--cached'], env),
    runStandaloneGit(canonicalRoot, ['diff', '--raw', '-z'], env),
    runStandaloneGit(canonicalRoot, ['diff'], env),
    runStandaloneGit(canonicalRoot, ['diff', '--name-only', '-z'], env),
    standaloneListUntracked(canonicalRoot, env),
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

function mapPorcelainKind(xy: string): FileChangeKind {
  const x = xy[0] ?? '.';
  const y = xy[1] ?? '.';
  if (x === 'A' && y === 'D') {
    return 'deleted';
  }
  if (x === 'A') {
    return 'added';
  }
  if (x === 'D' || y === 'D') {
    return 'deleted';
  }
  return 'modified';
}

async function standaloneGitStatus(
  repoRoot: string,
  env: Record<string, string>,
): Promise<FileChange[]> {
  const res = await runStandaloneGit(
    repoRoot,
    ['status', '--porcelain=v2', '-z', '--untracked-files=all'],
    env,
  );
  if (res.stdout.length === 0) {
    return [];
  }

  const tokens = res.stdout.split('\0');
  const changes: FileChange[] = [];
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (!token) {
      i += 1;
      continue;
    }

    if (token.startsWith('1 ')) {
      const parts = token.split(' ');
      const xy = parts[1] ?? '..';
      const path = parts.slice(8).join(' ');
      if (path.length > 0) {
        changes.push({
          path,
          kind: mapPorcelainKind(xy),
          added: null,
          removed: null,
          lastAgent: null,
        });
      }
      i += 1;
      continue;
    }

    if (token.startsWith('2 ')) {
      const parts = token.split(' ');
      const xy = parts[1] ?? '..';
      const score = parts[8] ?? '';
      const path = parts.slice(9).join(' ');
      const origPath = tokens[i + 1];
      const isRename = score.startsWith('R') || xy.includes('R');
      if (path.length > 0) {
        changes.push({
          path,
          ...(isRename && origPath ? { origPath } : {}),
          kind: isRename ? 'renamed' : 'added',
          added: null,
          removed: null,
          lastAgent: null,
        });
      }
      i += 2;
      continue;
    }

    if (token.startsWith('u ')) {
      const parts = token.split(' ');
      const path = parts.slice(10).join(' ');
      if (path.length > 0) {
        changes.push({ path, kind: 'conflicted', added: null, removed: null, lastAgent: null });
      }
      i += 1;
      continue;
    }

    if (token.startsWith('? ')) {
      const path = token.slice(2);
      if (path.length > 0) {
        changes.push({ path, kind: 'untracked', added: null, removed: null, lastAgent: null });
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  changes.sort((a, b) => compareCodePoints(a.path, b.path));
  return changes;
}

async function readSafeSourceFiles(
  canonicalRoot: string,
  taskChanges: readonly FileChange[],
): Promise<Record<string, string>> {
  const contents: Record<string, string> = {};
  const candidates = taskChanges
    .filter((c) => c.kind !== 'deleted' && c.kind !== 'untracked' && isSupportedSymbolFile(c.path))
    .map((c) => c.path)
    .sort(compareCodePoints)
    .slice(0, MAX_SYMBOL_FILES);

  for (const relPath of candidates) {
    const targetPath = resolve(canonicalRoot, relPath);
    if (!isPathInsideRepo(canonicalRoot, targetPath, false)) {
      continue;
    }
    try {
      const realTarget = await realpath(targetPath);
      if (!isPathInsideRepo(canonicalRoot, realTarget, false)) {
        continue;
      }
      const info = await stat(realTarget);
      if (!info.isFile() || info.size > MAX_SYMBOL_FILE_BYTES) {
        continue;
      }
      const buf = await readFile(realTarget);
      if (buf.subarray(0, Math.min(buf.length, 8000)).includes(0)) {
        continue;
      }
      contents[relPath] = buf.toString('utf8');
    } catch {
      // Skip unreadable files without failing report generation
    }
  }

  return contents;
}

/**
 * Standalone helper for building a deterministic report directly from a Git repository
 * without importing `@hs/core`.
 */
export async function buildReportFromRepo(
  options: BuildReportFromRepoOptions,
): Promise<BuiltReport> {
  const canonicalRoot = await canonicalizePath(options.repoRoot);
  const env = buildSafeVerifyEnv(options.baseEnv ?? process.env);
  const deps = options.deps ?? {};

  const getHeadShaFn = deps.getHeadSha ?? standaloneGetHeadSha;
  const treeStateHashFn = deps.treeStateHash ?? standaloneTreeStateHash;
  const getGitStatusFn = deps.getGitStatus ?? standaloneGitStatus;
  const listUntrackedFn = deps.listUntrackedFiles ?? standaloneListUntracked;
  const now = deps.now ?? (() => new Date());

  const [headSha, currentTreeHash, changes, untracked] = await Promise.all([
    getHeadShaFn(canonicalRoot, env),
    treeStateHashFn(canonicalRoot, env),
    getGitStatusFn(canonicalRoot, env),
    listUntrackedFn(canonicalRoot, env),
  ]);

  const baselineChanges = options.baselineChanges ?? options.task?.baselineChanges ?? [];
  const taskChanges = selectTaskChanges(changes, baselineChanges);
  const fileContents = await readSafeSourceFiles(canonicalRoot, taskChanges);

  return buildReport({
    projectName: options.projectName ?? basename(canonicalRoot),
    task: options.task,
    baseRef: options.baseRef,
    headSha,
    treeStateHash: currentTreeHash,
    changes,
    untracked,
    baselineChanges: options.baselineChanges,
    verification: options.verification,
    specItems: options.specItems,
    fileContents,
    summary: options.summary,
    generatedAt: options.generatedAt ?? now().toISOString(),
  });
}

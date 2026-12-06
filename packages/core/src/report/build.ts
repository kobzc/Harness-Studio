import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { FileChange, SpecItemStatus, Task, VerifyResult } from '@hs/protocol';
import { buildReport, type ReportJson } from '@hs/scripts';
import type { Repositories } from '../db/repos/index.js';
import { getDiffNumstat } from '../git/diff.js';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  getHeadSha,
  isBinaryBuffer,
  isPathInsideRoot,
  validateGitRef,
} from '../git/git.js';
import { getGitStatus } from '../git/status.js';
import { listUntrackedFiles, treeStateHash } from '../git/tree-hash.js';
import { getProjectSpecStatus } from '../spec/status.js';

const MAX_SYMBOL_FILE_BYTES = 512 * 1024;
const MAX_SYMBOL_FILES = 50;

export type ReportBuildErrorCode = 'PROJECT_NOT_FOUND' | 'TASK_NOT_FOUND';

/** Domain error thrown during core report assembly. */
export class ReportBuildError extends Error {
  readonly code: ReportBuildErrorCode;

  constructor(code: ReportBuildErrorCode, message: string) {
    super(message);
    this.name = 'ReportBuildError';
    this.code = code;
  }
}

export interface BuildProjectReportOptions {
  repoRoot: string;
  projectId?: string;
  projectName?: string;
  taskId?: string;
  base?: string;
  summary?: string;
  repos?: Repositories;
  env?: NodeJS.ProcessEnv;
  generatedAt?: string;
}

export interface ProjectReportResult {
  markdown: string;
  json: Record<string, unknown>;
  report: ReportJson;
}

async function readSafeRepoSourceFiles(
  canonicalRoot: string,
  changes: readonly FileChange[],
): Promise<Record<string, string>> {
  const contents: Record<string, string> = {};
  const candidates = changes
    .filter((c) => c.kind !== 'deleted' && c.kind !== 'untracked')
    .map((c) => c.path)
    .sort(compareCodePoints)
    .slice(0, MAX_SYMBOL_FILES);

  for (const relPath of candidates) {
    const targetPath = resolve(canonicalRoot, relPath);
    if (!isPathInsideRoot(canonicalRoot, targetPath)) {
      continue;
    }
    try {
      const realTarget = await realpath(targetPath);
      if (!isPathInsideRoot(canonicalRoot, realTarget)) {
        continue;
      }
      const info = await stat(realTarget);
      if (!info.isFile() || info.size > MAX_SYMBOL_FILE_BYTES) {
        continue;
      }
      const buf = await readFile(realTarget);
      if (isBinaryBuffer(buf)) {
        continue;
      }
      contents[relPath] = buf.toString('utf8');
    } catch {
      // Skip unreadable or vanished files without aborting report build
    }
  }

  return contents;
}

function mergeBaseDiffChanges(
  workingChanges: readonly FileChange[],
  baseDiffEntries: Awaited<ReturnType<typeof getDiffNumstat>>,
): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const change of workingChanges) {
    byPath.set(change.path, change);
  }
  for (const entry of baseDiffEntries) {
    if (!byPath.has(entry.path)) {
      byPath.set(entry.path, {
        path: entry.path,
        ...(entry.origPath !== undefined ? { origPath: entry.origPath } : {}),
        kind: entry.origPath !== undefined ? 'renamed' : 'modified',
        added: entry.added,
        removed: entry.removed,
        lastAgent: null,
      });
    }
  }
  return Array.from(byPath.values()).sort((a, b) => compareCodePoints(a.path, b.path));
}

/**
 * Gathers Git status, untracked files, treeStateHash, task baseline, latest verification run,
 * Spec checklist status, and safe source snippets, then builds a deterministic report via `@hs/scripts`.
 */
export async function buildProjectReport(
  options: BuildProjectReportOptions,
): Promise<ProjectReportResult> {
  const validatedBase = options.base !== undefined ? validateGitRef(options.base) : undefined;
  const canonicalRoot = await canonicalizeRepoPath(options.repoRoot);

  let projectName = options.projectName ?? basename(canonicalRoot);
  let task: Task | null = null;
  let verification: VerifyResult | null = null;
  let resolvedProjectId: string | null = null;

  if (options.projectId !== undefined && options.repos !== undefined) {
    const project = options.repos.projects.getById(options.projectId);
    if (!project) {
      throw new ReportBuildError('PROJECT_NOT_FOUND', `Project not found: ${options.projectId}`);
    }
    projectName = options.projectName ?? project.name;
    resolvedProjectId = project.id;

    if (options.taskId !== undefined) {
      const foundTask = options.repos.tasks.getById(options.taskId);
      if (!foundTask || foundTask.projectId !== project.id) {
        throw new ReportBuildError(
          'TASK_NOT_FOUND',
          `Task not found in project: ${options.taskId}`,
        );
      }
      task = foundTask;
    }

    const latestRun =
      (options.taskId !== undefined
        ? options.repos.verification.getLatestForProject(project.id, options.taskId)
        : null) ?? options.repos.verification.getLatestForProject(project.id);
    verification = latestRun?.result ?? null;
  } else if (options.taskId !== undefined && options.repos !== undefined) {
    const foundTask = options.repos.tasks.getById(options.taskId);
    if (!foundTask) {
      throw new ReportBuildError('TASK_NOT_FOUND', `Task not found: ${options.taskId}`);
    }
    task = foundTask;
  }

  const [headSha, currentTreeHash, workingChanges, untracked, baseDiff, specItems] =
    await Promise.all([
      getHeadSha(canonicalRoot, { env: options.env }),
      treeStateHash(canonicalRoot, { env: options.env }),
      getGitStatus(canonicalRoot, { env: options.env }),
      listUntrackedFiles(canonicalRoot, { env: options.env }),
      validatedBase !== undefined
        ? getDiffNumstat(canonicalRoot, { base: validatedBase, env: options.env })
        : Promise.resolve(undefined),
      resolvedProjectId !== null && options.repos !== undefined
        ? getProjectSpecStatus({
            projectRoot: canonicalRoot,
            projectId: resolvedProjectId,
            verificationRepo: options.repos.verification,
            tasksRepo: options.repos.tasks,
            env: options.env,
          })
        : Promise.resolve<SpecItemStatus[]>([]),
    ]);

  const effectiveChanges =
    baseDiff !== undefined ? mergeBaseDiffChanges(workingChanges, baseDiff) : workingChanges;

  const fileContents = await readSafeRepoSourceFiles(canonicalRoot, effectiveChanges);

  const built = buildReport({
    projectName,
    task,
    baseRef: validatedBase ?? task?.baseSha ?? null,
    headSha,
    treeStateHash: currentTreeHash,
    changes: effectiveChanges,
    untracked,
    baselineChanges: task?.baselineChanges,
    verification,
    specItems,
    fileContents,
    summary: options.summary,
    generatedAt: options.generatedAt,
  });

  return {
    markdown: built.markdown,
    json: built.json as unknown as Record<string, unknown>,
    report: built.json,
  };
}

import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { SpecEvidence, SpecItemStatus, Task } from '@hs/protocol';
import type { TasksRepo } from '../db/repos/tasks.js';
import type { VerificationRepo, VerificationRunRecord } from '../db/repos/verification.js';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  getHeadSha,
  isPathInsideRoot,
} from '../git/git.js';
import { treeStateHash } from '../git/tree-hash.js';
import { loadProjectConfig, ProjectConfigError, resolveSpecFiles } from '../project/config.js';
import { type ParsedSpecItem, parseSpecMarkdown } from './parse.js';

export interface EvaluateSpecStatusInput {
  currentTreeStateHash: string;
  currentHeadSha: string | null;
  verificationRuns: readonly VerificationRunRecord[];
  tasks?: readonly Task[];
}

export interface GetProjectSpecStatusDeps {
  projectRoot: string;
  projectId: string;
  verificationRepo: VerificationRepo;
  tasksRepo?: TasksRepo;
  env?: NodeJS.ProcessEnv;
}

function runMatchesCurrentTree(
  run: VerificationRunRecord,
  currentTreeStateHash: string,
  currentHeadSha: string | null,
): boolean {
  const afterHash = run.treeStateHashAfter.length > 0 ? run.treeStateHashAfter : run.treeStateHash;
  if (run.treeStateHash !== currentTreeStateHash || afterHash !== currentTreeStateHash) {
    return false;
  }

  if (currentHeadSha !== null && run.headSha.length > 0 && run.headSha !== 'UNBORN') {
    return run.headSha.toLowerCase() === currentHeadSha.toLowerCase();
  }

  return true;
}

function toSpecEvidence(run: VerificationRunRecord): SpecEvidence {
  return {
    runId: run.id,
    headSha: run.headSha,
    at: run.endedAt,
  };
}

/**
 * Evaluates evidence-bound statuses (`pending`, `done_unverified`, `done_verified`, `verified_stale`)
 * for parsed Spec items against current tree state and recorded verification runs.
 */
export function evaluateSpecStatus(
  items: readonly ParsedSpecItem[],
  input: EvaluateSpecStatusInput,
): SpecItemStatus[] {
  const taskSpecRefById = new Map<string, string | null>();
  for (const task of input.tasks ?? []) {
    taskSpecRefById.set(task.id, task.specRef);
  }

  // Only `passed` runs can serve as verification evidence, ordered newest first.
  const passedRuns = input.verificationRuns
    .filter((run) => run.status === 'passed')
    .sort((a, b) => compareCodePoints(b.endedAt, a.endedAt));

  return items.map((item): SpecItemStatus => {
    if (!item.checked) {
      return {
        ...item,
        status: 'pending',
      };
    }

    const eligibleRuns = passedRuns.filter((run) => {
      if (run.taskId === null) {
        return true;
      }
      if (!taskSpecRefById.has(run.taskId)) {
        return false;
      }
      const taskSpecRef = taskSpecRefById.get(run.taskId);
      return taskSpecRef === null || taskSpecRef === item.id;
    });

    if (eligibleRuns.length === 0) {
      return {
        ...item,
        status: 'done_unverified',
      };
    }

    const freshRun = eligibleRuns.find((run) =>
      runMatchesCurrentTree(run, input.currentTreeStateHash, input.currentHeadSha),
    );
    if (freshRun) {
      return {
        ...item,
        status: 'done_verified',
        evidence: toSpecEvidence(freshRun),
      };
    }

    const latestRun = eligibleRuns[0];
    if (!latestRun) {
      return {
        ...item,
        status: 'done_unverified',
      };
    }

    return {
      ...item,
      status: 'verified_stale',
      evidence: toSpecEvidence(latestRun),
    };
  });
}

/**
 * Loads project configuration, parses all resolved Spec files, computes current Git `treeStateHash`,
 * and returns evidence-bound `SpecItemStatus[]` for the project.
 */
export async function getProjectSpecStatus(
  deps: GetProjectSpecStatusDeps,
): Promise<SpecItemStatus[]> {
  const canonicalRoot = await canonicalizeRepoPath(deps.projectRoot);
  const config = await loadProjectConfig(canonicalRoot);
  const specFiles = await resolveSpecFiles(canonicalRoot, config);

  if (specFiles.length === 0) {
    return [];
  }

  const parsedItems: ParsedSpecItem[] = [];
  for (const relPath of specFiles) {
    const targetPath = resolve(canonicalRoot, relPath);
    const realTarget = await realpath(targetPath);
    if (!isPathInsideRoot(canonicalRoot, realTarget)) {
      throw new ProjectConfigError('PATH_ESCAPES', `Spec file escapes project root: ${relPath}`);
    }
    const content = await readFile(realTarget, 'utf8');
    parsedItems.push(...parseSpecMarkdown(content, relPath));
  }

  const [currentTreeStateHash, currentHeadSha] = await Promise.all([
    treeStateHash(canonicalRoot, { env: deps.env }),
    getHeadSha(canonicalRoot, { env: deps.env }),
  ]);

  const verificationRuns = deps.verificationRepo.listByProject(deps.projectId);
  const tasks = deps.tasksRepo ? deps.tasksRepo.listByProject(deps.projectId) : [];

  return evaluateSpecStatus(parsedItems, {
    currentTreeStateHash,
    currentHeadSha,
    verificationRuns,
    tasks,
  });
}

import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ScriptInfo, SpecItemStatus } from '@hs/protocol';
import { applyRoutingFiles, runVerifyBundle } from '@hs/scripts';
import { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';
import { getDiffNumstat } from '../git/diff.js';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  getHeadSha,
  isPathInsideRoot,
} from '../git/git.js';
import { getGitStatus } from '../git/status.js';
import { treeStateHash } from '../git/tree-hash.js';
import { loadProjectConfig, ProjectConfigError, resolveSpecFiles } from '../project/config.js';
import { buildProjectReport } from '../report/build.js';
import {
  evaluateRoutingPolicyCoverage,
  RoutingService,
  RoutingServiceError,
} from '../routing/service.js';
import { type ParsedSpecItem, parseSpecMarkdown } from '../spec/parse.js';
import { evaluateSpecStatus, getProjectSpecStatus } from '../spec/status.js';
import { createCoreVerifyDeps } from '../verify/adapter.js';
import {
  type RegisteredScriptManifest,
  type ScriptExecutionContext,
  type ScriptExecutor,
  type ScriptManifest,
  toRegisteredManifest,
  toScriptInfo,
} from './manifest.js';

/** Registry of deterministic Script Registry manifests indexed by script ID. */
export class ScriptRegistry {
  private readonly manifests = new Map<string, RegisteredScriptManifest>();

  register<TInput extends Record<string, unknown>, TOutput>(
    manifest: ScriptManifest<TInput, TOutput>,
  ): void {
    const normalized = toRegisteredManifest(manifest);
    this.manifests.set(normalized.id, normalized);
  }

  has(id: string): boolean {
    return this.manifests.has(id);
  }

  get(id: string): RegisteredScriptManifest | undefined {
    return this.manifests.get(id);
  }

  list(): ScriptInfo[] {
    return Array.from(this.manifests.values())
      .sort((a, b) => compareCodePoints(a.id, b.id))
      .map(toScriptInfo);
  }

  listManifests(): RegisteredScriptManifest[] {
    return Array.from(this.manifests.values()).sort((a, b) => compareCodePoints(a.id, b.id));
  }
}

export const VerifyBundleInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    worktreePath: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
  })
  .strict();

export const VerifyBundleOutputSchema = z.object({
  headSha: z.string(),
  treeStateHash: z.string(),
  treeStateHashAfter: z.string(),
  status: z.enum(['passed', 'failed', 'stale', 'error']),
  steps: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['passed', 'failed', 'timeout', 'skipped']),
      exitCode: z.number().int().nullable(),
      ms: z.number().nonnegative(),
      tail: z.string(),
      rawRef: z.string(),
    }),
  ),
  untracked: z.array(z.string()),
  skipped: z.array(z.object({ step: z.string(), name: z.string() })),
  junitTotals: z
    .object({
      tests: z.number().int().nonnegative(),
      failures: z.number().int().nonnegative(),
      errors: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
    })
    .optional(),
  startedAt: z.string(),
  endedAt: z.string(),
});

export const ReportBuildInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    base: z.string().min(1).optional(),
    summary: z.string().optional(),
  })
  .strict();

export const ReportBuildOutputSchema = z.object({
  markdown: z.string(),
  json: z.record(z.string(), z.unknown()),
});

export const RoutingApplyInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    policy: z.record(z.string(), z.unknown()),
  })
  .strict();

export const RoutingApplyOutputSchema = z.object({
  policyVersion: z.number().int().positive(),
  activeRoutingMd: z.string(),
});

export const GitDiffSummaryInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    repoPath: z.string().min(1).optional(),
    base: z.string().min(1).optional(),
  })
  .strict();

export const GitDiffSummaryOutputSchema = z.object({
  headSha: z.string().nullable(),
  files: z.array(
    z.object({
      path: z.string(),
      origPath: z.string().optional(),
      kind: z.enum(['modified', 'added', 'deleted', 'renamed', 'untracked', 'conflicted']),
      added: z.number().int().nullable(),
      removed: z.number().int().nullable(),
      lastAgent: z.enum(['claude', 'codex', 'antigravity']).nullable().optional(),
    }),
  ),
  totals: z.object({
    files: z.number().int().nonnegative(),
    added: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
    untracked: z.number().int().nonnegative(),
  }),
  diffStats: z
    .array(
      z.object({
        path: z.string(),
        origPath: z.string().optional(),
        added: z.number().int().nullable(),
        removed: z.number().int().nullable(),
        isBinary: z.boolean(),
      }),
    )
    .optional(),
});

export const SpecStatusInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    projectRoot: z.string().min(1).optional(),
  })
  .strict();

export const SpecStatusOutputSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      checked: z.boolean(),
      file: z.string(),
      line: z.number().int().positive(),
      idStable: z.boolean(),
      status: z.enum(['done_verified', 'done_unverified', 'pending', 'verified_stale']),
      evidence: z
        .object({
          runId: z.string(),
          headSha: z.string(),
          at: z.string(),
        })
        .optional(),
    }),
  ),
  summary: z.object({
    total: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    doneVerified: z.number().int().nonnegative(),
    doneUnverified: z.number().int().nonnegative(),
    verifiedStale: z.number().int().nonnegative(),
  }),
});

export type VerifyBundleInput = z.infer<typeof VerifyBundleInputSchema>;
export type VerifyBundleOutput = z.infer<typeof VerifyBundleOutputSchema>;
export type ReportBuildInput = z.infer<typeof ReportBuildInputSchema>;
export type ReportBuildOutput = z.infer<typeof ReportBuildOutputSchema>;
export type RoutingApplyInput = z.infer<typeof RoutingApplyInputSchema>;
export type RoutingApplyOutput = z.infer<typeof RoutingApplyOutputSchema>;
export type GitDiffSummaryInput = z.infer<typeof GitDiffSummaryInputSchema>;
export type GitDiffSummaryOutput = z.infer<typeof GitDiffSummaryOutputSchema>;
export type SpecStatusInput = z.infer<typeof SpecStatusInputSchema>;
export type SpecStatusOutput = z.infer<typeof SpecStatusOutputSchema>;

export interface DefaultScriptRegistryOptions {
  repos?: Repositories;
  rawDir?: string;
  routingService?: RoutingService;
  executors?: {
    'verify.bundle'?: ScriptExecutor<VerifyBundleInput, VerifyBundleOutput>;
    'report.build'?: ScriptExecutor<ReportBuildInput, ReportBuildOutput>;
    'routing.apply'?: ScriptExecutor<RoutingApplyInput, RoutingApplyOutput>;
  };
}

function summarizeSpecItems(items: readonly SpecItemStatus[]): SpecStatusOutput['summary'] {
  let pending = 0;
  let doneVerified = 0;
  let doneUnverified = 0;
  let verifiedStale = 0;

  for (const item of items) {
    if (item.status === 'pending') {
      pending += 1;
    } else if (item.status === 'done_verified') {
      doneVerified += 1;
    } else if (item.status === 'done_unverified') {
      doneUnverified += 1;
    } else if (item.status === 'verified_stale') {
      verifiedStale += 1;
    }
  }

  return {
    total: items.length,
    pending,
    doneVerified,
    doneUnverified,
    verifiedStale,
  };
}

async function runStandaloneSpecStatus(
  projectRoot: string,
  env: Readonly<Record<string, string>>,
): Promise<SpecItemStatus[]> {
  const canonicalRoot = await canonicalizeRepoPath(projectRoot);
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
    treeStateHash(canonicalRoot, { env }),
    getHeadSha(canonicalRoot, { env }),
  ]);

  return evaluateSpecStatus(parsedItems, {
    currentTreeStateHash,
    currentHeadSha,
    verificationRuns: [],
    tasks: [],
  });
}

function assertProjectExists(projectId: string | undefined, repos: Repositories | undefined): void {
  if (!projectId || !repos) {
    return;
  }
  const project = repos.projects.getById(projectId);
  if (!project) {
    throw new Error(`Project not found: ${projectId}`);
  }
}

/**
 * Creates a `ScriptRegistry` pre-populated with all 5 built-in v0.1 scripts:
 * `verify.bundle`, `report.build`, `routing.apply`, `git.diff-summary`, and `spec.status`.
 */
export function createDefaultScriptRegistry(
  options: DefaultScriptRegistryOptions = {},
): ScriptRegistry {
  const registry = new ScriptRegistry();

  registry.register({
    id: 'verify.bundle',
    version: '0.1.0',
    description: 'Runs deterministic verification steps bound to HEAD SHA and treeStateHash',
    effects: { readOnly: true, writePaths: [] },
    limits: { timeoutS: 300, maxStdoutKb: 512 },
    policy: ['manual', 'event'],
    inputSchema: VerifyBundleInputSchema,
    outputSchema: VerifyBundleOutputSchema,
    executor: options.executors?.['verify.bundle'] ?? {
      kind: 'handler',
      async run(input: VerifyBundleInput, ctx: ScriptExecutionContext) {
        const repos = ctx.repos ?? options.repos;
        assertProjectExists(input.projectId, repos);
        return runVerifyBundle({
          repoRoot: ctx.cwd,
          runId: ctx.runId,
          rawDir: options.rawDir,
          baseEnv: ctx.env,
          deps: createCoreVerifyDeps(options.rawDir),
        });
      },
    },
  });

  registry.register({
    id: 'report.build',
    version: '0.1.0',
    description: 'Builds deterministic post-task markdown and JSON verification report',
    effects: { readOnly: true, writePaths: [] },
    limits: { timeoutS: 60, maxStdoutKb: 512 },
    policy: ['manual', 'n0'],
    inputSchema: ReportBuildInputSchema,
    outputSchema: ReportBuildOutputSchema,
    executor: options.executors?.['report.build'] ?? {
      kind: 'handler',
      async run(input: ReportBuildInput, ctx: ScriptExecutionContext) {
        const repos = ctx.repos ?? options.repos;
        const resolvedProjectId = input.projectId ?? ctx.projectId ?? undefined;
        assertProjectExists(resolvedProjectId, repos);
        const built = await buildProjectReport({
          repoRoot: ctx.cwd,
          projectId: resolvedProjectId,
          taskId: input.taskId,
          base: input.base,
          summary: input.summary,
          repos,
          env: ctx.env,
        });
        return {
          markdown: built.markdown,
          json: built.json,
        };
      },
    },
  });

  registry.register({
    id: 'routing.apply',
    version: '0.1.0',
    description: 'Applies validated routing policy and regenerates active-routing.md',
    effects: {
      readOnly: false,
      writePaths: [
        '.harness-studio/active-routing.md',
        'AGENTS.md',
        'CLAUDE.md',
        '.gemini/GEMINI.md',
      ],
    },
    limits: { timeoutS: 30, maxStdoutKb: 128 },
    policy: ['manual'],
    inputSchema: RoutingApplyInputSchema,
    outputSchema: RoutingApplyOutputSchema,
    executor: options.executors?.['routing.apply'] ?? {
      kind: 'handler',
      async run(input: RoutingApplyInput, ctx: ScriptExecutionContext) {
        const repos = ctx.repos ?? options.repos;
        const resolvedProjectId = input.projectId ?? ctx.projectId ?? undefined;
        assertProjectExists(resolvedProjectId, repos);

        if (resolvedProjectId !== undefined && (options.routingService || repos)) {
          const routingService =
            options.routingService ??
            (repos
              ? new RoutingService({
                  projectsRepo: repos.projects,
                  routingPoliciesRepo: repos.routingPolicies,
                  settingsRepo: repos.settings,
                })
              : null);
          if (routingService) {
            return routingService.apply(resolvedProjectId, input.policy);
          }
        }

        const applied = await applyRoutingFiles({
          projectRoot: ctx.cwd,
          policy: input.policy,
          version: 1,
          validateCoverage: (policyToCheck) => {
            const evaluation = evaluateRoutingPolicyCoverage(policyToCheck, {
              projectRoot: ctx.cwd,
              allowAdditionalBilling: false,
            });
            if (!evaluation.ok) {
              const primary = evaluation.violations[0];
              throw new RoutingServiceError(
                primary?.reason ?? 'coverage_unknown',
                primary?.message ?? 'Routing policy failed billing coverage check',
                {
                  reason: primary?.reason ?? 'coverage_unknown',
                  violations: evaluation.violations,
                },
              );
            }
          },
        });
        return {
          policyVersion: applied.policyVersion,
          activeRoutingMd: applied.activeRoutingMd,
        };
      },
    },
  });

  registry.register({
    id: 'git.diff-summary',
    version: '0.1.0',
    description: 'Summarizes changed files, line counts, and HEAD SHA for a Git repository',
    effects: { readOnly: true, writePaths: [] },
    limits: { timeoutS: 30, maxStdoutKb: 256 },
    policy: ['manual', 'n0'],
    inputSchema: GitDiffSummaryInputSchema,
    outputSchema: GitDiffSummaryOutputSchema,
    executor: {
      kind: 'handler',
      async run(input: GitDiffSummaryInput, ctx: ScriptExecutionContext) {
        const repos = ctx.repos ?? options.repos;
        assertProjectExists(input.projectId, repos);
        // Always execute against ctx.cwd so the executed directory matches the runner's read-only snapshot.
        const targetRepo = ctx.cwd;

        const [headSha, files, diffStats] = await Promise.all([
          getHeadSha(targetRepo, { env: ctx.env }),
          getGitStatus(targetRepo, { env: ctx.env }),
          input.base !== undefined
            ? getDiffNumstat(targetRepo, { base: input.base, env: ctx.env })
            : Promise.resolve(undefined),
        ]);

        let added = 0;
        let removed = 0;
        let untracked = 0;
        for (const file of files) {
          if (file.added !== null) {
            added += file.added;
          }
          if (file.removed !== null) {
            removed += file.removed;
          }
          if (file.kind === 'untracked') {
            untracked += 1;
          }
        }

        return {
          headSha,
          files,
          totals: {
            files: files.length,
            added,
            removed,
            untracked,
          },
          ...(diffStats !== undefined ? { diffStats } : {}),
        };
      },
    },
  });

  registry.register({
    id: 'spec.status',
    version: '0.1.0',
    description: 'Evaluates evidence-bound Spec checklist status for a project',
    effects: { readOnly: true, writePaths: [] },
    limits: { timeoutS: 30, maxStdoutKb: 256 },
    policy: ['manual', 'n0'],
    inputSchema: SpecStatusInputSchema,
    outputSchema: SpecStatusOutputSchema,
    executor: {
      kind: 'handler',
      async run(input: SpecStatusInput, ctx: ScriptExecutionContext) {
        const repos = ctx.repos ?? options.repos;

        let items: SpecItemStatus[];
        if (input.projectId !== undefined) {
          if (!repos) {
            throw new Error('Cannot resolve projectId without database repositories');
          }
          const project = repos.projects.getById(input.projectId);
          if (!project) {
            throw new Error(`Project not found: ${input.projectId}`);
          }
          // Always execute against ctx.cwd so the executed directory matches the runner's read-only snapshot.
          items = await getProjectSpecStatus({
            projectRoot: ctx.cwd,
            projectId: project.id,
            verificationRepo: repos.verification,
            tasksRepo: repos.tasks,
            env: ctx.env,
          });
        } else {
          items = await runStandaloneSpecStatus(ctx.cwd, ctx.env);
        }

        return {
          items,
          summary: summarizeSpecItems(items),
        };
      },
    },
  });

  return registry;
}

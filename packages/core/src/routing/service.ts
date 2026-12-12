import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_POLICY_YAML,
  migrateRoutingPolicy,
  type PlanId,
  PROVIDER_IDS,
  type ProviderId,
  ROUTING_CLASSES,
  ROUTING_ROLES,
  type RouteTarget,
  type RoutingPolicy,
  type RoutingPolicyV2,
  RoutingPolicyV2Schema,
} from '@hs/protocol';
import {
  ACTIVE_ROUTING_MD_FILENAME,
  applyRoutingFiles,
  applyRoutingFilesV2,
  HARNESS_STUDIO_DIR_NAME,
  isSplitRouteTarget,
  parseRoutingYaml,
  parseStoredRoutingYaml,
  ROUTING_YAML_FILENAME,
  RoutingApplyError,
  renderActiveRoutingMd,
  validateRoutingPolicy,
} from '@hs/scripts';
import {
  type BillingGuardReason,
  type BillingGuardWarning,
  checkCoverage,
} from '../billing/guard.js';
import type { ProjectsRepo, RoutingPoliciesRepo } from '../db/repos/projects.js';
import type { SettingsRepo } from '../db/repos/settings.js';
import { canonicalizeRepoPath, isPathInsideRoot } from '../git/git.js';

export const ROUTING_POLICY_SETTING_PREFIX = 'routing.policy_version:';

const POLICY_CLASS_KEYS = ['N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;

export interface RoutingViolation {
  readonly reason: BillingGuardReason;
  readonly message: string;
  readonly taskClass: string;
  readonly slot: 'primary' | 'localized' | 'cross_module' | 'claude_agent';
  readonly provider: ProviderId;
  readonly plan: PlanId;
  readonly model: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type RoutingServiceErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'INVALID_ROUTING_POLICY'
  | 'ROUTING_VERSION_CHANGED'
  | 'PATH_ESCAPES'
  | 'WRITE_FAILED'
  | BillingGuardReason;

/** Typed domain error thrown by `RoutingService`, preserving exact billing guard reason codes. */
export class RoutingServiceError extends Error {
  readonly code: RoutingServiceErrorCode;
  readonly reason: BillingGuardReason | null;
  readonly violations: readonly RoutingViolation[];

  constructor(
    code: RoutingServiceErrorCode,
    message: string,
    options?: {
      reason?: BillingGuardReason | null;
      violations?: readonly RoutingViolation[];
    },
  ) {
    super(message);
    this.name = 'RoutingServiceError';
    this.code = code;
    this.reason = options?.reason ?? null;
    this.violations = options?.violations ?? [];
  }
}

export interface PolicyCoverageEvaluation {
  readonly ok: boolean;
  readonly violations: readonly RoutingViolation[];
  readonly warnings: readonly BillingGuardWarning[];
}

export interface EvaluatePolicyCoverageOptions {
  readonly projectRoot?: string;
  readonly allowAdditionalBilling?: boolean;
}

/**
 * Evaluates every cell in a `RoutingPolicy` (`orchestrator` + `classes` including split `N2+.codex`)
 * against the T1.3 billing guard (`checkCoverage`), scanning `.claude/agents/*.md` once when Claude
 * is targeted.
 */
export function evaluateRoutingPolicyCoverage(
  policy: RoutingPolicy | RoutingPolicyV2,
  options: EvaluatePolicyCoverageOptions = {},
): PolicyCoverageEvaluation {
  const violations: RoutingViolation[] = [];
  const warnings: BillingGuardWarning[] = [];
  const seenWarningKeys = new Set<string>();
  let scannedClaudeAgents = false;

  const pushWarnings = (items: readonly BillingGuardWarning[]) => {
    for (const warning of items) {
      const key = `${warning.code}:${warning.message}`;
      if (!seenWarningKeys.has(key)) {
        seenWarningKeys.add(key);
        warnings.push(warning);
      }
    }
  };

  const evaluateTarget = (
    taskClass: string,
    slot: 'primary' | 'localized' | 'cross_module',
    provider: ProviderId,
    target: Pick<RouteTarget, 'model' | 'speed'>,
  ) => {
    const plan: PlanId = policy.plans[provider] ?? 'unknown';
    const shouldScanAgents =
      provider === 'claude' && options.projectRoot !== undefined && !scannedClaudeAgents;
    if (shouldScanAgents) {
      scannedClaudeAgents = true;
    }

    const result = checkCoverage({
      provider,
      plan,
      model: target.model,
      speed: target.speed ?? 'standard',
      projectRoot: shouldScanAgents ? options.projectRoot : undefined,
      allowAdditionalBilling: options.allowAdditionalBilling === true,
    });

    pushWarnings(result.warnings);

    if (!result.ok) {
      for (const violation of result.violations) {
        const isAgentViolation = violation.details?.role === 'claude_agent';
        violations.push({
          reason: violation.reason,
          message: violation.message,
          taskClass: isAgentViolation ? 'claude_agents' : taskClass,
          slot: isAgentViolation ? 'claude_agent' : slot,
          provider,
          plan,
          model:
            typeof violation.details?.model === 'string' ? violation.details.model : target.model,
          ...(violation.details !== undefined ? { details: violation.details } : {}),
        });
      }
    }
  };

  if (policy.version === 2 && policy.coordination === 'individual') {
    for (const provider of PROVIDER_IDS) {
      const profile = policy.individual?.[provider];
      if (profile) evaluateTarget('orchestrator', 'primary', provider, profile);
    }
  } else if (policy.version !== 2 || policy.coordination !== 'none') {
    evaluateTarget('orchestrator', 'primary', policy.orchestrator.provider, policy.orchestrator);
  }

  if (policy.version === 2) {
    for (const role of ROUTING_ROLES) {
      for (const taskClass of ROUTING_CLASSES) {
        const cell = policy.roles[role][taskClass];
        for (const choice of [cell?.prefer, ...(cell?.alternatives ?? [])]) {
          if (!choice) continue;
          const { provider, target } = choice;
          const slot = `${role}.${taskClass}`;
          if (isSplitRouteTarget(target)) {
            evaluateTarget(slot, 'localized', provider, target.localized);
            evaluateTarget(slot, 'cross_module', provider, target.cross_module);
          } else {
            evaluateTarget(slot, 'primary', provider, target);
          }
        }
      }
    }
  } else
    for (const classKey of POLICY_CLASS_KEYS) {
      const row = policy.classes[classKey];
      if (!row) {
        continue;
      }
      for (const provider of PROVIDER_IDS) {
        const entry = row[provider];
        if (!entry) {
          continue;
        }
        if (isSplitRouteTarget(entry)) {
          evaluateTarget(classKey, 'localized', provider, entry.localized);
          evaluateTarget(classKey, 'cross_module', provider, entry.cross_module);
        } else {
          evaluateTarget(classKey, 'primary', provider, entry);
        }
      }
    }

  return {
    ok: violations.length === 0,
    violations,
    warnings,
  };
}

export interface RoutingGetResult {
  policyVersion: number;
  policy: RoutingPolicy | RoutingPolicyV2;
  activeRoutingMd: string | null;
}

export interface RoutingApplyResult {
  policyVersion: number;
  activeRoutingMd: string;
}

export interface RoutingStudioResult extends Omit<RoutingGetResult, 'policy'> {
  policy: RoutingPolicyV2;
}

export interface ProjectRoutingState {
  source: 'none' | 'file' | 'saved';
  policyVersion: number;
}

export interface RoutingServiceDeps {
  projectsRepo: ProjectsRepo;
  routingPoliciesRepo?: RoutingPoliciesRepo;
  settingsRepo?: SettingsRepo;
  onPolicyUpdated?: (payload: { projectId: string; policyVersion: number }) => void;
}

async function readRoutingFileIfSafe(
  projectRoot: string,
  filename: string,
): Promise<string | null> {
  try {
    const canonicalRoot = await canonicalizeRepoPath(projectRoot);
    const mdPath = join(canonicalRoot, HARNESS_STUDIO_DIR_NAME, filename);
    const stat = await lstat(mdPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return null;
    }
    const realMdPath = await realpath(mdPath);
    if (!isPathInsideRoot(canonicalRoot, realMdPath)) {
      return null;
    }
    return await readFile(realMdPath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Manages declarative zero-token routing policies per project with per-project async mutex
 * serialization, T1.3 billing coverage enforcement, atomic file writes, and SQLite versioning.
 */
export class RoutingService {
  private readonly projectsRepo: ProjectsRepo;
  private readonly routingPoliciesRepo: RoutingPoliciesRepo;
  private readonly settingsRepo?: SettingsRepo;
  private readonly onPolicyUpdated?: (payload: {
    projectId: string;
    policyVersion: number;
  }) => void;
  private readonly projectLocks = new Map<string, Promise<void>>();

  constructor(deps: RoutingServiceDeps) {
    this.projectsRepo = deps.projectsRepo;
    this.routingPoliciesRepo = deps.routingPoliciesRepo ?? deps.projectsRepo.routingPolicies;
    this.settingsRepo = deps.settingsRepo;
    this.onPolicyUpdated = deps.onPolicyUpdated;
  }

  private async withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.projectLocks.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.projectLocks.set(projectId, tail);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.projectLocks.get(projectId) === tail) {
        this.projectLocks.delete(projectId);
      }
    }
  }

  private requireProject(projectId: string) {
    const project = this.projectsRepo.getById(projectId);
    if (!project) {
      throw new RoutingServiceError('PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
    }
    return project;
  }

  /** Reads the local policy without loading generated Markdown or touching the project tree. */
  readPolicy(projectId: string): RoutingPolicyV2 {
    const latest = this.routingPoliciesRepo.getLatest(projectId);
    return migrateRoutingPolicy(parseStoredRoutingYaml(latest?.yaml ?? DEFAULT_POLICY_YAML));
  }

  async setupState(projectId: string): Promise<ProjectRoutingState> {
    const project = this.requireProject(projectId);
    const latest = this.routingPoliciesRepo.getLatest(projectId);
    if (latest) return { source: 'saved', policyVersion: latest.policyVersion };
    const file = join(project.rootPath, HARNESS_STUDIO_DIR_NAME, ROUTING_YAML_FILENAME);
    try {
      await lstat(file);
      return { source: 'file', policyVersion: 0 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { source: 'none', policyVersion: 0 };
    }
  }

  async importStudio(projectId: string): Promise<RoutingApplyResult> {
    return this.withProjectLock(projectId, async () => {
      const project = this.requireProject(projectId);
      if (this.routingPoliciesRepo.getLatest(projectId)) {
        throw new RoutingServiceError('ROUTING_VERSION_CHANGED', 'A policy is already active.');
      }
      const yaml = await readRoutingFileIfSafe(project.rootPath, ROUTING_YAML_FILENAME);
      if (yaml === null) {
        throw new RoutingServiceError(
          'PATH_ESCAPES',
          'The project policy file is unavailable or outside the project.',
        );
      }
      try {
        const policy = migrateRoutingPolicy(parseStoredRoutingYaml(yaml));
        return await this.saveStudio(project, policy, 0, yaml);
      } catch (error) {
        if (error instanceof RoutingApplyError) {
          throw new RoutingServiceError('INVALID_ROUTING_POLICY', error.message);
        }
        throw error;
      }
    });
  }

  history(projectId: string) {
    this.requireProject(projectId);
    return this.routingPoliciesRepo
      .listByProject(projectId)
      .map(({ policyVersion, appliedAt, yamlSha256 }) => ({
        policyVersion,
        appliedAt,
        yamlSha256,
      }));
  }

  version(projectId: string, policyVersion: number) {
    this.requireProject(projectId);
    const version = this.routingPoliciesRepo.getVersion(projectId, policyVersion);
    return version ? { yaml: version.yaml } : null;
  }

  async getStudio(projectId: string): Promise<RoutingStudioResult> {
    return this.withProjectLock(projectId, async () => {
      const project = this.requireProject(projectId);
      const latest = this.routingPoliciesRepo.getLatest(projectId);
      const yaml =
        latest?.yaml ?? (await readRoutingFileIfSafe(project.rootPath, ROUTING_YAML_FILENAME));
      const stored = parseStoredRoutingYaml(yaml ?? DEFAULT_POLICY_YAML);
      const policy = migrateRoutingPolicy(stored);
      if (yaml === null) return { policyVersion: 0, policy, activeRoutingMd: null };
      if (latest && stored.version === 2) {
        return {
          policyVersion: latest.policyVersion,
          policy,
          activeRoutingMd: await readRoutingFileIfSafe(
            project.rootPath,
            ACTIVE_ROUTING_MD_FILENAME,
          ),
        };
      }
      const result = await this.saveStudio(project, policy, latest?.policyVersion ?? 0, yaml);
      return { ...result, policy };
    });
  }

  async applyStudio(
    projectId: string,
    rawPolicy: RoutingPolicyV2,
    baseVersion: number,
  ): Promise<RoutingApplyResult> {
    return this.withProjectLock(projectId, async () => {
      const project = this.requireProject(projectId);
      const latest = this.routingPoliciesRepo.getLatest(projectId);
      if ((latest?.policyVersion ?? 0) !== baseVersion) {
        throw new RoutingServiceError(
          'ROUTING_VERSION_CHANGED',
          'The project policy changed while it was being edited',
        );
      }
      const policy = RoutingPolicyV2Schema.parse(rawPolicy);
      return this.saveStudio(project, policy, baseVersion, latest?.yaml ?? null);
    });
  }

  private throwCoverageError(coverage: PolicyCoverageEvaluation): never {
    const primary = coverage.violations[0];
    const reason = primary?.reason ?? 'coverage_unknown';
    throw new RoutingServiceError(
      reason,
      primary?.message ?? 'Routing policy failed billing coverage check',
      {
        reason,
        violations: coverage.violations,
      },
    );
  }

  private async saveStudio(
    project: ReturnType<RoutingService['requireProject']>,
    policy: RoutingPolicyV2,
    baseVersion: number,
    expectedYaml: string | null,
  ) {
    const coverage = evaluateRoutingPolicyCoverage(policy, { projectRoot: project.rootPath });
    if (!coverage.ok) this.throwCoverageError(coverage);
    try {
      const providers = PROVIDER_IDS.filter(
        (provider) => (policy.allowed[provider]?.length ?? 0) > 0,
      );
      let appliedVersion = 0;
      const files = await applyRoutingFilesV2({
        projectRoot: project.rootPath,
        policy,
        version: baseVersion + 1,
        expectedYaml,
        commit: (result) => {
          if (
            this.requireProject(project.id).rootPath !== project.rootPath ||
            (this.routingPoliciesRepo.getLatest(project.id)?.policyVersion ?? 0) !== baseVersion
          ) {
            throw new RoutingServiceError(
              'ROUTING_VERSION_CHANGED',
              'The project or policy changed during apply',
            );
          }
          appliedVersion = this.persistPolicy(project.id, result, providers).policyVersion;
        },
      });
      this.onPolicyUpdated?.({ projectId: project.id, policyVersion: appliedVersion });
      return { policyVersion: appliedVersion, activeRoutingMd: files.activeRoutingMd };
    } catch (err) {
      if (err instanceof RoutingApplyError) {
        const code = err.code === 'COVERAGE_BLOCKED' ? 'WRITE_FAILED' : err.code;
        throw new RoutingServiceError(code, err.message);
      }
      throw err;
    }
  }

  /**
   * Returns the latest persisted routing policy and version for `projectId`, falling back
   * cleanly to `DEFAULT_POLICY_YAML` (`policyVersion: 0`, `activeRoutingMd: null`) before
   * any policy has been applied.
   */
  async get(projectId: string): Promise<RoutingGetResult> {
    const project = this.requireProject(projectId);
    const latest = this.routingPoliciesRepo.getLatest(project.id);
    if (!latest) {
      return {
        policyVersion: 0,
        policy: parseRoutingYaml(DEFAULT_POLICY_YAML),
        activeRoutingMd: null,
      };
    }

    const policy = parseStoredRoutingYaml(latest.yaml);
    const onDiskMd = await readRoutingFileIfSafe(project.rootPath, ACTIVE_ROUTING_MD_FILENAME);
    const activeRoutingMd =
      onDiskMd ??
      (policy.version === 1 ? renderActiveRoutingMd(policy, latest.policyVersion) : null);

    return {
      policyVersion: latest.policyVersion,
      policy,
      activeRoutingMd,
    };
  }

  /**
   * Validates schema + billing coverage, atomically writes `.harness-studio/routing.yaml` and
   * `.harness-studio/active-routing.md`, increments `policy_version` in SQLite, and emits
   * `policy.updated`. Concurrent calls for the same project are strictly serialized.
   */
  async apply(projectId: string, rawPolicy: RoutingPolicy | unknown): Promise<RoutingApplyResult> {
    return this.withProjectLock(projectId, async () => {
      const project = this.requireProject(projectId);

      let validatedPolicy: RoutingPolicy;
      try {
        validatedPolicy =
          typeof rawPolicy === 'string'
            ? parseRoutingYaml(rawPolicy)
            : validateRoutingPolicy(rawPolicy);
      } catch (err) {
        if (err instanceof RoutingApplyError) {
          throw new RoutingServiceError('INVALID_ROUTING_POLICY', err.message);
        }
        throw err;
      }

      const latest = this.routingPoliciesRepo.getLatest(project.id);
      if (latest && parseStoredRoutingYaml(latest.yaml).version === 2) {
        throw new RoutingServiceError(
          'ROUTING_VERSION_CHANGED',
          'The project uses schema v2. Apply edits in Routing Studio.',
        );
      }
      const nextVersion = (latest?.policyVersion ?? 0) + 1;

      let applied: Awaited<ReturnType<typeof applyRoutingFiles>>;
      try {
        applied = await applyRoutingFiles({
          projectRoot: project.rootPath,
          policy: validatedPolicy,
          version: nextVersion,
          validateCoverage: (policyToCheck) => {
            const evaluation = evaluateRoutingPolicyCoverage(policyToCheck, {
              projectRoot: project.rootPath,
            });
            if (!evaluation.ok) {
              this.throwCoverageError(evaluation);
            }
          },
        });
      } catch (err) {
        if (err instanceof RoutingServiceError) {
          throw err;
        }
        if (err instanceof RoutingApplyError) {
          const code: RoutingServiceErrorCode =
            err.code === 'PATH_ESCAPES'
              ? 'PATH_ESCAPES'
              : err.code === 'INVALID_ROUTING_POLICY'
                ? 'INVALID_ROUTING_POLICY'
                : 'WRITE_FAILED';
          throw new RoutingServiceError(code, err.message);
        }
        throw err;
      }

      const result = this.persistPolicy(project.id, applied, validatedPolicy.allowed_providers);
      this.onPolicyUpdated?.({ projectId: project.id, policyVersion: result.policyVersion });
      return result;
    });
  }

  private persistPolicy(
    projectId: string,
    applied: { routingYaml: string; yamlSha256: string; activeRoutingMd: string },
    providers: readonly ProviderId[],
  ): RoutingApplyResult {
    const record = this.projectsRepo.commitRoutingPolicy(
      {
        projectId,
        yaml: applied.routingYaml,
        yamlSha256: applied.yamlSha256,
      },
      providers,
      (next) => {
        this.settingsRepo?.set(`${ROUTING_POLICY_SETTING_PREFIX}${projectId}`, {
          policyVersion: next.policyVersion,
          yamlSha256: next.yamlSha256,
          appliedAt: next.appliedAt,
        });
      },
      this.routingPoliciesRepo,
    );

    return {
      policyVersion: record.policyVersion,
      activeRoutingMd: applied.activeRoutingMd,
    };
  }
}

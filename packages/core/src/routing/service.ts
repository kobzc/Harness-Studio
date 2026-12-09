import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_POLICY_YAML,
  type PlanId,
  PROVIDER_IDS,
  type ProviderId,
  type RouteTarget,
  type RoutingPolicy,
} from '@hs/protocol';
import {
  ACTIVE_ROUTING_MD_FILENAME,
  applyRoutingFiles,
  HARNESS_STUDIO_DIR_NAME,
  isSplitRouteTarget,
  parseRoutingYaml,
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
  policy: RoutingPolicy,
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

  // 1. Validate orchestrator cell.
  evaluateTarget('orchestrator', 'primary', policy.orchestrator.provider, {
    model: policy.orchestrator.model,
  });

  // 2. Validate every class cell in deterministic order.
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
  policy: RoutingPolicy;
  activeRoutingMd: string | null;
}

export interface RoutingApplyResult {
  policyVersion: number;
  activeRoutingMd: string;
}

export interface RoutingServiceDeps {
  projectsRepo: ProjectsRepo;
  routingPoliciesRepo?: RoutingPoliciesRepo;
  settingsRepo?: SettingsRepo;
  onPolicyUpdated?: (payload: { projectId: string; policyVersion: number }) => void;
}

async function readActiveRoutingMdIfSafe(projectRoot: string): Promise<string | null> {
  try {
    const canonicalRoot = await canonicalizeRepoPath(projectRoot);
    const mdPath = join(canonicalRoot, HARNESS_STUDIO_DIR_NAME, ACTIVE_ROUTING_MD_FILENAME);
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
  readPolicy(projectId: string): RoutingPolicy {
    const latest = this.routingPoliciesRepo.getLatest(projectId);
    return parseRoutingYaml(latest?.yaml ?? DEFAULT_POLICY_YAML);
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

    const policy = parseRoutingYaml(latest.yaml);
    const onDiskMd = await readActiveRoutingMdIfSafe(project.rootPath);
    const activeRoutingMd = onDiskMd ?? renderActiveRoutingMd(policy, latest.policyVersion);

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

      const allowAdditionalBilling =
        this.settingsRepo?.get<boolean>('allow_additional_billing') === true;

      const latest = this.routingPoliciesRepo.getLatest(project.id);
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
              allowAdditionalBilling,
            });
            if (!evaluation.ok) {
              const primary = evaluation.violations[0];
              const reason: BillingGuardReason = primary?.reason ?? 'coverage_unknown';
              throw new RoutingServiceError(
                reason,
                primary?.message ?? 'Routing policy failed billing coverage check',
                {
                  reason,
                  violations: evaluation.violations,
                },
              );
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

      const record = this.routingPoliciesRepo.append({
        projectId: project.id,
        yaml: applied.routingYaml,
        yamlSha256: applied.yamlSha256,
      });

      this.projectsRepo.setAllowedProviders(project.id, validatedPolicy.allowed_providers);

      if (this.settingsRepo) {
        this.settingsRepo.set(`${ROUTING_POLICY_SETTING_PREFIX}${project.id}`, {
          policyVersion: record.policyVersion,
          yamlSha256: record.yamlSha256,
          appliedAt: record.appliedAt,
        });
      }

      this.onPolicyUpdated?.({
        projectId: project.id,
        policyVersion: record.policyVersion,
      });

      return {
        policyVersion: record.policyVersion,
        activeRoutingMd: applied.activeRoutingMd,
      };
    });
  }
}

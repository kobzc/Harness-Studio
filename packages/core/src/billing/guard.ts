import {
  type ModelSpeed,
  ModelSpeedSchema,
  type PlanId,
  PlanIdSchema,
  type ProviderId,
  ProviderIdSchema,
} from '@hs/protocol';
import { type AttestationSource, checkProviderAttestations } from './attestations.js';
import { type ClaudeAgentsScanResult, scanClaudeAgentModels } from './claude-agents-scan.js';
import {
  isCodexDefaultPriorityModel,
  isFableModel,
  normalizeModelId,
  PLAN_COVERAGE,
  type QuotaWindowName,
} from './plans.js';

export const KNOWN_SERVICE_TIERS = [
  'default',
  'standard',
  'priority',
  'flex',
  'fast',
  'ultrafast',
  'unknown',
] as const;

export type ServiceTier = (typeof KNOWN_SERVICE_TIERS)[number];

export type BillingGuardReason =
  | 'fable_on_pro'
  | 'model_not_in_plan'
  | 'coverage_unknown'
  | 'silent_model_fallback'
  | 'speed_requires_confirmation'
  | 'service_tier_requires_confirmation'
  | 'service_tier_unknown'
  | 'overages_not_attested'
  | 'dispatch_requires_confirmation';

export interface BillingGuardViolation {
  readonly reason: BillingGuardReason;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface BillingGuardWarning {
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface CoverageCheckInput {
  readonly provider: ProviderId;
  readonly plan: PlanId;
  readonly model: string;
  /** Observed/routed effective model (e.g. Claude `--permission-mode plan` routing `haiku` → `claude-sonnet-5-5`). */
  readonly effectiveModel?: string | null;
  /** Allows divergence between requested `model` and `effectiveModel` when explicitly authorized. Defaults to `false`. */
  readonly allowModelFallback?: boolean;
  /** Requested speed tier (`standard` | `fast` | `ultrafast`). Defaults to `'standard'`. */
  readonly speed?: ModelSpeed;
  /** Reported or requested service tier (e.g. Codex `defaultServiceTier: "priority"`). */
  readonly serviceTier?: ServiceTier | (string & {}) | null;
  /** Additional fallback models configured on the route or CLI. */
  readonly fallbackModels?: readonly string[];
  /** Subagent models declared explicitly. */
  readonly subagentModels?: readonly string[];
  /** Optional project root to scan `.claude/agents/*.md` when `provider === 'claude'`. */
  readonly projectRoot?: string;
  /** Explicit human confirmation for `fast` / `ultrafast` speed tiers. */
  readonly confirmedSpeed?: boolean;
  /** Explicit human confirmation for `priority` service tier. */
  readonly confirmedServiceTier?: boolean;
  /** Inviolable default is `false` per ADR-0006. */
  readonly allowAdditionalBilling?: boolean;
}

export interface DispatchCheckInput extends CoverageCheckInput {
  /** Attestation repository or snapshot array for 30-day TTL validation. */
  readonly attestations?: AttestationSource;
  /** Clock override for deterministic 30-day TTL verification. */
  readonly now?: Date | string;
  /** Whether the route target explicitly requires human confirmation before dispatch. */
  readonly requiresConfirmation?: boolean;
  /** Explicit human confirmation when `requiresConfirmation` is true. */
  readonly confirmedDispatch?: boolean;
}

export interface BillingGuardResult {
  readonly ok: boolean;
  /** Primary blocking reason when `ok === false`, or `null` when `ok === true`. */
  readonly reason: BillingGuardReason | null;
  /** Human-readable explanation of the primary blocking reason, or `null` when `ok === true`. */
  readonly message: string | null;
  /** All blocking violations found (first entry matches `reason`). */
  readonly violations: readonly BillingGuardViolation[];
  /** Non-blocking advisories (e.g. Codex default-priority models, malformed agent scan files). */
  readonly warnings: readonly BillingGuardWarning[];
  readonly normalizedModel: string;
  readonly normalizedEffectiveModel: string | null;
  readonly notApplicableWindows: readonly QuotaWindowName[];
  readonly scannedClaudeAgents?: ClaudeAgentsScanResult;
}

const SAFE_INCLUDED_SERVICE_TIERS = new Set(['default', 'standard', 'flex']);

function findCodexDefaultPriorityModel(
  provider: ProviderId,
  normalizedModel: string,
  normalizedEffectiveModel: string | null,
): string | null {
  if (
    normalizedEffectiveModel !== null &&
    isCodexDefaultPriorityModel(provider, normalizedEffectiveModel)
  ) {
    return normalizedEffectiveModel;
  }
  if (isCodexDefaultPriorityModel(provider, normalizedModel)) {
    return normalizedModel;
  }
  return null;
}

function evaluateSingleModelCoverage(
  provider: ProviderId,
  plan: PlanId,
  rawModel: string,
  role: 'primary' | 'effective' | 'fallback' | 'subagent' | 'claude_agent',
  allowAdditionalBilling: boolean,
  extraDetails?: Readonly<Record<string, unknown>>,
): BillingGuardViolation | null {
  const normalized = normalizeModelId(provider, rawModel);
  if (normalized.length === 0) {
    return {
      reason: 'coverage_unknown',
      message: `Indeterminate ${role} model identifier (empty) for ${provider} on plan ${plan}`,
      details: { role, provider, plan, model: rawModel, ...extraDetails },
    };
  }

  if (provider === 'claude' && plan === 'claude:pro' && isFableModel(rawModel)) {
    if (allowAdditionalBilling) {
      return null;
    }
    return {
      reason: 'fable_on_pro',
      message: `Model "${rawModel}" (${role}) is blocked on claude:pro because Fable incurs usage credits under allow_additional_billing=false`,
      details: {
        role,
        provider,
        plan,
        model: rawModel,
        normalizedModel: normalized,
        ...extraDetails,
      },
    };
  }

  const coverage = PLAN_COVERAGE[plan];
  if (coverage.includedModels.includes(normalized)) {
    return null;
  }

  if (coverage.excludedModels.includes(normalized)) {
    if (allowAdditionalBilling) {
      return null;
    }
    return {
      reason: 'model_not_in_plan',
      message: `Model "${rawModel}" (${role}) is not included in plan ${plan}`,
      details: {
        role,
        provider,
        plan,
        model: rawModel,
        normalizedModel: normalized,
        ...extraDetails,
      },
    };
  }

  return {
    reason: 'coverage_unknown',
    message: `Subscription coverage is unknown for ${role} model "${rawModel}" on ${provider} (${plan})`,
    details: {
      role,
      provider,
      plan,
      model: rawModel,
      normalizedModel: normalized,
      ...extraDetails,
    },
  };
}

function buildResult(
  violations: readonly BillingGuardViolation[],
  warnings: readonly BillingGuardWarning[],
  normalizedModel: string,
  normalizedEffectiveModel: string | null,
  notApplicableWindows: readonly QuotaWindowName[],
  scannedClaudeAgents?: ClaudeAgentsScanResult,
): BillingGuardResult {
  const primary = violations[0] ?? null;
  return {
    ok: primary === null,
    reason: primary?.reason ?? null,
    message: primary?.message ?? null,
    violations,
    warnings,
    normalizedModel,
    normalizedEffectiveModel,
    notApplicableWindows,
    ...(scannedClaudeAgents !== undefined ? { scannedClaudeAgents } : {}),
  };
}

/**
 * Evaluates plan + model coverage, effective-model fallback rules, serviceTier safety,
 * speed confirmation, and subagent/fallback/scanned Claude agent models.
 *
 * Used by `routing.apply` (does NOT require runtime billing attestations).
 */
export function checkCoverage(input: CoverageCheckInput): BillingGuardResult {
  const provider = ProviderIdSchema.parse(input.provider);
  const plan = PlanIdSchema.parse(input.plan);
  const speed = ModelSpeedSchema.parse(input.speed ?? 'standard');
  const allowAdditionalBilling = input.allowAdditionalBilling === true;
  const allowModelFallback = input.allowModelFallback === true;

  const coverage = PLAN_COVERAGE[plan];
  const normalizedModel = normalizeModelId(provider, input.model);
  const hasEffectiveModel = input.effectiveModel !== undefined && input.effectiveModel !== null;
  const normalizedEffectiveModel = hasEffectiveModel
    ? normalizeModelId(provider, input.effectiveModel)
    : null;

  const violations: BillingGuardViolation[] = [];
  const warnings: BillingGuardWarning[] = [];

  // 1. Validate plan & provider compatibility (fail-closed on unknown/mismatched plans).
  if (plan === 'unknown' || coverage.provider !== provider) {
    violations.push({
      reason: 'coverage_unknown',
      message:
        plan === 'unknown'
          ? `Cannot determine coverage for ${provider} when subscription plan is "unknown"`
          : `Plan "${plan}" does not match provider "${provider}"`,
      details: { provider, plan, model: input.model },
    });
    return buildResult(
      violations,
      warnings,
      normalizedModel,
      normalizedEffectiveModel,
      coverage.notApplicableWindows,
    );
  }

  // 2. Validate requested primary model coverage.
  const primaryViolation = evaluateSingleModelCoverage(
    provider,
    plan,
    input.model,
    'primary',
    allowAdditionalBilling,
  );
  if (primaryViolation !== null) {
    violations.push(primaryViolation);
  }

  // 3. Gate M0 Condition #2: evaluate effectiveModel coverage AND forbid silent fallback.
  if (hasEffectiveModel) {
    const effectiveViolation = evaluateSingleModelCoverage(
      provider,
      plan,
      input.effectiveModel,
      'effective',
      allowAdditionalBilling,
      { requestedModel: input.model, normalizedRequestedModel: normalizedModel },
    );
    if (effectiveViolation !== null) {
      violations.push(effectiveViolation);
    }

    if (
      normalizedModel.length > 0 &&
      normalizedEffectiveModel !== null &&
      normalizedEffectiveModel.length > 0 &&
      normalizedEffectiveModel !== normalizedModel &&
      !allowModelFallback
    ) {
      violations.push({
        reason: 'silent_model_fallback',
        message: `Silent model fallback blocked: requested "${input.model}" (${normalizedModel}) but effective model is "${input.effectiveModel}" (${normalizedEffectiveModel})`,
        details: {
          requestedModel: input.model,
          normalizedRequestedModel: normalizedModel,
          effectiveModel: input.effectiveModel,
          normalizedEffectiveModel,
        },
      });
    }
  }

  // 4. Validate configured fallback models.
  for (const fallbackModel of input.fallbackModels ?? []) {
    const violation = evaluateSingleModelCoverage(
      provider,
      plan,
      fallbackModel,
      'fallback',
      allowAdditionalBilling,
    );
    if (violation !== null) {
      violations.push(violation);
    }
  }

  // 5. Validate explicitly supplied subagent models.
  for (const subagentModel of input.subagentModels ?? []) {
    if (subagentModel.trim().toLowerCase() === 'inherit') {
      continue;
    }
    const violation = evaluateSingleModelCoverage(
      provider,
      plan,
      subagentModel,
      'subagent',
      allowAdditionalBilling,
    );
    if (violation !== null) {
      violations.push(violation);
    }
  }

  // 6. Scan `.claude/agents/*.md` when evaluating Claude with a projectRoot.
  let scannedClaudeAgents: ClaudeAgentsScanResult | undefined;
  if (provider === 'claude' && input.projectRoot !== undefined) {
    scannedClaudeAgents = scanClaudeAgentModels(input.projectRoot);
    for (const scanWarning of scannedClaudeAgents.warnings) {
      warnings.push({
        code: 'claude_agent_scan_warning',
        message: scanWarning,
      });
    }
    for (const agent of scannedClaudeAgents.agents) {
      if (agent.model === null || agent.model.toLowerCase() === 'inherit') {
        continue;
      }
      const violation = evaluateSingleModelCoverage(
        provider,
        plan,
        agent.model,
        'claude_agent',
        allowAdditionalBilling,
        { agentName: agent.name, agentFile: agent.fileName },
      );
      if (violation !== null) {
        violations.push(violation);
      }
    }
  }

  // 7. Validate speed tier (`fast` / `ultrafast` require explicit confirmation).
  if (speed !== 'standard' && !allowAdditionalBilling && input.confirmedSpeed !== true) {
    violations.push({
      reason: 'speed_requires_confirmation',
      message: `Speed tier "${speed}" consumes extra quota/credits and requires explicit human confirmation`,
      details: { provider, plan, model: normalizedModel, speed },
    });
  }

  // 8. Gate M0 Condition #2: evaluate serviceTier (`priority`, `fast`/`ultrafast`, `unknown`/indeterminate).
  if (input.serviceTier !== undefined && input.serviceTier !== null) {
    const normalizedTier = input.serviceTier.trim().toLowerCase();
    if (normalizedTier === 'priority') {
      if (!allowAdditionalBilling && input.confirmedServiceTier !== true) {
        violations.push({
          reason: 'service_tier_requires_confirmation',
          message: `Service tier "priority" on "${normalizedModel}" requires explicit human confirmation (or forcing standard/default tier) under allow_additional_billing=false`,
          details: { provider, plan, model: normalizedModel, serviceTier: input.serviceTier },
        });
      }
    } else if (normalizedTier === 'fast' || normalizedTier === 'ultrafast') {
      if (!allowAdditionalBilling && input.confirmedSpeed !== true) {
        const alreadyHasSpeedViolation = violations.some(
          (v) => v.reason === 'speed_requires_confirmation',
        );
        if (!alreadyHasSpeedViolation) {
          violations.push({
            reason: 'speed_requires_confirmation',
            message: `Service tier "${normalizedTier}" requires explicit speed confirmation under allow_additional_billing=false`,
            details: { provider, plan, model: normalizedModel, serviceTier: input.serviceTier },
          });
        }
      }
    } else if (!SAFE_INCLUDED_SERVICE_TIERS.has(normalizedTier)) {
      violations.push({
        reason: 'service_tier_unknown',
        message: `Service tier "${input.serviceTier}" is unknown or indeterminate for "${normalizedModel}" on ${plan}; refusing silent dispatch`,
        details: { provider, plan, model: normalizedModel, serviceTier: input.serviceTier },
      });
    }
  } else {
    const defaultPriorityModel = findCodexDefaultPriorityModel(
      provider,
      normalizedModel,
      normalizedEffectiveModel,
    );
    if (defaultPriorityModel !== null) {
      warnings.push({
        code: 'codex_default_priority_model',
        message: `Codex model "${defaultPriorityModel}" reports defaultServiceTier: "priority" in CLI 0.173.0; adapter must force standard/default serviceTier unless priority is explicitly confirmed`,
        details: { provider, plan, model: defaultPriorityModel },
      });
    }
  }

  return buildResult(
    violations,
    warnings,
    normalizedModel,
    normalizedEffectiveModel,
    coverage.notApplicableWindows,
    scannedClaudeAgents,
  );
}

/**
 * Full pre-dispatch billing guard: runs `checkCoverage(...)` plus 30-day manual
 * billing attestations and explicit dispatch confirmation checks.
 */
export function checkDispatch(input: DispatchCheckInput): BillingGuardResult {
  const base = checkCoverage(input);
  const violations: BillingGuardViolation[] = [...base.violations];
  const warnings: BillingGuardWarning[] = [...base.warnings];
  const allowAdditionalBilling = input.allowAdditionalBilling === true;

  // 1. Fail closed when Codex default-priority model omits explicit serviceTier at dispatch time.
  if (input.serviceTier == null && !allowAdditionalBilling && input.confirmedServiceTier !== true) {
    const defaultPriorityModel = findCodexDefaultPriorityModel(
      input.provider,
      base.normalizedModel,
      base.normalizedEffectiveModel,
    );
    if (defaultPriorityModel !== null) {
      violations.push({
        reason: 'service_tier_requires_confirmation',
        message: `Codex model "${defaultPriorityModel}" defaults to "priority" service tier; specify an explicit safe serviceTier ("standard"/"default") or confirm priority dispatch`,
        details: {
          provider: input.provider,
          plan: input.plan,
          model: defaultPriorityModel,
          defaultServiceTier: 'priority',
        },
      });
    }
  }

  // 2. Fail closed when `.claude/agents/*.md` scan failed or encountered malformed frontmatter.
  if (
    input.provider === 'claude' &&
    !allowAdditionalBilling &&
    base.scannedClaudeAgents !== undefined &&
    base.scannedClaudeAgents.warnings.length > 0
  ) {
    violations.push({
      reason: 'coverage_unknown',
      message: `Cannot reliably verify .claude/agents/*.md for ${input.provider} (${input.plan}): ${base.scannedClaudeAgents.warnings.join('; ')}`,
      details: {
        provider: input.provider,
        plan: input.plan,
        agentsDir: base.scannedClaudeAgents.agentsDir,
        warnings: base.scannedClaudeAgents.warnings,
      },
    });
  }

  // 3. Validate 30-day manual billing attestations (Antigravity overages + Claude usage credits off).
  if (!allowAdditionalBilling) {
    const attestationResult = checkProviderAttestations(input.provider, input.attestations, {
      plan: input.plan,
      ...(input.now !== undefined ? { now: input.now } : {}),
    });
    if (!attestationResult.ok) {
      const failedNames = attestationResult.missingOrExpired
        .map((entry) => `${entry.name} (${entry.status})`)
        .join(', ');
      violations.push({
        reason: 'overages_not_attested',
        message: `Required 30-day billing attestation missing or expired for ${input.provider}: ${failedNames}`,
        details: {
          provider: input.provider,
          missingOrExpired: attestationResult.missingOrExpired,
        },
      });
    }
  }

  // 4. Validate explicit route-level human confirmation when required (e.g. EXC / opus xhigh).
  if (input.requiresConfirmation === true && input.confirmedDispatch !== true) {
    violations.push({
      reason: 'dispatch_requires_confirmation',
      message: `Dispatch to "${base.normalizedModel}" on ${input.provider} (${input.plan}) requires explicit human confirmation`,
      details: {
        provider: input.provider,
        plan: input.plan,
        model: base.normalizedModel,
      },
    });
  }

  return buildResult(
    violations,
    warnings,
    base.normalizedModel,
    base.normalizedEffectiveModel,
    base.notApplicableWindows,
    base.scannedClaudeAgents,
  );
}

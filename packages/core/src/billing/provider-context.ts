import {
  type DispatchTarget,
  DispatchTargetSchema,
  PlanIdSchema,
  type Project,
  ProviderIdSchema,
  type QuotaWindow,
  QuotaWindowSchema,
} from '@hs/protocol';
import { z } from 'zod';
import { checkDispatch } from './guard.js';

const Timestamp = z.number().int().nonnegative();
const TimestampWithZone = z.iso.datetime({ offset: true });
const EvidenceStamp = { observedAt: Timestamp, expiresAt: Timestamp, source: z.string().min(1) };
const ExecutionTarget = DispatchTargetSchema.extend({
  effort: z.string().min(1).max(40),
  serviceTier: z.enum(['standard', 'priority', 'flex', 'fast', 'ultrafast']),
});

export const ProviderIdentitySchema = z.strictObject({
  nativeAccountId: z.string().min(1).nullable(),
  nativeWorkspaceId: z.string().min(1).nullable(),
  mode: z.enum(['subscription', 'api_key', 'unknown']),
  planRaw: z.string().nullable(),
  plan: PlanIdSchema,
  source: z.string().min(1),
  accountKind: z.enum(['personal', 'workspace']).optional(),
  identityKind: z.enum(['observed_pair', 'declared', 'observed']).optional(),
  cliVersion: z.string().optional(),
});
export type ProviderIdentity = z.infer<typeof ProviderIdentitySchema>;
export const AdmissionActionSchema = z.enum(['read_only_session', 'isolated_write_session']);
export type AdmissionAction = z.infer<typeof AdmissionActionSchema>;

export const ContextEvidenceSchema = z.strictObject({
  capabilities: z.array(
    z.strictObject({
      ...EvidenceStamp,
      target: ExecutionTarget,
      effectiveTarget: ExecutionTarget,
      action: AdmissionActionSchema,
    }),
  ),
  coverage: z.array(
    z.strictObject({
      ...EvidenceStamp,
      projectId: z.string().min(1),
      projectRoot: z.string().min(1),
      target: ExecutionTarget,
      action: AdmissionActionSchema,
      verdict: z.enum(['included', 'excluded', 'unknown']),
      quotaWindows: z
        .array(z.strictObject({ bucket: z.string().min(1), window: z.string().min(1) }))
        .min(1),
    }),
  ),
  quota: z.array(QuotaWindowSchema),
  composition: z
    .object({
      catalogVersion: z.string(),
      identity: z.enum(['observed_pair', 'declared', 'observed']),
      observations: z.array(
        z.object({ source: z.string(), value: z.string(), observedAt: Timestamp }),
      ),
    })
    .optional(),
  attestations: z.array(
    z.strictObject({
      projectId: z.string().min(1),
      projectRoot: z.string().min(1),
      action: AdmissionActionSchema,
      name: z.string().min(1),
      value: z.boolean(),
      attestedAt: z.iso.datetime(),
      source: z.literal('native_user_confirmation').optional(),
    }),
  ),
});
export type ContextEvidence = z.infer<typeof ContextEvidenceSchema>;

export const ProviderContextSchema = z.strictObject({
  provider: ProviderIdSchema,
  generation: z.number().int().positive(),
  generationStartedAt: Timestamp,
  revision: z.string().min(1),
  accountRef: z.string().nullable(),
  identityEpoch: z.uuid().nullable().optional(),
  workspaceRef: z.string().nullable(),
  mode: ProviderIdentitySchema.shape.mode,
  plan: PlanIdSchema,
  planRaw: z.string().nullable(),
  observedAt: Timestamp,
  expiresAt: Timestamp,
  source: z.string().min(1),
  cliVersion: z.string().optional(),
  evidence: ContextEvidenceSchema,
  evidenceRevision: z.string().nullable(),
  revokedAttestations: z.record(z.string(), Timestamp),
});
export type ProviderContext = z.infer<typeof ProviderContextSchema>;

export function quotaEvidenceTimes(window: Pick<QuotaWindow, 'readAt' | 'resetsAt'>) {
  const parse = (value: string | null) =>
    value !== null && TimestampWithZone.safeParse(value).success ? Date.parse(value) : Number.NaN;
  return {
    readAt: parse(window.readAt),
    resetsAt: window.resetsAt === null ? Number.POSITIVE_INFINITY : parse(window.resetsAt),
  };
}

export type ContextDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | 'coverage_unverified'
        | 'capability_unverified'
        | 'billing_blocked'
        | 'quota_unverified'
        | 'quota_exhausted'
        | 'quota_floor'
        | 'attestation_required'
        | 'tier_requires_confirmation';
    };

export interface ReadOnlyAdmission {
  projectId: string;
  projectRoot: string;
  accountRef: string;
  workspaceRef: string;
  generation: number;
  identityEpoch?: string | null;
  revision: string;
  target: DispatchTarget;
  action?: AdmissionAction;
}

const sameTarget = (a: DispatchTarget, b: DispatchTarget) =>
  a.provider === b.provider &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.speed === b.speed &&
  a.serviceTier === b.serviceTier;

/** A core-only binding. A launcher must supply a current authenticated observation again. */
export function evaluateReadOnlyAdmission(
  context: ProviderContext | null,
  project: Pick<Project, 'id' | 'rootPath' | 'allowedProviders'>,
  target: DispatchTarget,
  quotaFloor: number,
  now: number,
  expected?: ReadOnlyAdmission,
  action: AdmissionAction = 'read_only_session',
): Exclude<ContextDecision, { allowed: true }> | { allowed: true; binding: ReadOnlyAdmission } {
  if (!context?.accountRef || !context.workspaceRef) {
    return { allowed: false, reason: 'coverage_unverified' };
  }
  const binding: ReadOnlyAdmission = {
    projectId: project.id,
    projectRoot: project.rootPath,
    accountRef: context.accountRef,
    workspaceRef: context.workspaceRef,
    generation: context.generation,
    ...(context.identityEpoch ? { identityEpoch: context.identityEpoch } : {}),
    revision: context.revision,
    target: { ...target },
    ...(action === 'isolated_write_session' ? { action } : {}),
  };
  if (
    expected &&
    (expected.projectId !== binding.projectId ||
      expected.projectRoot !== binding.projectRoot ||
      expected.accountRef !== binding.accountRef ||
      expected.workspaceRef !== binding.workspaceRef ||
      expected.generation !== binding.generation ||
      expected.identityEpoch !== binding.identityEpoch ||
      expected.revision !== binding.revision ||
      (expected.action ?? 'read_only_session') !== action ||
      !sameTarget(expected.target, target))
  )
    return { allowed: false, reason: 'coverage_unverified' };
  const decision = authorizeReadOnlyTarget(context, project, target, quotaFloor, now, action);
  return decision.allowed ? { allowed: true, binding } : decision;
}

/**
 * Assesses the exact read-only action with evidence from an active discovery in this core.
 * A preview can call this function. An execution adapter must revalidate the context at launch.
 */
export function authorizeReadOnlyTarget(
  context: ProviderContext,
  project: Pick<Project, 'id' | 'rootPath' | 'allowedProviders'>,
  target: DispatchTarget,
  quotaFloor: number,
  now: number,
  action: AdmissionAction = 'read_only_session',
): ContextDecision {
  const matchesProject = (proof: { projectId: string; projectRoot: string }) =>
    proof.projectId === project.id && proof.projectRoot === project.rootPath;
  const fresh = (item: { observedAt: number; expiresAt: number }) =>
    item.observedAt >= context.generationStartedAt &&
    item.observedAt <= now &&
    now < item.expiresAt;
  if (
    !context.accountRef ||
    !context.workspaceRef ||
    context.evidenceRevision !== context.revision ||
    context.mode !== 'subscription' ||
    context.provider !== target.provider ||
    !project.allowedProviders.includes(target.provider) ||
    !fresh(context) ||
    context.plan === 'unknown' ||
    !context.plan.startsWith(`${context.provider}:`)
  ) {
    return { allowed: false, reason: 'coverage_unverified' };
  }
  const { evidence } = context;
  const proofs = evidence.capabilities.filter(
    (proof) => proof.action === action && fresh(proof) && sameTarget(proof.target, target),
  );
  if (proofs.length === 0 || proofs.some((proof) => !sameTarget(proof.effectiveTarget, target))) {
    return { allowed: false, reason: 'capability_unverified' };
  }

  const coverage = evidence.coverage.filter(
    (proof) =>
      proof.action === action &&
      matchesProject(proof) &&
      fresh(proof) &&
      sameTarget(proof.target, target),
  );
  if (coverage.some((proof) => proof.verdict === 'excluded')) {
    return { allowed: false, reason: 'billing_blocked' };
  }
  if (
    coverage.length === 0 ||
    coverage.some((proof) => proof.verdict === 'unknown' || proof.quotaWindows.length === 0)
  ) {
    return { allowed: false, reason: 'coverage_unverified' };
  }
  const billing = checkDispatch({
    provider: target.provider,
    plan: context.plan,
    model: target.model,
    effectiveModel: target.model,
    speed: target.speed,
    serviceTier: target.serviceTier,
    allowAdditionalBilling: false,
    projectRoot: project.rootPath,
    attestations: evidence.attestations
      .filter(
        (proof) =>
          proof.action === action &&
          matchesProject(proof) &&
          (proof.source === 'native_user_confirmation' ||
            Date.parse(proof.attestedAt) >= context.generationStartedAt) &&
          Date.parse(proof.attestedAt) > (context.revokedAttestations[proof.name] ?? -1) &&
          Date.parse(proof.attestedAt) <= now,
      )
      .sort((a, b) => Number(a.value) - Number(b.value))
      .map(({ name, value, attestedAt }) => ({
        provider: target.provider,
        name,
        value,
        attestedAt,
      })),
    now: new Date(now),
  });
  if (billing.violations.some((violation) => violation.reason === 'overages_not_attested')) {
    return { allowed: false, reason: 'attestation_required' };
  }
  if (
    billing.violations.some(
      (violation) =>
        violation.reason === 'service_tier_requires_confirmation' ||
        violation.reason === 'speed_requires_confirmation',
    )
  ) {
    return { allowed: false, reason: 'tier_requires_confirmation' };
  }
  if (!billing.ok) return { allowed: false, reason: 'billing_blocked' };

  for (const required of coverage.flatMap((proof) => proof.quotaWindows)) {
    const windows = evidence.quota.filter(
      (window) =>
        window.providerId === context.provider &&
        window.bucket === required.bucket &&
        window.window === required.window,
    );
    if (windows.length === 0) return { allowed: false, reason: 'quota_unverified' };
    for (const window of windows) {
      const { readAt, resetsAt } = quotaEvidenceTimes(window);
      if (
        window.state !== 'observed' ||
        window.plan !== context.plan ||
        !fresh({ observedAt: readAt, expiresAt: Math.min(resetsAt, readAt + 300_000) })
      ) {
        return { allowed: false, reason: 'quota_unverified' };
      }
      const remaining = Math.min(
        window.remainingFraction === null ? 100 : window.remainingFraction * 100,
        window.usedPct === null ? 100 : 100 - window.usedPct,
      );
      if (remaining <= 0) return { allowed: false, reason: 'quota_exhausted' };
      if (remaining < quotaFloor) return { allowed: false, reason: 'quota_floor' };
    }
  }
  return { allowed: true };
}

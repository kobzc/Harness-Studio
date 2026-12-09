import { z } from 'zod';
import { ProviderIdSchema, TaskClassSchema } from './ids.js';
import { ModelSpeedSchema } from './model.js';
import { RoutingPolicyV2Schema, RoutingRoleSchema } from './routing-v2.js';

export const DispatchProjectSchema = z.object({ projectId: z.string().min(1) }).strict();

export const DispatchTargetSchema = z.strictObject({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(160),
  effort: z.string().min(1).max(40).nullable(),
  speed: ModelSpeedSchema.default('standard'),
  serviceTier: z.string().min(1).max(40).nullable().default(null),
});

export type DispatchTarget = z.output<typeof DispatchTargetSchema>;

export const DispatchPreviewSchema = DispatchProjectSchema.extend({
  taskClass: TaskClassSchema,
  role: RoutingRoleSchema.default('implementation'),
  access: z.enum(['read_only', 'write']).default('read_only'),
  scope: z.enum(['localized', 'cross_module']).default('localized'),
  target: DispatchTargetSchema.optional(),
});

const RoutingScenarioSchema = z.strictObject({
  concurrentSessions: z.number().int().nonnegative(),
  depth: z.number().int().nonnegative(),
  delegations: z.number().int().nonnegative(),
  independentReview: z.boolean().default(true),
  implementationProvider: ProviderIdSchema.optional(),
});

export type RoutingScenario = z.output<typeof RoutingScenarioSchema>;

export const RoutingSimulationSchema = DispatchPreviewSchema.omit({ target: true }).extend({
  policy: RoutingPolicyV2Schema,
  scenario: RoutingScenarioSchema.optional(),
});

export type DispatchAvailability = 'ok' | 'warn' | 'confirm' | 'blocked' | 'unverified';
export type DispatchReason =
  | 'target_not_allowed'
  | 'runtime_unavailable'
  | 'write_requires_isolation'
  | 'tier_requires_confirmation'
  | 'route_requires_confirmation'
  | 'route_requires_justification'
  | 'billing_blocked'
  | 'quota_exhausted'
  | 'quota_floor'
  | 'budget_exceeded'
  | 'review_requires_independence'
  | 'review_requires_different_provider'
  | 'coverage_unverified'
  | 'capability_unverified'
  | 'quota_unverified'
  | 'attestation_required'
  | 'target_verified'
  | 'no_route';

export interface DispatchOption {
  target: DispatchTarget;
  availability: DispatchAvailability;
  reason: DispatchReason;
}

export interface DispatchPreview {
  accepted: boolean;
  target: DispatchOption | null;
  reason: DispatchReason;
  alternatives: DispatchOption[];
}

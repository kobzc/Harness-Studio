import { z } from 'zod';
import { ProviderIdSchema, TaskClassSchema } from './ids.js';
import { ModelSpeedSchema } from './model.js';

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
  access: z.enum(['read_only', 'write']).default('read_only'),
  scope: z.enum(['localized', 'cross_module']).default('localized'),
  target: DispatchTargetSchema.optional(),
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
  | 'coverage_unverified'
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

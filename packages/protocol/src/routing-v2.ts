import { z } from 'zod';
import { PlanIdSchema, type ProviderId, ProviderIdSchema, TASK_CLASSES } from './ids.js';
import {
  OrchestratorConfigSchema,
  RouteTargetSchema,
  type RoutingPolicy,
  SplitRouteTargetSchema,
} from './routing.js';

export const ROUTING_ROLES = [
  'planning',
  'analysis',
  'research',
  'implementation',
  'tests',
  'review',
] as const;
export const RoutingRoleSchema = z.enum(ROUTING_ROLES);
export type RoutingRole = z.infer<typeof RoutingRoleSchema>;

export const ROUTING_CLASSES = TASK_CLASSES.slice(1) as Exclude<
  (typeof TASK_CLASSES)[number],
  'N0'
>[];
export const RoutingClassSchema = z.enum(ROUTING_CLASSES);
export type RoutingClass = z.infer<typeof RoutingClassSchema>;

export const RoutingChoiceSchema = z.strictObject({
  provider: ProviderIdSchema,
  target: z.union([RouteTargetSchema, SplitRouteTargetSchema]),
});
export type RoutingChoice = z.infer<typeof RoutingChoiceSchema>;

const RoutingCellSchema = z.strictObject({
  prefer: RoutingChoiceSchema.nullable(),
  alternatives: z.array(RoutingChoiceSchema),
});
export type RoutingCell = z.infer<typeof RoutingCellSchema>;

export const RoutingBudgetSchema = z.strictObject({
  max_concurrent_sessions: z.number().int().positive(),
  max_depth: z.number().int().nonnegative(),
  max_delegations_per_task: z.number().int().nonnegative(),
  quota_floor_pct: z.number().min(0).max(100),
});

export const RoutingPolicyV2Schema = z.strictObject({
  version: z.literal(2),
  allowed: z.partialRecord(ProviderIdSchema, z.array(z.string().min(1))),
  plans: z.partialRecord(ProviderIdSchema, PlanIdSchema),
  orchestrator: OrchestratorConfigSchema,
  coordination: z.enum(['none', 'individual', 'global']).optional(),
  individual: z
    .partialRecord(ProviderIdSchema, OrchestratorConfigSchema.omit({ provider: true }))
    .optional(),
  roles: z.record(RoutingRoleSchema, z.partialRecord(RoutingClassSchema, RoutingCellSchema)),
  budget: RoutingBudgetSchema,
  review: z.strictObject({
    independent_session: z.literal('always'),
    different_provider: z.enum(['preferred', 'required']),
  }),
  writes: z.strictObject({
    single_writer_per_worktree: z.literal(true),
    human_approval: z.literal('required'),
    worktree_isolation: z.literal('required'),
  }),
});
export type RoutingPolicyV2 = z.infer<typeof RoutingPolicyV2Schema>;

export function activeCoordinator(policy: RoutingPolicyV2, provider: ProviderId) {
  if (policy.coordination === 'none') return undefined;
  if (policy.coordination !== 'individual') return policy.orchestrator;
  const profile = policy.individual?.[provider];
  return profile ? { provider, ...profile } : undefined;
}

/** Keeps scoped N2+ targets, justification and confirmation from the old policy. */
export function migrateRoutingPolicy(policy: RoutingPolicy | RoutingPolicyV2): RoutingPolicyV2 {
  if (policy.version === 2) return policy;

  const allowedProviders = new Set(policy.allowed_providers);
  const ordered = Array.from(new Set([...policy.preference, ...policy.allowed_providers]));
  const models = new Map(policy.allowed_providers.map((provider) => [provider, new Set<string>()]));
  models.get(policy.orchestrator.provider)?.add(policy.orchestrator.model);
  const cells: RoutingPolicyV2['roles']['planning'] = {};
  for (const taskClass of ROUTING_CLASSES) {
    const row = policy.classes[taskClass];
    if (!row) continue;
    const choices: RoutingChoice[] = [];
    for (const provider of ordered) {
      const target = row[provider];
      if (!target || !allowedProviders.has(provider)) continue;
      const list = models.get(provider);
      if ('localized' in target) {
        list?.add(target.localized.model);
        list?.add(target.cross_module.model);
      } else {
        list?.add(target.model);
      }
      choices.push({ provider, target });
    }
    const [prefer = null, ...alternatives] = choices;
    cells[taskClass] = { prefer, alternatives };
  }

  return RoutingPolicyV2Schema.parse({
    version: 2,
    allowed: Object.fromEntries(Array.from(models, ([provider, ids]) => [provider, [...ids]])),
    plans: policy.plans,
    orchestrator: policy.orchestrator,
    roles: Object.fromEntries(ROUTING_ROLES.map((role) => [role, cells])),
    budget: {
      max_concurrent_sessions: 3,
      max_depth: 2,
      max_delegations_per_task: 6,
      quota_floor_pct: 15,
    },
    review: { independent_session: 'always', different_provider: 'preferred' },
    writes: {
      single_writer_per_worktree: true,
      human_approval: 'required',
      worktree_isolation: 'required',
    },
  });
}

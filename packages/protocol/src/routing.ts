import { z } from 'zod';
import { type PlanId, PlanIdSchema, type ProviderId, ProviderIdSchema } from './ids.js';
import { type ModelSpeed, ModelSpeedSchema } from './model.js';

export { DEFAULT_POLICY_YAML } from './routing-default.js';

export const ORCHESTRATOR_MODES = ['copilot', 'semi_autonomous'] as const;
export type OrchestratorMode = (typeof ORCHESTRATOR_MODES)[number];
export const OrchestratorModeSchema = z.enum(ORCHESTRATOR_MODES);

export interface RouteTarget {
  model: string;
  effort: string | null;
  speed?: ModelSpeed;
  requires_justification?: boolean;
  requires_confirmation?: boolean;
}

export const RouteTargetSchema: z.ZodType<RouteTarget> = z
  .object({
    model: z.string().min(1),
    effort: z.string().min(1).nullable(),
    speed: ModelSpeedSchema.optional(),
    requires_justification: z.boolean().optional(),
    requires_confirmation: z.boolean().optional(),
  })
  .strict();

export interface SplitRouteTarget {
  localized: RouteTarget;
  cross_module: RouteTarget;
}

export const SplitRouteTargetSchema: z.ZodType<SplitRouteTarget> = z
  .object({
    localized: RouteTargetSchema,
    cross_module: RouteTargetSchema,
  })
  .strict();

export type ClassRouteRow = Partial<Record<ProviderId, RouteTarget>>;

export interface N2PlusRouteRow {
  codex?: RouteTarget | SplitRouteTarget;
  antigravity?: RouteTarget;
  claude?: RouteTarget;
}

const ClassRouteRowSchema: z.ZodType<ClassRouteRow> = z.partialRecord(
  ProviderIdSchema,
  RouteTargetSchema,
);

const N2PlusRouteRowSchema: z.ZodType<N2PlusRouteRow> = z
  .object({
    codex: z.union([RouteTargetSchema, SplitRouteTargetSchema]).optional(),
    antigravity: RouteTargetSchema.optional(),
    claude: RouteTargetSchema.optional(),
  })
  .strict();

export interface OrchestratorConfig {
  provider: ProviderId;
  model: string;
  effort: string | null;
  mode: OrchestratorMode;
}

export const OrchestratorConfigSchema: z.ZodType<OrchestratorConfig> = z
  .object({
    provider: ProviderIdSchema,
    model: z.string().min(1),
    effort: z.string().min(1).nullable(),
    mode: OrchestratorModeSchema,
  })
  .strict();

export interface RoutingClasses {
  N1: ClassRouteRow;
  'N1+'?: ClassRouteRow;
  N2: ClassRouteRow;
  'N2+': N2PlusRouteRow;
  N3: ClassRouteRow;
  'N3+': ClassRouteRow;
  EXC: ClassRouteRow;
}

export const RoutingClassesSchema: z.ZodType<RoutingClasses> = z
  .object({
    N1: ClassRouteRowSchema,
    'N1+': ClassRouteRowSchema.optional(),
    N2: ClassRouteRowSchema,
    'N2+': N2PlusRouteRowSchema,
    N3: ClassRouteRowSchema,
    'N3+': ClassRouteRowSchema,
    EXC: ClassRouteRowSchema,
  })
  .strict();

export interface RoutingPolicy {
  version: 1;
  allowed_providers: ProviderId[];
  plans: Partial<Record<ProviderId, PlanId>>;
  preference: ProviderId[];
  orchestrator: OrchestratorConfig;
  classes: RoutingClasses;
}

export const RoutingPolicySchema: z.ZodType<RoutingPolicy> = z
  .object({
    version: z.literal(1),
    allowed_providers: z.array(ProviderIdSchema),
    plans: z.partialRecord(ProviderIdSchema, PlanIdSchema),
    preference: z.array(ProviderIdSchema),
    orchestrator: OrchestratorConfigSchema,
    classes: RoutingClassesSchema,
  })
  .strict();

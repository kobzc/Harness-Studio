import { z } from 'zod';
import { type DispatchPreview, DispatchProjectSchema, DispatchTargetSchema } from './dispatch.js';
import type { HarnessEvent } from './events.js';
import type { RuntimeId } from './ids.js';
import { ProviderIdSchema } from './ids.js';

const id = z.string().min(1).max(80);
export const FixtureScenarioSchema = z.enum(['success', 'failure', 'extended']);
export type FixtureScenario = z.infer<typeof FixtureScenarioSchema>;

export const FixtureStartSchema = DispatchProjectSchema.extend({
  taskId: id,
  requestId: z.uuid(),
  provider: ProviderIdSchema.optional(),
  target: DispatchTargetSchema.optional(),
  scenario: FixtureScenarioSchema.default('success'),
  checkpointId: id.optional(),
}).refine((value) => !value.provider || !value.target || value.target.provider === value.provider);
export const FixtureRunSchema = DispatchProjectSchema.extend({ runId: id });
export const FixtureStopSchema = FixtureRunSchema.extend({
  action: z.enum(['cancel', 'pause']),
});
export const FixtureListSchema = DispatchProjectSchema.extend({
  taskId: id.optional(),
  limit: z.number().int().min(1).max(100).default(25),
});
export const FixtureEventsSchema = FixtureRunSchema.extend({
  after: id.optional(),
  limit: z.number().int().min(1).max(100).default(30),
});

export const FixtureRunStatusSchema = z.enum(['running', 'done', 'failed', 'interrupted']);
export type FixtureRunStatus = z.infer<typeof FixtureRunStatusSchema>;
export const RunStopReasonSchema = z.enum(['user_pause', 'user_cancel', 'core_restart']);
export type RunStopReason = z.infer<typeof RunStopReasonSchema>;
export const RunProgressSchema = z.object({
  stage: z.enum(['initialized', 'context_loaded', 'analysis', 'result']),
  completed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  detail: z.string().max(500).nullable(),
});

export const HandoffCapsuleSchema = z.strictObject({
  version: z.literal(2),
  mode: z.literal('fixture'),
  projectId: id,
  taskId: id,
  fromRunId: id,
  fromSessionId: id,
  fromProvider: ProviderIdSchema,
  objective: z.string(),
  specRef: z.string().nullable(),
  baseSha: z.string().min(1),
  headSha: z.string().min(1),
  treeStateHash: z.string().regex(/^[a-f0-9]{64}$/),
  completed: z.number().int().nonnegative(),
  eventId: id,
  priorResult: z.string().max(500).nullable(),
  reason: RunStopReasonSchema.exclude(['user_cancel']),
  createdAt: z.iso.datetime(),
});
export type HandoffCapsule = z.infer<typeof HandoffCapsuleSchema>;

export interface RunCheckpoint {
  id: string;
  continuedByRunId: string | null;
  capsule: HandoffCapsule;
}

export interface FixtureRunSummary {
  id: string;
  mode: 'fixture';
  projectId: string;
  taskId: string;
  specRef: string | null;
  sessionId: string;
  provider: z.infer<typeof ProviderIdSchema>;
  runtimeId: RuntimeId;
  cliVersion: string;
  requestedModel: string;
  effectiveModel: string | null;
  scenario: FixtureScenario;
  policyVersion: number;
  route: DispatchPreview;
  status: FixtureRunStatus;
  stopReason: RunStopReason | null;
  startedAt: string;
  endedAt: string | null;
  progress: z.infer<typeof RunProgressSchema>;
  result: string | null;
  error: string | null;
  checkpoint: RunCheckpoint | null;
  sourceCheckpointId: string | null;
}

export interface FixtureEventPage {
  events: HarnessEvent[];
  nextCursor: string | null;
}

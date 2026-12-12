import { z } from 'zod';
import {
  DispatchProjectSchema,
  type DispatchReason,
  type DispatchTarget,
  DispatchTargetSchema,
} from './dispatch.js';
import type { PlanId, ProviderId, RuntimeId } from './ids.js';
import { ProviderIdSchema } from './ids.js';
import type { QuotaWindow } from './quota.js';
import { type RoutingRole, RoutingRoleSchema } from './routing-v2.js';

export const ProviderProbeSchema = z.strictObject({ provider: ProviderIdSchema });

export interface ProviderConnection {
  provider: ProviderId;
  runtime: RuntimeId;
  version: string | null;
  state:
    | 'unchecked'
    | 'not_installed'
    | 'unavailable'
    | 'sign_in_required'
    | 'connected'
    | 'unsupported';
  auth: 'subscription' | 'api_key' | 'unknown';
  accountObserved: boolean;
  workspaceName: string | null;
  stableWorkspaceObserved: boolean;
  plan: string | null;
  models: Array<{ id: string; efforts: string[]; tier: string | null }>;
  quota: QuotaWindow[];
  ordinaryUsageAllowed: boolean | null;
  coverage: 'unverified';
  observedAt: string | null;
}

export type DispatchBaseline = 'ready' | 'missing' | 'unborn' | 'nested' | 'unavailable';

export interface DispatchSetupProfile {
  target: DispatchTarget;
  connection: ProviderConnection;
  plan: PlanId | null;
  configured: boolean;
  canConfigure: boolean;
}

export interface DispatchSetup {
  source: 'none' | 'file' | 'saved';
  policyVersion: number;
  baseline: DispatchBaseline;
  profiles: DispatchSetupProfile[];
}

export const DispatchSetupApplySchema = DispatchProjectSchema.extend({
  baseVersion: z.number().int().nonnegative(),
  providers: z.array(ProviderIdSchema).max(3),
});

export const DispatchCheckSchema = DispatchProjectSchema.extend({
  target: DispatchTargetSchema,
});

export type DispatchCheck = { reason: DispatchReason | 'zero_credit_confirmation' };

export const OperationalPrepareSchema = DispatchProjectSchema.extend({
  taskId: z.string().min(1).max(80).optional(),
  previousRunId: z.string().min(1).max(80).optional(),
  stepId: z.uuid().optional(),
  target: DispatchTargetSchema,
  prompt: z.string().trim().min(1).max(10000),
  checkpointId: z.string().min(1).max(80).optional(),
  access: z.enum(['read_only', 'isolated_write']).optional(),
  resume: z.enum(['capsule', 'native']).optional(),
  role: RoutingRoleSchema.optional(),
  coordinator: z.enum(['copilot', 'semi_autonomous']).optional(),
});
export const OperationalConfirmSchema = DispatchProjectSchema.extend({ proposalId: z.uuid() });
export const OperationalRunSchema = DispatchProjectSchema.extend({
  runId: z.string().min(1).max(80),
});

export interface OperationalProposal {
  id: string;
  projectId: string;
  taskId: string;
  target: z.output<typeof DispatchTargetSchema>;
  taskTitle: string;
  prompt: string;
  checkpointId: string | null;
  access: 'read_only' | 'isolated_write';
  resume: 'capsule' | 'native';
  role: RoutingRole;
  coordinator?: 'copilot' | 'semi_autonomous';
  authorization: 'awaiting_native_evidence' | 'requires_confirmation';
  blockReason?: DispatchReason;
  expiresAt: string;
  previousRunId?: string;
  stepId?: string;
  coverageBasis?: { plan: string; source: 'observed' | 'declared'; attestationExpiresAt?: string };
  requiresAccountConfirmation?: boolean;
  requiresZeroCreditConfirmation?: boolean;
}

export interface OperationalAttempt {
  id: string;
  projectId: string;
  taskId: string;
  sessionId: string;
  provider: ProviderId;
  runtime: RuntimeId;
  model: string;
  role?: RoutingRole;
  effectiveModel?: string | null;
  access?: 'read_only' | 'isolated_write';
  status:
    | 'starting'
    | 'running'
    | 'done'
    | 'failed'
    | 'interrupted'
    | 'reconciliation_required'
    | 'waiting_quota';
  worktree: string | null;
  baseSha: string;
  headSha: string | null;
  treeStateHash: string | null;
  result: string | null;
  error: string | null;
  checkpointId: string | null;
  capsule: OperationalCapsule | null;
  continuedByRunId: string | null;
  queue: {
    state: 'waiting' | 'expired_needs_review' | 'continued';
    nextCheckAt: string;
    expiresAt: string;
    auto?: 'granted' | 'revoked' | 'consumed' | null;
    eligibleObserved?: boolean;
  } | null;
  startedAt: string;
  endedAt: string | null;
  prompt?: string | null;
  conversationId?: string | null;
  previousRunId?: string | null;
  stepId?: string | null;
  coordinator?: 'copilot' | 'semi_autonomous' | null;
  failureDetail?: string | null;
}

export const OperationalCapsuleSchema = z.strictObject({
  version: z.literal(1),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  sourceRunId: z.string().min(1),
  sourceSessionId: z.string().min(1),
  provider: ProviderIdSchema,
  objective: z.string(),
  specRef: z.string().nullable(),
  worktree: z.string().min(1),
  baseSha: z.string().min(1),
  headSha: z.string().min(1),
  treeStateHash: z.string().regex(/^[a-f0-9]{64}$/),
  result: z.string().nullable(),
  originalPrompt: z.string().optional(),
  changedPaths: z.array(z.string()).optional(),
  eventId: z.string().min(1),
  capturedAt: z.iso.datetime(),
});
export type OperationalCapsule = z.infer<typeof OperationalCapsuleSchema>;

export const DelegationRequestSchema = z.strictObject({
  role: RoutingRoleSchema,
  access: z.enum(['read_only', 'isolated_write']).default('read_only'),
  target: DispatchTargetSchema,
  prompt: z.string().trim().min(1).max(2800),
  dependsOn: z.array(z.ulid()).max(8).optional(),
});
export const DelegationKeySchema = DispatchProjectSchema.extend({ id: z.string().min(1).max(80) });
export interface DelegationRequest extends z.infer<typeof DelegationRequestSchema> {
  id: string;
  parentRunId: string;
  taskId: string;
  mode: 'copilot' | 'semi_autonomous';
  state: 'pending' | 'claimed' | 'started' | 'declined' | 'blocked';
  childRunId: string | null;
  createdAt: string;
}

export const ToolApprovalKeySchema = OperationalRunSchema.extend({ id: z.uuid() });
export interface ToolApproval {
  remoteReview?: boolean;
  id: string;
  runId: string;
  operation: 'read_file' | 'isolated_patch' | 'project_patch' | 'project_command' | 'browser';
  paths: string[];
  detail?: string;
  expiresAt: string;
}

export const RewindApplySchema = OperationalRunSchema.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const RecoveryScopeSchema = OperationalRunSchema.extend({
  checkpointId: z.ulid(),
  paths: z.array(z.string().min(1).max(512)).max(40),
});
export const RecoveryApplySchema = RecoveryScopeSchema.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export interface RecoveryPlan extends RewindPlan {
  sourceCheckpointId: string;
  selection: Array<{ path: string; action: 'copy' | 'delete' }>;
  destinationHash: string;
}
export interface RewindPlan {
  digest: string;
  previousPath: string;
  previousHead: string;
  baseSha: string;
  previousHash: string;
  paths: string[];
}
export interface RewindRecord extends RewindPlan {
  replacementPath: string;
  checkpointId: string;
}

import { z } from 'zod';
import { type ProviderId, ProviderIdSchema } from './ids.js';

/** Session lifecycle states (ADR-0018 §3). */
export const SESSION_STATES = [
  'queued',
  'starting',
  'running',
  'waiting_approval',
  'verifying',
  'blocked',
  'interrupting',
  'done',
  'failed',
  'interrupted',
] as const;
export type SessionState = (typeof SESSION_STATES)[number];
export const SessionStateSchema = z.enum(SESSION_STATES);

/** Prompt-cache temperature of a session (ADR-0021 §1). Computed by the core, never the client. */
export const WARMTH_STATES = ['hot', 'cooling', 'cold', 'unknown'] as const;
export type WarmthState = (typeof WARMTH_STATES)[number];
export const WarmthStateSchema = z.enum(WARMTH_STATES);

export const WARMTH_SOURCES = ['provider_reported', 'estimated_heuristic', 'none'] as const;
export type WarmthSource = (typeof WARMTH_SOURCES)[number];
export const WarmthSourceSchema = z.enum(WARMTH_SOURCES);

export interface SessionWarmth {
  state: WarmthState;
  source: WarmthSource;
  /** Approximate when `source` is `estimated_heuristic`. */
  ttlRemainingSec: number | null;
  hitRatio: number | null;
  contextUsedFraction?: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  lastActivityAt: string | null;
  resumable: boolean;
  /** Required when `resumable` is false. */
  resumableReason?: string;
  /** Reason the session must not be reused; absent when it is suitable. */
  unsuitable?: string;
}

const nullableTokens = z.number().int().nonnegative().nullable();

export const SessionWarmthSchema: z.ZodType<SessionWarmth> = z
  .object({
    state: WarmthStateSchema,
    source: WarmthSourceSchema,
    ttlRemainingSec: z.number().nonnegative().nullable(),
    hitRatio: z.number().min(0).max(1).nullable(),
    contextUsedFraction: z.number().min(0).max(1).nullable().optional(),
    cacheReadTokens: nullableTokens,
    cacheWriteTokens: nullableTokens,
    lastActivityAt: z.string().nullable(),
    resumable: z.boolean(),
    resumableReason: z.string().min(1).optional(),
    unsuitable: z.string().min(1).optional(),
  })
  .superRefine((warmth, ctx) => {
    if (!warmth.resumable && warmth.resumableReason === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resumableReason'],
        message: 'a non-resumable session requires resumableReason',
      });
    }
    // Without telemetry the temperature is "no data", never "cold" (ADR-0021 §6).
    if ((warmth.state === 'unknown') !== (warmth.source === 'none')) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'state unknown if and only if source is none',
      });
    }
  });

export interface SessionSummary {
  id: string;
  projectId: string;
  runId: string | null;
  parentSessionId: string | null;
  provider: ProviderId;
  requestedModel: string;
  effectiveModel: string | null;
  role: string;
  effort: string | null;
  state: SessionState;
  worktree: string | null;
  createdAt: string;
  endedAt: string | null;
  warmth: SessionWarmth;
}

export const SessionSummarySchema: z.ZodType<SessionSummary> = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  runId: z.string().nullable(),
  parentSessionId: z.string().nullable(),
  provider: ProviderIdSchema,
  requestedModel: z.string().min(1),
  effectiveModel: z.string().nullable(),
  role: z.string().min(1),
  effort: z.string().nullable(),
  state: SessionStateSchema,
  worktree: z.string().nullable(),
  createdAt: z.string().min(1),
  endedAt: z.string().nullable(),
  warmth: SessionWarmthSchema,
});

export const ManualTurnSchema = z.strictObject({
  projectId: z.string().min(1),
  sessionId: z.ulid(),
  taskId: z.string().min(1).max(80),
  summary: z.string().trim().min(1).max(1200),
});

export interface ManualTurn {
  id: string;
  sessionId: string;
  taskId: string;
  provider: ProviderId;
  summary: string;
  headSha: string;
  treeStateHash: string;
  recordedAt: string;
  verificationId: string | null;
  verificationStatus: string | null;
}

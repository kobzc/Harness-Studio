import { z } from 'zod';
import { type PlanId, PlanIdSchema, type ProviderSlug, ProviderSlugSchema } from './ids.js';

export const QUOTA_STATES = ['observed', 'unavailable', 'not_applicable'] as const;
export type QuotaState = (typeof QUOTA_STATES)[number];
export const QuotaStateSchema = z.enum(QUOTA_STATES);

export interface QuotaSnapshotValue {
  usedPct: number | null;
  remainingFraction: number | null;
  resetsAt: string | null;
  readAt: string | null;
}

export const QuotaSnapshotValueSchema: z.ZodType<QuotaSnapshotValue> = z.object({
  usedPct: z.number().min(0).max(100).nullable(),
  remainingFraction: z.number().min(0).max(1).nullable(),
  resetsAt: z.string().nullable(),
  readAt: z.string().nullable(),
});

export interface QuotaWindow extends QuotaSnapshotValue {
  providerId: ProviderSlug;
  plan: PlanId;
  bucket: string;
  window: string;
  state: QuotaState;
  reason: string | null;
  source: string;
  lastValid: QuotaSnapshotValue | null;
  rawRef: string | null;
}

/** A known reset ends the current window. The persisted observation remains historical. */
export function quotaAtTime(window: QuotaWindow, now: number): QuotaWindow {
  if (
    window.state !== 'observed' ||
    window.resetsAt === null ||
    !(Date.parse(window.resetsAt) <= now)
  ) {
    return window;
  }
  return {
    ...window,
    state: 'unavailable',
    reason: 'window_expired',
    usedPct: null,
    remainingFraction: null,
    lastValid: {
      usedPct: window.usedPct,
      remainingFraction: window.remainingFraction,
      resetsAt: window.resetsAt,
      readAt: window.readAt,
    },
  };
}

export const QuotaWindowSchema: z.ZodType<QuotaWindow> = z
  .object({
    providerId: ProviderSlugSchema,
    plan: PlanIdSchema,
    bucket: z.string().min(1),
    window: z.string().min(1),
    state: QuotaStateSchema,
    usedPct: z.number().min(0).max(100).nullable(),
    remainingFraction: z.number().min(0).max(1).nullable(),
    resetsAt: z.string().nullable(),
    readAt: z.string().nullable(),
    reason: z.string().nullable(),
    source: z.string().min(1),
    lastValid: QuotaSnapshotValueSchema.nullable(),
    rawRef: z.string().nullable(),
  })
  .superRefine((quota, ctx) => {
    if (quota.state === 'unavailable') {
      if (quota.usedPct !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['usedPct'],
          message: 'unavailable quota window must have usedPct === null',
        });
      }
      if (quota.remainingFraction !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['remainingFraction'],
          message: 'unavailable quota window must have remainingFraction === null',
        });
      }
      if (quota.reason === null || quota.reason.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['reason'],
          message: 'unavailable quota window requires a non-empty reason',
        });
      }
      return;
    }

    if (quota.state === 'not_applicable') {
      if (quota.usedPct !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['usedPct'],
          message: 'not_applicable quota window must have usedPct === null',
        });
      }
      if (quota.remainingFraction !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['remainingFraction'],
          message: 'not_applicable quota window must have remainingFraction === null',
        });
      }
      return;
    }

    if (quota.usedPct === null && quota.remainingFraction === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['usedPct'],
        message: 'observed quota window requires usedPct or remainingFraction',
      });
    }
  });

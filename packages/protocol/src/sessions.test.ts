import { describe, expect, it } from 'vitest';
import { SessionSummarySchema, SessionWarmthSchema } from './sessions.js';

const warmth = {
  state: 'hot',
  source: 'provider_reported',
  ttlRemainingSec: 240,
  hitRatio: 0.93,
  cacheReadTokens: 1000,
  cacheWriteTokens: 50,
  lastActivityAt: '2026-12-08T10:00:00Z',
  resumable: true,
} as const;

describe('SessionWarmth (ADR-0021 §1)', () => {
  it('accepts a hot provider-reported warmth and the no-data warmth', () => {
    expect(SessionWarmthSchema.safeParse(warmth).success).toBe(true);
    expect(
      SessionWarmthSchema.safeParse({
        state: 'unknown',
        source: 'none',
        ttlRemainingSec: null,
        hitRatio: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        lastActivityAt: null,
        resumable: false,
        resumableReason: 'no_resume_ref',
      }).success,
    ).toBe(true);
  });

  it('requires a reason when not resumable and rejects unknown state with a source', () => {
    expect(SessionWarmthSchema.safeParse({ ...warmth, resumable: false }).success).toBe(false);
    expect(SessionWarmthSchema.safeParse({ ...warmth, state: 'unknown' }).success).toBe(false);
    expect(SessionWarmthSchema.safeParse({ ...warmth, state: 'warm' }).success).toBe(false);
    expect(SessionWarmthSchema.safeParse({ ...warmth, hitRatio: 1.5 }).success).toBe(false);
    expect(SessionWarmthSchema.safeParse({ ...warmth, source: 'guess' }).success).toBe(false);
  });

  it('keeps the unsuitable reason optional', () => {
    expect(
      SessionWarmthSchema.safeParse({ ...warmth, unsuitable: 'independent_review' }).success,
    ).toBe(true);
    expect(SessionWarmthSchema.safeParse({ ...warmth, unsuitable: '' }).success).toBe(false);
  });
});

describe('SessionSummary (ADR-0018)', () => {
  const summary = {
    id: 's1',
    projectId: 'p1',
    runId: null,
    parentSessionId: null,
    provider: 'claude',
    requestedModel: 'opus',
    effectiveModel: null,
    role: 'implementer',
    effort: null,
    state: 'running',
    worktree: null,
    createdAt: '2026-12-08T10:00:00Z',
    endedAt: null,
    warmth,
  };

  it('accepts a summary with warmth and rejects one without or with a bad state', () => {
    expect(SessionSummarySchema.safeParse(summary).success).toBe(true);
    const { warmth: _w, ...noWarmth } = summary;
    expect(SessionSummarySchema.safeParse(noWarmth).success).toBe(false);
    expect(SessionSummarySchema.safeParse({ ...summary, state: 'thinking' }).success).toBe(false);
    expect(SessionSummarySchema.safeParse({ ...summary, provider: 'gemini' }).success).toBe(false);
  });
});

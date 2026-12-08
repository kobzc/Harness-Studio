import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  InsightsCacheSchema,
  InsightsOperationsSchema,
  InsightsSummarySchema,
  metricStateSchema,
  PerfSnapshotSchema,
} from './insights.js';

const numberMetric = metricStateSchema(z.number());

describe('MetricState (ADR-0023 §1)', () => {
  it('accepts the three states', () => {
    expect(
      numberMetric.safeParse({
        state: 'available',
        value: 3,
        source: 'quota_repo',
        at: '2026-12-08T10:00:00Z',
      }).success,
    ).toBe(true);
    expect(
      numberMetric.safeParse({ state: 'insufficient', source: 'events', have: 2, need: 10 })
        .success,
    ).toBe(true);
    expect(
      numberMetric.safeParse({
        state: 'unavailable',
        reason: 'sessions_not_available',
        phase: '0.2',
      }).success,
    ).toBe(true);
    expect(numberMetric.safeParse({ state: 'unavailable', reason: 'x' }).success).toBe(true);
  });

  it('rejects a fourth state, a value on unavailable and missing sources', () => {
    expect(numberMetric.safeParse({ state: 'estimated', value: 1 }).success).toBe(false);
    expect(
      numberMetric.safeParse({ state: 'unavailable', reason: 'x', phase: '0.2', value: 0 }).success,
    ).toBe(false);
    expect(numberMetric.safeParse({ state: 'unavailable', phase: '0.2' }).success).toBe(false);
    expect(
      numberMetric.safeParse({ state: 'unavailable', reason: 'x', phase: '9.9' }).success,
    ).toBe(false);
    expect(numberMetric.safeParse({ state: 'available', value: 3 }).success).toBe(false);
    expect(
      numberMetric.safeParse({
        state: 'available',
        value: 'x',
        source: 's',
        at: '2026-12-08T10:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      numberMetric.safeParse({ state: 'insufficient', source: 's', have: -1, need: 10 }).success,
    ).toBe(false);
    expect(
      numberMetric.safeParse({ state: 'insufficient', source: 's', have: 12, need: 10 }).success,
    ).toBe(false);
  });

  it('rejects a non-ISO timestamp on available', () => {
    expect(
      numberMetric.safeParse({ state: 'available', value: 1, source: 's', at: 'yesterday' })
        .success,
    ).toBe(false);
  });
});

describe('insights response schemas', () => {
  const unavailable = {
    state: 'unavailable',
    reason: 'sessions_not_available',
    phase: '0.2',
  } as const;

  it('parses a summary where only quota is available', () => {
    const parsed = InsightsSummarySchema.safeParse({
      quota: {
        codex: unavailable,
        antigravity: unavailable,
        claude: {
          state: 'available',
          value: { remainingFraction: 0.5, window: '5h', resetsAt: null },
          source: 'quota_repo',
          at: '2026-12-08T10:00:00Z',
        },
      },
      spend: unavailable,
      savings: unavailable,
      cacheHitRatio: unavailable,
    });
    expect(parsed.success).toBe(true);
  });

  it('parses operations, cache and perf snapshot shapes', () => {
    expect(
      InsightsOperationsSchema.safeParse({
        scriptRuns: {
          state: 'available',
          value: 4,
          source: 'script_runs',
          at: '2026-12-08T10:00:00Z',
        },
        zeroCotaAnswers: { state: 'unavailable', reason: 'zero_cota_not_recorded', phase: '0.2' },
      }).success,
    ).toBe(true);
    expect(
      InsightsCacheSchema.safeParse({
        hitRatio: unavailable,
        cacheReadTokens: unavailable,
        cacheWriteTokens: unavailable,
        resumedDispatches: unavailable,
        cacheSavings: unavailable,
      }).success,
    ).toBe(true);
    expect(
      PerfSnapshotSchema.safeParse({
        rssBytes: 1000,
        uptimeSec: 3.2,
        firstUsefulDataMarked: false,
        firstUsefulDataMs: null,
        at: '2026-12-08T10:00:00Z',
      }).success,
    ).toBe(true);
    expect(PerfSnapshotSchema.safeParse({ rssBytes: -1 }).success).toBe(false);
  });
});

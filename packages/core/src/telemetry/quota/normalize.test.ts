import { QuotaWindowSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';
import {
  applyLastValidToWindows,
  epochSecondsToIso,
  extractLastValid,
  isWindowNotApplicableForPlan,
  normalizeQuotaWindow,
  normalizeResetIso,
  remainingFractionToUsedPct,
  usedPctToRemainingFraction,
} from './normalize.js';

describe('telemetry/quota/normalize', () => {
  test('converts remainingFraction and usedPct accurately with clamping', () => {
    expect(remainingFractionToUsedPct(1)).toBe(0);
    expect(remainingFractionToUsedPct(0)).toBe(100);
    expect(remainingFractionToUsedPct(0.88)).toBe(12);
    expect(remainingFractionToUsedPct(0.5058005452156067)).toBe(49.42);
    expect(remainingFractionToUsedPct(1.5)).toBe(0);
    expect(remainingFractionToUsedPct(-0.2)).toBe(100);

    expect(usedPctToRemainingFraction(0)).toBe(1);
    expect(usedPctToRemainingFraction(53)).toBe(0.47);
    expect(usedPctToRemainingFraction(89)).toBe(0.11);
    expect(usedPctToRemainingFraction(100)).toBe(0);
    expect(usedPctToRemainingFraction(-5)).toBe(1);
    expect(usedPctToRemainingFraction(120)).toBe(0);
  });

  test('normalizes observed windows and derives missing fraction or percentage', () => {
    const fromPct = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 25,
      resetsAt: '2026-12-05T02:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    expect(QuotaWindowSchema.parse(fromPct)).toEqual(fromPct);
    expect(fromPct.state).toBe('observed');
    expect(fromPct.usedPct).toBe(25);
    expect(fromPct.remainingFraction).toBe(0.75);
    expect(fromPct.reason).toBeNull();
    expect(fromPct.lastValid).toBeNull();

    const fromFraction = normalizeQuotaWindow({
      providerId: 'antigravity',
      plan: 'antigravity:pro',
      bucket: 'gemini',
      window: '7d',
      state: 'observed',
      remainingFraction: 0.5058005452156067,
      resetsAt: '2026-12-08T17:51:03.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'agy-usage-cli',
    });

    expect(QuotaWindowSchema.parse(fromFraction)).toEqual(fromFraction);
    expect(fromFraction.usedPct).toBe(49.42);
    expect(fromFraction.remainingFraction).toBe(0.5058005452156067);
  });

  test('enforces notApplicableWindows per PlanId and forces usedPct/remainingFraction to null', () => {
    expect(isWindowNotApplicableForPlan('codex:pro', '5h')).toBe(true);
    expect(isWindowNotApplicableForPlan('codex:pro', '7d')).toBe(false);
    expect(isWindowNotApplicableForPlan('codex:team', '5h')).toBe(false);
    expect(isWindowNotApplicableForPlan('codex:team', '7d')).toBe(false);
    expect(isWindowNotApplicableForPlan('antigravity:free', '5h')).toBe(true);
    expect(isWindowNotApplicableForPlan('antigravity:plus', '5h')).toBe(true);
    expect(isWindowNotApplicableForPlan('antigravity:pro', '5h')).toBe(false);
    expect(isWindowNotApplicableForPlan('claude:ultra', '5h')).toBe(true);
    expect(isWindowNotApplicableForPlan('claude:max', '5h')).toBe(false);

    const proFiveHour = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:pro',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 0,
      remainingFraction: 1,
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    expect(QuotaWindowSchema.parse(proFiveHour)).toEqual(proFiveHour);
    expect(proFiveHour.state).toBe('observed');
    expect(proFiveHour.reason).toBe('plan_window_contradiction');
    expect(proFiveHour.usedPct).toBe(0);
    expect(proFiveHour.remainingFraction).toBe(1);
    expect(proFiveHour.resetsAt).toBeNull();
    expect(proFiveHour.lastValid).toBeNull();

    // Coercing a failing/drift window on a plan-not-applicable slot sets plan_window_not_applicable and rawRef: null
    const proFiveHourOnError = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:pro',
      bucket: 'codex',
      window: '5h',
      state: 'unavailable',
      reason: 'cli_error',
      rawRef: 'C:\\raw\\drift.ndjson',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    expect(QuotaWindowSchema.parse(proFiveHourOnError)).toEqual(proFiveHourOnError);
    expect(proFiveHourOnError.state).toBe('not_applicable');
    expect(proFiveHourOnError.reason).toBe('plan_window_not_applicable');
    expect(proFiveHourOnError.rawRef).toBeNull();
  });

  test('never emits usedPct=0 when unavailable and preserves lastValid across failures', () => {
    const priorObserved = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '7d',
      state: 'observed',
      usedPct: 53,
      resetsAt: '2026-12-10T10:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    const firstFailure = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '7d',
      state: 'unavailable',
      usedPct: 0,
      remainingFraction: 1,
      reason: 'cli_error',
      readAt: '2026-12-05T00:05:00.000Z',
      source: 'codex-appserver',
      lastValid: priorObserved,
    });

    expect(QuotaWindowSchema.parse(firstFailure)).toEqual(firstFailure);
    expect(firstFailure.state).toBe('unavailable');
    expect(firstFailure.usedPct).toBeNull();
    expect(firstFailure.remainingFraction).toBeNull();
    expect(firstFailure.reason).toBe('cli_error');
    expect(firstFailure.lastValid).toEqual({
      usedPct: 53,
      remainingFraction: 0.47,
      resetsAt: '2026-12-10T10:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
    });

    // Consecutive failure chains prior lastValid without losing it
    const secondFailure = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '7d',
      state: 'unavailable',
      reason: 'timeout',
      readAt: '2026-12-05T00:10:00.000Z',
      source: 'codex-appserver',
      lastValid: firstFailure,
    });

    expect(extractLastValid(firstFailure)).toEqual(firstFailure.lastValid);
    expect(secondFailure.usedPct).toBeNull();
    expect(secondFailure.lastValid).toEqual(firstFailure.lastValid);
  });

  test('degrades observed window with no numeric value to unavailable/field_missing', () => {
    const degraded = normalizeQuotaWindow({
      providerId: 'claude',
      plan: 'claude:pro',
      bucket: 'claude',
      window: '5h',
      state: 'observed',
      usedPct: null,
      remainingFraction: null,
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'claude-usage-cli',
    });

    expect(QuotaWindowSchema.parse(degraded)).toEqual(degraded);
    expect(degraded.state).toBe('unavailable');
    expect(degraded.usedPct).toBeNull();
    expect(degraded.remainingFraction).toBeNull();
    expect(degraded.reason).toBe('field_missing');
  });

  test('normalizes reset timestamps and turns epoch zero into null', () => {
    expect(normalizeResetIso('1970-01-01T00:00:00Z')).toBeNull();
    expect(normalizeResetIso('1970-01-01T00:00:00.000Z')).toBeNull();
    expect(normalizeResetIso(0)).toBeNull();
    expect(normalizeResetIso('not-a-date')).toBeNull();
    expect(normalizeResetIso('2026-12-08T17:51:03Z')).toBe('2026-12-08T17:51:03.000Z');
    expect(epochSecondsToIso(1796437304)).toBe(new Date(1796437304 * 1000).toISOString());
    expect(epochSecondsToIso(0)).toBeNull();
  });

  test('applyLastValidToWindows attaches prior valid snapshot only to unavailable windows', () => {
    const prior = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '7d',
      state: 'observed',
      usedPct: 40,
      resetsAt: '2026-12-10T00:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    const unavailable = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '7d',
      state: 'unavailable',
      reason: 'field_missing',
      readAt: '2026-12-05T01:00:00.000Z',
      source: 'codex-appserver',
    });

    const enriched = applyLastValidToWindows([unavailable], () => prior);
    expect(enriched).toHaveLength(1);
    expect(enriched[0]?.usedPct).toBeNull();
    expect(enriched[0]?.lastValid?.usedPct).toBe(40);
  });
});

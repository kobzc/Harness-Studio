import { describe, expect, it } from 'vitest';
import { quotaWindow } from './fixtures';
import { deriveOrbState, primaryWindow } from './orbModel';

describe('primaryWindow', () => {
  it('picks the 5h window over weekly ones, whatever the order', () => {
    const weekly = quotaWindow({ window: '7d' });
    const five = quotaWindow({ window: '5h', remainingFraction: 0.2 });
    expect(primaryWindow([weekly, five])).toBe(five);
  });

  it('prefers the gemini bucket first, then alphabetical (antigravity pools)', () => {
    const pool = quotaWindow({ providerId: 'antigravity', bucket: '3p' });
    const gemini = quotaWindow({ providerId: 'antigravity', bucket: 'gemini' });
    expect(primaryWindow([pool, gemini])).toBe(gemini);
  });

  it('falls back to any window when there is no 5h one, and to undefined when empty', () => {
    const weekly = quotaWindow({ window: '7d' });
    expect(primaryWindow([weekly])).toBe(weekly);
    expect(primaryWindow([])).toBeUndefined();
  });
});

describe('deriveOrbState', () => {
  it.each([
    [1, 'ok'],
    [0.4, 'ok'],
    [0.39, 'attention'],
    [0.2, 'attention'],
    [0.19, 'critical'],
    [0, 'critical'],
  ] as const)('observed with %s remaining is %s', (remainingFraction, level) => {
    const state = deriveOrbState([quotaWindow({ remainingFraction, usedPct: null })], null);
    expect(state).toMatchObject({ kind: 'observed', level, remaining: remainingFraction });
  });

  it('derives remaining from usedPct when remainingFraction is absent', () => {
    const state = deriveOrbState([quotaWindow({ remainingFraction: null, usedPct: 75 })], null);
    expect(state).toMatchObject({ kind: 'observed', remaining: 0.25, level: 'attention' });
  });

  it('observed without any number is unavailable, never 0%', () => {
    const state = deriveOrbState([quotaWindow({ remainingFraction: null, usedPct: null })], null);
    expect(state.kind).toBe('unavailable');
    expect(state).not.toHaveProperty('remaining');
  });

  it('keeps unavailable and not_applicable as their own states', () => {
    const unavailable = quotaWindow({
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      reason: 'auth_required',
    });
    const na = quotaWindow({
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: null,
      reason: 'plan_window_not_applicable',
    });
    expect(deriveOrbState([unavailable], null).kind).toBe('unavailable');
    expect(deriveOrbState([na], null).kind).toBe('not_applicable');
  });

  it('no windows is no_reading', () => {
    expect(deriveOrbState([], null)).toEqual({ kind: 'no_reading' });
  });

  it('a scheduler fault is an explicit error state; a generic failure keeps the reading', () => {
    const win = quotaWindow();
    expect(deriveOrbState([win], 'scheduler_unavailable')).toEqual({
      kind: 'error',
      fault: 'scheduler_unavailable',
    });
    expect(deriveOrbState([win], 'failed').kind).toBe('observed');
    expect(deriveOrbState([], 'failed').kind).toBe('no_reading');
  });
});

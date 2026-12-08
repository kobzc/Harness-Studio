import { describe, expect, it } from 'vitest';
import {
  CONTEXT_THRESHOLDS,
  type ContextLevel,
  contextLevel,
  QUOTA_THRESHOLDS,
  type QuotaLevel,
  quotaLevel,
} from './thresholds.js';

describe('thresholds', () => {
  it('exposes the ADR-0023 values', () => {
    expect(CONTEXT_THRESHOLDS).toEqual({ attention: 0.6, near: 0.8, critical: 0.9 });
    expect(QUOTA_THRESHOLDS).toEqual({ attention: 0.4, critical: 0.2 });
  });

  it.each<[number, ContextLevel]>([
    [0, 'comfortable'],
    [0.59, 'comfortable'],
    [0.5999, 'comfortable'],
    [0.6, 'attention'],
    [0.79, 'attention'],
    [0.8, 'near'],
    [0.89, 'near'],
    [0.9, 'critical'],
    [1, 'critical'],
    [1.4, 'critical'],
  ])('contextLevel(%s) = %s', (fraction, level) => {
    expect(contextLevel(fraction)).toBe(level);
  });

  it.each<[number, QuotaLevel]>([
    [1, 'ok'],
    [0.41, 'ok'],
    [0.4, 'ok'],
    [0.3999, 'attention'],
    [0.21, 'attention'],
    [0.2, 'attention'],
    [0.1999, 'critical'],
    [0.05, 'critical'],
    [0, 'critical'],
  ])('quotaLevel(%s) = %s', (remaining, level) => {
    expect(quotaLevel(remaining)).toBe(level);
  });
});

import { expect, test } from 'vitest';
import { QuotaWindowSchema } from './index.js';
import { QuotaWindowSchema as DirectQuotaWindowSchema } from './quota.js';

const base = {
  providerId: 'codex',
  plan: 'codex:plus',
  bucket: 'codex',
  window: '5h',
  source: 'test',
  resetsAt: null,
  readAt: '2026-12-03T14:00:00Z',
  lastValid: null,
  rawRef: null,
  remainingFraction: null,
} as const;

test('unavailable never carries a number and needs a reason', () => {
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: 0, reason: 'x' }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({
      ...base,
      state: 'unavailable',
      usedPct: null,
      remainingFraction: 0.5,
      reason: 'x',
    }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: null, reason: '' }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: null, reason: '   ' }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'unavailable', usedPct: null, reason: null }),
  ).toThrow();
  expect(
    QuotaWindowSchema.parse({
      ...base,
      state: 'unavailable',
      usedPct: null,
      reason: 'cli_not_found',
    }).state,
  ).toBe('unavailable');
});

test('not_applicable has no numbers', () => {
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'not_applicable', usedPct: 10, reason: null }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({
      ...base,
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: 0.25,
      reason: null,
    }),
  ).toThrow();
  expect(
    QuotaWindowSchema.parse({
      ...base,
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: null,
      reason: null,
    }).state,
  ).toBe('not_applicable');
});

test('observed requires at least one numeric bound within valid range', () => {
  expect(DirectQuotaWindowSchema).toBe(QuotaWindowSchema);
  expect(() =>
    QuotaWindowSchema.parse({
      ...base,
      state: 'observed',
      usedPct: null,
      remainingFraction: null,
      reason: null,
    }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({ ...base, state: 'observed', usedPct: 101, reason: null }),
  ).toThrow();
  expect(() =>
    QuotaWindowSchema.parse({
      ...base,
      state: 'observed',
      usedPct: null,
      remainingFraction: 1.1,
      reason: null,
    }),
  ).toThrow();

  const parsed = QuotaWindowSchema.parse({
    ...base,
    state: 'observed',
    usedPct: 62,
    remainingFraction: 0.38,
    reason: null,
  });
  expect(parsed.usedPct).toBe(62);
  expect(parsed.remainingFraction).toBe(0.38);
});

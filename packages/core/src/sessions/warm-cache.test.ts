import { expect, it } from 'vitest';
import { type CachePair, calibrateWarmCache } from './warm-cache.js';

it('requires ten pairs and enables affinity only with a seeded positive confidence bound', () => {
  const samples: CachePair[] = Array.from({ length: 10 }, (_, i) => ({
    fresh: i / 100,
    resumed: 0.5 + i / 100,
    ageSec: 75 + i,
    freshRunId: `cold-${i}`,
    resumedRunId: `warm-${i}`,
  }));
  expect(calibrateWarmCache(samples.slice(1), 42)).toBeNull();
  const result = calibrateWarmCache(samples, 42);
  expect(result).toMatchObject({ passed: true, ttlSec: 75, pairs: 10 });
  expect(calibrateWarmCache(samples, 42)).toEqual(result);
  expect(
    calibrateWarmCache(
      samples.map((s) => ({ ...s, resumed: s.fresh })),
      42,
    )?.passed,
  ).toBe(false);
});

import { describe, expect, it } from 'vitest';
import { PANE_MIN_HEIGHT, resizeWeights, weightOf } from './paneWeights';

describe('resizeWeights', () => {
  it('moves weight from one pane to its neighbour in proportion to the pixel delta', () => {
    // 200 px per weight unit: +60 px grows `a` by 0.3 and shrinks `b` by 0.3.
    const next = resizeWeights({ a: 1, b: 1 }, 'a', 'b', 60, 200);
    expect(next.a).toBeCloseTo(1.3);
    expect(next.b).toBeCloseTo(0.7);
  });

  it('treats a pane without a stored weight as 1', () => {
    expect(weightOf({}, 'x')).toBe(1);
    expect(resizeWeights({}, 'a', 'b', 40, 200)).toEqual({ a: 1.2, b: 0.8 });
  });

  it('never shrinks a pane below the minimum height', () => {
    expect(PANE_MIN_HEIGHT).toBe(120);
    // 200 px per weight, min 120 px = 0.6 weight: `b` can lose at most 0.4.
    const next = resizeWeights({ a: 1, b: 1 }, 'a', 'b', 10_000, 200);
    expect(next.a).toBeCloseTo(1.4);
    expect(next.b).toBeCloseTo(0.6);
    const up = resizeWeights({ a: 1, b: 1 }, 'a', 'b', -10_000, 200);
    expect(up.a).toBeCloseTo(0.6);
    expect(up.b).toBeCloseTo(1.4);
  });

  it('does nothing when the size is unknown, the delta is zero or both panes are already at the minimum', () => {
    const weights = { a: 1, b: 1 };
    expect(resizeWeights(weights, 'a', 'b', 50, 0)).toBe(weights);
    expect(resizeWeights(weights, 'a', 'b', 0, 200)).toBe(weights);
    // 100 px per weight and a 120 px minimum: neither pane can give anything.
    expect(resizeWeights(weights, 'a', 'b', 50, 100)).toBe(weights);
  });
});

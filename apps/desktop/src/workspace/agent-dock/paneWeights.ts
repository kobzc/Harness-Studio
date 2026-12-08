/** Minimum height of an expanded Agent Dock pane, in px. */
export const PANE_MIN_HEIGHT = 120;
/** Keyboard step of a pane splitter, in px. */
export const PANE_SPLITTER_STEP_PX = 16;

export type PaneWeights = Readonly<Record<string, number>>;

export function weightOf(weights: PaneWeights, id: string): number {
  return weights[id] ?? 1;
}

/**
 * Moves the splitter between panes `a` (above) and `b` (below) by `deltaPx`, keeping both at
 * least `minPx` tall. `pxPerWeight` is how many px one unit of weight currently renders as.
 * Pure: returns the same object when nothing can move.
 */
export function resizeWeights(
  weights: PaneWeights,
  a: string,
  b: string,
  deltaPx: number,
  pxPerWeight: number,
  minPx: number = PANE_MIN_HEIGHT,
): PaneWeights {
  if (!(pxPerWeight > 0) || deltaPx === 0) {
    return weights;
  }
  const wa = weightOf(weights, a);
  const wb = weightOf(weights, b);
  const minWeight = minPx / pxPerWeight;
  const lowest = minWeight - wa;
  const highest = wb - minWeight;
  if (lowest > highest) {
    return weights;
  }
  const shift = Math.max(lowest, Math.min(highest, deltaPx / pxPerWeight));
  if (shift === 0) {
    return weights;
  }
  return { ...weights, [a]: wa + shift, [b]: wb - shift };
}

import { coreCall } from '../lib/core';

/**
 * `perf.mark first-useful-data`, once per app process (D-05): called when a quota orb shows an
 * `observed` window with a real number, never for an empty list or only unavailable windows.
 * A failed call re-arms the guard so the mark is retried instead of being lost.
 */
let emitted = false;

export function markFirstUsefulData(): void {
  if (emitted) {
    return;
  }
  emitted = true;
  void coreCall('perf.mark', {
    name: 'first-useful-data',
    ms: Math.round(performance.now()),
  }).catch(() => {
    emitted = false;
  });
}

/** Test seam: clears the module-level guard. */
export function resetFirstUsefulDataForTests(): void {
  emitted = false;
}

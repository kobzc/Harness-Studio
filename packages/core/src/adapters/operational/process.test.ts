import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import type { SafeChild, SafeChildResult } from '../../proc/run.js';
import { watchProviderActivity } from './process.js';

it('gives active streams time beyond three minutes and terminates a silent child tree', () => {
  vi.useFakeTimers();
  const stdout = new PassThrough();
  const kill = vi.fn(async () => undefined);
  const child = {
    stdout,
    kill,
    result: new Promise<SafeChildResult>(() => undefined),
  } as unknown as SafeChild;
  const watchdog = watchProviderActivity(child);
  try {
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(120_000);
      stdout.write('active\n');
    }
    expect(kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600_001);
    expect(kill).toHaveBeenCalledOnce();
    expect(watchdog.timedOut()).toBe(true);
  } finally {
    watchdog.stop();
    stdout.destroy();
    vi.useRealTimers();
  }
});

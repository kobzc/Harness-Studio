import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isProcessAlive,
  PARENT_PID_ENV,
  PARENT_POLL_INTERVAL_MS,
  parseParentPid,
  startParentWatchdog,
} from './parent-watchdog.js';

describe('parent watchdog (QA-A)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads HARNESS_STUDIO_PARENT_PID; anything but a positive integer means "no watchdog"', () => {
    expect(PARENT_PID_ENV).toBe('HARNESS_STUDIO_PARENT_PID');
    expect(parseParentPid('4242')).toBe(4242);
    expect(parseParentPid(' 17 ')).toBe(17);
    for (const raw of [undefined, '', '0', '-3', 'abc', '12abc', '1.5']) {
      expect(parseParentPid(raw)).toBeNull();
    }
  });

  it('polls every ~2 s and fires once when the parent is gone, then stops polling', async () => {
    vi.useFakeTimers();
    let alive = true;
    const isAlive = vi.fn(() => alive);
    const onParentGone = vi.fn();
    startParentWatchdog({ parentPid: 4242, isAlive, onParentGone });
    expect(PARENT_POLL_INTERVAL_MS).toBe(2000);

    await vi.advanceTimersByTimeAsync(2000);
    expect(isAlive).toHaveBeenCalledWith(4242);
    expect(onParentGone).not.toHaveBeenCalled();

    alive = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(onParentGone).toHaveBeenCalledTimes(1);

    const polls = isAlive.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(isAlive).toHaveBeenCalledTimes(polls);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it('stop() ends polling (clean core shutdown)', async () => {
    vi.useFakeTimers();
    const isAlive = vi.fn(() => false);
    const onParentGone = vi.fn();
    const watchdog = startParentWatchdog({ parentPid: 1, isAlive, onParentGone, intervalMs: 500 });
    watchdog.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(isAlive).not.toHaveBeenCalled();
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it('the default probe sees this process alive and a reaped PID as gone', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    // A PID above the Windows/Linux ranges is never assigned.
    expect(isProcessAlive(2 ** 31 - 2)).toBe(false);
  });

  it('a probe that throws counts as alive (never shut down on a probe bug)', async () => {
    vi.useFakeTimers();
    const onParentGone = vi.fn();
    startParentWatchdog({
      parentPid: 7,
      isAlive: () => {
        throw new Error('probe failed');
      },
      onParentGone,
    });
    await vi.advanceTimersByTimeAsync(6000);
    expect(onParentGone).not.toHaveBeenCalled();
  });
});

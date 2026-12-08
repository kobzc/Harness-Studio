/**
 * Parent-PID watchdog (QA-A). The desktop supervisor passes its PID in
 * `HARNESS_STUDIO_PARENT_PID`; when that process is gone the core shuts down cleanly instead of
 * living on as an orphan that keeps the named pipe (next launch: `EADDRINUSE`). On Windows the
 * supervisor's kill-on-close Job Object is the primary guarantee; this is the cross-platform
 * backup.
 */

export const PARENT_PID_ENV = 'HARNESS_STUDIO_PARENT_PID';
export const PARENT_POLL_INTERVAL_MS = 2000;

/** A positive integer PID, or `null` (unset/invalid: no watchdog). */
export function parseParentPid(raw: string | undefined): number | null {
  const trimmed = raw?.trim() ?? '';
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const pid = Number(trimmed);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/** `process.kill(pid, 0)`: alive unless the OS says there is no such process (`ESRCH`). */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export interface ParentWatchdogOptions {
  parentPid: number;
  onParentGone: () => void;
  intervalMs?: number;
  isAlive?: (pid: number) => boolean;
}

export interface ParentWatchdog {
  stop(): void;
}

/**
 * Polls `isAlive(parentPid)` every `intervalMs` (default 2 s) and calls `onParentGone` once when
 * it returns false. The timer is unref'd: it never keeps the core alive by itself.
 */
export function startParentWatchdog(options: ParentWatchdogOptions): ParentWatchdog {
  const isAlive = options.isAlive ?? isProcessAlive;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  timer = setInterval(() => {
    let alive: boolean;
    try {
      alive = isAlive(options.parentPid);
    } catch {
      alive = true;
    }
    if (!alive) {
      stop();
      options.onParentGone();
    }
  }, options.intervalMs ?? PARENT_POLL_INTERVAL_MS);
  timer.unref?.();
  return { stop };
}

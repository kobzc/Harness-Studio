import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuotaWindowSchema } from '@hs/protocol';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { readRecording } from '../../raw/ndjson-recorder.js';
import {
  ANTIGRAVITY_QUOTA_TTL_MS,
  AntigravityQuotaReader,
  parseAntigravityUsagePayload,
} from './antigravity.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../../../..');
const AGY_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/antigravity/1.5.23/quota-read/stream.ndjson');

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-agy-quota-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function loadFixtureAgyUsageLine(): Promise<string> {
  const entries = await readRecording(AGY_QUOTA_FIXTURE);
  const usageLines = entries.filter(
    (entry) => entry.dir === 'in' && entry.line.trimStart().startsWith('{'),
  );
  // Sample #2/#3 match expected.json
  const target = usageLines[1] ?? usageLines[0];
  if (!target) {
    throw new Error('Antigravity quota fixture missing usage JSON line');
  }
  return target.line;
}

describe('telemetry/quota/antigravity', () => {
  test('parses real M0 Antigravity /usage fixture with remaining_fraction and epoch reset_time -> null', async () => {
    const rawJson = await loadFixtureAgyUsageLine();
    const result = await parseAntigravityUsagePayload(rawJson, {
      plan: 'antigravity:pro',
      now: new Date('2026-12-05T00:00:00.000Z'),
    });

    expect(result.rawRef).toBeNull();
    expect(result.windows).toHaveLength(4);
    for (const w of result.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('observed');
    }

    const geminiWeekly = result.windows.find((w) => w.bucket === 'gemini' && w.window === '7d');
    const gemini5h = result.windows.find((w) => w.bucket === 'gemini' && w.window === '5h');
    const thirdPartyWeekly = result.windows.find((w) => w.bucket === '3p' && w.window === '7d');
    const thirdParty5h = result.windows.find((w) => w.bucket === '3p' && w.window === '5h');

    expect(geminiWeekly).toMatchObject({
      usedPct: 49.42,
      remainingFraction: 0.5058005452156067,
      resetsAt: '2026-12-08T17:51:03.000Z',
    });
    expect(gemini5h).toMatchObject({
      usedPct: 15.86,
      remainingFraction: 0.8413963317871094,
      resetsAt: '2026-12-05T02:19:53.000Z',
    });
    expect(thirdPartyWeekly).toMatchObject({
      usedPct: 95.78,
      remainingFraction: 0.04222412034869194,
      resetsAt: '2026-12-07T18:25:58.000Z',
    });
    expect(thirdParty5h).toMatchObject({
      usedPct: 0,
      remainingFraction: 1,
      resetsAt: null,
    });
  });

  test('preserves Antigravity Free and Plus 5h readings when they contradict the catalog', async () => {
    const rawJson = await loadFixtureAgyUsageLine();

    for (const plan of ['antigravity:free', 'antigravity:plus'] as const) {
      const result = await parseAntigravityUsagePayload(rawJson, {
        plan,
        now: new Date('2026-12-05T00:00:00.000Z'),
      });
      const fiveHourWindows = result.windows.filter((w) => w.window === '5h');
      const weeklyWindows = result.windows.filter((w) => w.window === '7d');

      expect(fiveHourWindows).toHaveLength(2);
      for (const w of fiveHourWindows) {
        expect(QuotaWindowSchema.parse(w)).toEqual(w);
        expect(w.state).toBe('observed');
        expect(w.reason).toBe('plan_window_contradiction');
        expect(w.usedPct).toEqual(expect.any(Number));
        expect(w.remainingFraction).toEqual(expect.any(Number));
      }
      expect(weeklyWindows).toHaveLength(2);
      for (const w of weeklyWindows) {
        expect(w.state).toBe('observed');
      }
    }
  });

  test('5-minute TTL cache avoids 2nd CLI call within TTL using Vitest fake timers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T00:00:00.000Z'));

    const rawJson = await loadFixtureAgyUsageLine();
    const runUsageCommand = vi.fn(async () => rawJson);

    const reader = new AntigravityQuotaReader({
      plan: 'antigravity:pro',
      runUsageCommand,
    });

    const first = await reader.read();
    expect(runUsageCommand).toHaveBeenCalledTimes(1);
    expect(first.fromCache).toBe(false);

    // 4m59s later -> still inside 5-minute TTL, must NOT spawn/invoke 2nd call
    vi.advanceTimersByTime(ANTIGRAVITY_QUOTA_TTL_MS - 1000);
    const second = await reader.read();
    expect(runUsageCommand).toHaveBeenCalledTimes(1);
    expect(second.fromCache).toBe(true);
    expect(second.windows).toEqual(first.windows);

    // 1s later -> TTL expired (exact 5 minutes), invokes CLI again
    vi.advanceTimersByTime(1000);
    const third = await reader.read();
    expect(runUsageCommand).toHaveBeenCalledTimes(2);
    expect(third.fromCache).toBe(false);

    // Forced read bypasses active TTL
    const forced = await reader.read({ force: true });
    expect(runUsageCommand).toHaveBeenCalledTimes(3);
    expect(forced.fromCache).toBe(false);
  });

  test('schema drift returns unavailable with redacted rawRef, preserves lastValid, and does not cache drift', async () => {
    const rawDir = createTempDir();
    const validRaw = await loadFixtureAgyUsageLine();
    let call = 0;

    const reader = new AntigravityQuotaReader({
      plan: 'antigravity:pro',
      rawDir,
      runUsageCommand: async () => {
        call += 1;
        if (call === 1) {
          return validRaw;
        }
        if (call === 2) {
          return JSON.stringify({
            status: 'SUCCESS',
            command: { name: 'usage', data: { groups: 'corrupted' } },
            access_token: 'agy-secret-999',
          });
        }
        return validRaw;
      },
    });

    const ok = await reader.read();
    const drift = await reader.read({ force: true, previousWindows: ok.windows });

    expect(drift.rawRef).not.toBeNull();
    expect(drift.windows.length).toBeGreaterThanOrEqual(4);
    for (const w of drift.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('schema_drift');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
      expect(w.rawRef).toBe(drift.rawRef);
      expect(w.lastValid).not.toBeNull();
    }

    if (!drift.rawRef) {
      throw new Error('Expected rawRef');
    }
    const content = readFileSync(drift.rawRef, 'utf8');
    expect(content).not.toContain('agy-secret-999');
    expect(content).toContain('[REDACTED]');

    // Subsequent non-forced read is NOT served from cache after a drift/failure
    const recovered = await reader.read();
    expect(call).toBe(3);
    expect(recovered.windows.every((w) => w.state === 'observed')).toBe(true);
  });

  test('runner failure emits unavailable/cli_error with usedPct null and preserves lastValid', async () => {
    const validRaw = await loadFixtureAgyUsageLine();
    let shouldFail = false;

    const reader = new AntigravityQuotaReader({
      plan: 'antigravity:pro',
      runUsageCommand: async () => {
        if (shouldFail) {
          throw new Error('agy process exited unexpectedly');
        }
        return validRaw;
      },
    });

    const initial = await reader.read();
    shouldFail = true;
    const failed = await reader.read({ force: true, previousWindows: initial.windows });

    expect(failed.windows).toHaveLength(4);
    for (const w of failed.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('cli_error');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
      expect(w.lastValid).not.toBeNull();
    }
    expect(
      failed.windows.find((w) => w.bucket === 'gemini' && w.window === '7d')?.lastValid?.usedPct,
    ).toBe(49.42);
  });
});

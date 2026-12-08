import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuotaWindowSchema } from '@hs/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { readRecording } from '../../raw/ndjson-recorder.js';
import {
  CodexQuotaReader,
  parseCodexRateLimitsNotification,
  parseCodexRateLimitsResponse,
} from './codex.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../../../..');
const CODEX_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/codex/0.173.0/quota-read/stream.ndjson');

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-codex-quota-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function loadFixtureCodexRateLimits(): Promise<{
  readResult: unknown;
  pushParams: unknown;
}> {
  const entries = await readRecording(CODEX_QUOTA_FIXTURE);
  let readResult: unknown = null;
  let pushParams: unknown = null;

  for (const entry of entries) {
    if (entry.dir !== 'in') {
      continue;
    }
    const parsed = JSON.parse(entry.line) as Record<string, unknown>;
    if (parsed.id === 2 && parsed.result !== undefined) {
      readResult = parsed.result;
    }
    if (parsed.method === 'account/rateLimits/updated') {
      pushParams = parsed.params;
    }
  }

  return { readResult, pushParams };
}

describe('telemetry/quota/codex', () => {
  test('parses real M0 Codex quota-read fixture into 2 observed windows for codex:team', async () => {
    const { readResult, pushParams } = await loadFixtureCodexRateLimits();
    const readAt = new Date('2026-12-05T00:00:00.000Z');

    const result = await parseCodexRateLimitsResponse(readResult, { now: readAt });
    expect(result.plan).toBe('codex:team');
    expect(result.rawRef).toBeNull();
    expect(result.windows).toHaveLength(2);

    const w5h = result.windows.find((w) => w.window === '5h');
    const w7d = result.windows.find((w) => w.window === '7d');
    expect(w5h).toBeDefined();
    expect(w7d).toBeDefined();
    if (!w5h || !w7d) {
      throw new Error('Missing windows');
    }

    expect(QuotaWindowSchema.parse(w5h)).toEqual(w5h);
    expect(QuotaWindowSchema.parse(w7d)).toEqual(w7d);

    expect(w5h).toMatchObject({
      providerId: 'codex',
      plan: 'codex:team',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 0,
      remainingFraction: 1,
      resetsAt: new Date(1796437304 * 1000).toISOString(),
      source: 'codex-appserver',
      rawRef: null,
    });

    expect(w7d).toMatchObject({
      providerId: 'codex',
      plan: 'codex:team',
      bucket: 'codex',
      window: '7d',
      state: 'observed',
      usedPct: 53,
      remainingFraction: 0.47,
      resetsAt: new Date(1796900458 * 1000).toISOString(),
      source: 'codex-appserver',
      rawRef: null,
    });

    // Also verifies real M0 push notification shape
    const pushResult = await parseCodexRateLimitsNotification(pushParams, { now: readAt });
    expect(pushResult.windows).toHaveLength(2);
    expect(pushResult.windows.find((w) => w.window === '5h')?.source).toBe('codex-appserver-push');
    expect(pushResult.windows.find((w) => w.window === '7d')?.usedPct).toBe(53);
  });

  test('Codex Plus produces 2 observed windows (5h and 7d)', async () => {
    const reader = new CodexQuotaReader({
      fetchRateLimits: async () => ({
        rateLimitsByLimitId: {
          codex: {
            limitId: 'codex',
            planType: 'plus',
            primary: { usedPercent: 18, windowDurationMins: 300, resetsAt: 1796437304 },
            secondary: { usedPercent: 64, windowDurationMins: 10080, resetsAt: 1796900458 },
          },
        },
      }),
    });

    const result = await reader.read({ now: new Date('2026-12-05T00:00:00.000Z') });
    expect(result.plan).toBe('codex:plus');
    expect(result.windows).toHaveLength(2);
    expect(result.windows.every((w) => w.state === 'observed')).toBe(true);
    expect(result.windows.find((w) => w.window === '5h')?.usedPct).toBe(18);
    expect(result.windows.find((w) => w.window === '7d')?.usedPct).toBe(64);
  });

  test.each([{ planType: 'enterprise' }, { planType: 'unknown' }, {}])(
    'never borrows a previously observed plan for a complete read with %j',
    async (planInfo) => {
      const result = await parseCodexRateLimitsResponse(
        { rateLimits: { ...planInfo, primary: { usedPercent: 18 } } },
        { plan: 'codex:plus' },
      );
      expect(result.plan).toBe('unknown');
      expect(result.windows.every((window) => window.plan === 'unknown')).toBe(true);
    },
  );

  test('inherits the previous plan only when a delta omits the field', async () => {
    const prior = { plan: 'codex:plus' as const };
    const primary = { usedPercent: 18 };
    const omitted = await parseCodexRateLimitsNotification({ primary }, prior);
    const explicit = await parseCodexRateLimitsNotification(
      { primary, planType: 'unknown' },
      prior,
    );
    expect(omitted.plan).toBe('codex:plus');
    expect(explicit.plan).toBe('unknown');
  });

  test('Codex Pro preserves an observed 5h window and records the catalog contradiction', async () => {
    const reader = new CodexQuotaReader({
      fetchRateLimits: async () => ({
        rateLimits: {
          limitId: 'codex',
          planType: 'pro',
          primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1796437304 },
          secondary: { usedPercent: 31, windowDurationMins: 10080, resetsAt: 1796900458 },
        },
      }),
    });

    const result = await reader.read({ now: new Date('2026-12-05T00:00:00.000Z') });
    expect(result.plan).toBe('codex:pro');
    const w5h = result.windows.find((w) => w.window === '5h');
    const w7d = result.windows.find((w) => w.window === '7d');

    expect(w5h).toMatchObject({
      state: 'observed',
      usedPct: 12,
      remainingFraction: 0.88,
      reason: 'plan_window_contradiction',
    });
    expect(w7d?.state).toBe('observed');
    expect(w7d?.usedPct).toBe(31);
    for (const w of result.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
    }
  });

  test('Codex Plus without secondary returns 7d unavailable/field_missing with usedPct null', async () => {
    const reader = new CodexQuotaReader({
      fetchRateLimits: async () => ({
        rateLimits: {
          limitId: 'codex',
          planType: 'plus',
          primary: { usedPercent: 22, windowDurationMins: 300, resetsAt: 1796437304 },
          secondary: null,
        },
      }),
    });

    const result = await reader.read({ now: new Date('2026-12-05T00:00:00.000Z') });
    const w5h = result.windows.find((w) => w.window === '5h');
    const w7d = result.windows.find((w) => w.window === '7d');

    expect(w5h?.state).toBe('observed');
    expect(w5h?.usedPct).toBe(22);

    expect(w7d?.state).toBe('unavailable');
    expect(w7d?.reason).toBe('field_missing');
    expect(w7d?.usedPct).toBeNull();
    expect(w7d?.remainingFraction).toBeNull();
    for (const w of result.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
    }
  });

  test('schema drift returns unavailable with non-null redacted rawRef and preserves lastValid', async () => {
    const rawDir = createTempDir();
    let callCount = 0;

    const reader = new CodexQuotaReader({
      rawDir,
      fetchRateLimits: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            rateLimits: {
              limitId: 'codex',
              planType: 'plus',
              primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 1796437304 },
              secondary: { usedPercent: 45, windowDurationMins: 10080, resetsAt: 1796900458 },
            },
          };
        }
        return {
          totallyDifferentSchema: true,
          access_token: 'codex-secret-token-xyz',
          email: 'owner@example.com',
        };
      },
    });

    const first = await reader.read({ now: new Date('2026-12-05T00:00:00.000Z') });
    const drift = await reader.read({
      plan: 'codex:plus',
      now: new Date('2026-12-05T00:05:00.000Z'),
      previousWindows: first.windows,
    });

    expect(drift.rawRef).not.toBeNull();
    expect(drift.windows).toHaveLength(2);
    for (const w of drift.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('schema_drift');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
      expect(w.rawRef).toBe(drift.rawRef);
      expect(w.lastValid).not.toBeNull();
    }

    expect(drift.windows.find((w) => w.window === '5h')?.lastValid?.usedPct).toBe(14);
    expect(drift.windows.find((w) => w.window === '7d')?.lastValid?.usedPct).toBe(45);

    if (!drift.rawRef) {
      throw new Error('Expected rawRef');
    }
    const rawContent = readFileSync(drift.rawRef, 'utf8');
    expect(rawContent).not.toContain('codex-secret-token-xyz');
    expect(rawContent).not.toContain('owner@example.com');
    expect(rawContent).toContain('[REDACTED]');
  });

  test('runner failure preserves usedPct: null and attaches lastValid', async () => {
    const prior = (
      await parseCodexRateLimitsResponse(
        {
          rateLimits: {
            limitId: 'codex',
            planType: 'plus',
            primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1796437304 },
            secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: 1796900458 },
          },
        },
        { now: new Date('2026-12-05T00:00:00.000Z') },
      )
    ).windows;

    const reader = new CodexQuotaReader({
      fetchRateLimits: async () => {
        throw new Error('process crashed');
      },
    });

    const failed = await reader.read({
      plan: 'codex:plus',
      now: new Date('2026-12-05T00:10:00.000Z'),
      previousWindows: prior,
    });

    expect(failed.windows).toHaveLength(2);
    for (const w of failed.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('cli_error');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
    }
    expect(failed.windows.find((w) => w.window === '5h')?.lastValid?.usedPct).toBe(10);
    expect(failed.windows.find((w) => w.window === '7d')?.lastValid?.usedPct).toBe(20);
  });

  test('sparse push delta updates only provided window without clobbering missing secondary', async () => {
    const pushResult = await parseCodexRateLimitsNotification(
      {
        rateLimits: {
          limitId: 'codex',
          planType: 'plus',
          primary: { usedPercent: 27, windowDurationMins: 300, resetsAt: 1796437304 },
        },
      },
      { now: new Date('2026-12-05T00:15:00.000Z') },
    );

    expect(pushResult.windows).toHaveLength(1);
    expect(pushResult.windows[0]).toMatchObject({
      window: '5h',
      state: 'observed',
      usedPct: 27,
      source: 'codex-appserver-push',
    });
  });
});

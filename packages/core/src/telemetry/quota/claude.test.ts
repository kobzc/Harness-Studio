import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuotaWindowSchema } from '@hs/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { readRecording } from '../../raw/ndjson-recorder.js';
import {
  ClaudeQuotaReader,
  parseClaudeRateLimitEvent,
  parseClaudeStatusLinePayload,
  parseClaudeUsageOutput,
} from './claude.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../../../..');
const CLAUDE_QUOTA_FIXTURE = join(REPO_ROOT, 'fixtures/claude/2.1.334/quota-read/stream.ndjson');
const CLAUDE_SINGLE_TURN_FIXTURE = join(
  REPO_ROOT,
  'fixtures/claude/2.1.334/single-turn/stream.ndjson',
);

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-claude-quota-'));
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

describe('telemetry/quota/claude', () => {
  test('parses real M0 Claude /usage --output-format json fixture (num_turns=0, local_command=usage)', async () => {
    const entries = await readRecording(CLAUDE_QUOTA_FIXTURE);
    const jsonResultLine = entries.find((e) => {
      if (e.dir !== 'in') return false;
      const obj = JSON.parse(e.line) as Record<string, unknown>;
      return obj.type === 'result' && obj.local_command === 'usage';
    });
    if (!jsonResultLine) {
      throw new Error('Claude /usage json result line missing in fixture');
    }

    const result = await parseClaudeUsageOutput(jsonResultLine.line, {
      plan: 'claude:max',
      now: new Date('2026-12-04T22:00:00.000Z'),
    });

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
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'claude',
      window: '5h',
      state: 'observed',
      usedPct: 89,
      remainingFraction: 0.11,
      source: 'claude-usage-cli',
    });
    expect(w5h.resetsAt).toBe('2026-12-05T00:39:00.000Z');

    expect(w7d).toMatchObject({
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'claude',
      window: '7d',
      state: 'observed',
      usedPct: 10,
      remainingFraction: 0.9,
      source: 'claude-usage-cli',
    });
    expect(w7d.resetsAt).toBe('2026-12-11T19:59:00.000Z');
  });

  test('parses real M0 Claude stream-json assistant usage_report.rate_limits fixture', async () => {
    const entries = await readRecording(CLAUDE_QUOTA_FIXTURE);
    const assistantLine = entries.find((e) => {
      if (e.dir !== 'in') return false;
      const obj = JSON.parse(e.line) as Record<string, unknown>;
      return obj.type === 'assistant' && obj.usage_report !== undefined;
    });
    if (!assistantLine) {
      throw new Error('Claude assistant usage_report line missing in fixture');
    }

    const result = await parseClaudeUsageOutput(assistantLine.line, {
      plan: 'claude:pro',
      now: new Date('2026-12-04T22:00:08.719Z'),
    });

    expect(result.windows).toHaveLength(2);
    expect(result.windows.find((w) => w.window === '5h')).toMatchObject({
      state: 'observed',
      usedPct: 89,
      resetsAt: '2026-12-05T00:39:59.931Z',
    });
    expect(result.windows.find((w) => w.window === '7d')).toMatchObject({
      state: 'observed',
      usedPct: 10,
      resetsAt: '2026-12-11T19:59:59.931Z',
    });
  });

  test('parses real M0 Claude stream rate_limit_event fixture', async () => {
    const entries = await readRecording(CLAUDE_SINGLE_TURN_FIXTURE);
    const rateLimitLine = entries.find((e) => {
      if (e.dir !== 'in') return false;
      const obj = JSON.parse(e.line) as Record<string, unknown>;
      return obj.type === 'rate_limit_event';
    });
    if (!rateLimitLine) {
      throw new Error('Claude rate_limit_event line missing in fixture');
    }

    const parsedEvent = JSON.parse(rateLimitLine.line) as unknown;
    const result = await parseClaudeRateLimitEvent(parsedEvent, {
      plan: 'claude:max',
      now: new Date('2026-12-04T21:59:37.314Z'),
    });

    expect(result.overageStatus).toBe('rejected');
    expect(result.windows).toHaveLength(2);
    for (const w of result.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
    }

    expect(result.windows.find((w) => w.window === '5h')).toMatchObject({
      state: 'observed',
      usedPct: 88,
      remainingFraction: 0.12,
      resetsAt: new Date(1796431200 * 1000).toISOString(),
      source: 'claude-rate-limit-event',
    });
    expect(result.windows.find((w) => w.window === '7d')).toMatchObject({
      state: 'observed',
      usedPct: 10,
      remainingFraction: 0.9,
      resetsAt: new Date(1797019200 * 1000).toISOString(),
      source: 'claude-rate-limit-event',
    });
  });

  test('parses Claude statusLine inbox payload', async () => {
    const result = await parseClaudeStatusLinePayload(
      {
        session_id: 'sess-1',
        version: '2.1.334',
        rate_limits: {
          five_hour: { used_percentage: 4, resets_at: 1796449800 },
          seven_day: { used_percentage: 11, resets_at: 1797019200 },
        },
      },
      {
        plan: 'claude:max',
        now: new Date('2026-12-05T00:00:00.000Z'),
      },
    );

    expect(result.windows).toHaveLength(2);
    for (const w of result.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
    }
    expect(result.windows.find((w) => w.window === '5h')).toMatchObject({
      state: 'observed',
      usedPct: 4,
      remainingFraction: 0.96,
      resetsAt: new Date(1796449800 * 1000).toISOString(),
      source: 'claude-statusline-inbox',
    });
    expect(result.windows.find((w) => w.window === '7d')).toMatchObject({
      state: 'observed',
      usedPct: 11,
      remainingFraction: 0.89,
      resetsAt: new Date(1797019200 * 1000).toISOString(),
      source: 'claude-statusline-inbox',
    });
  });

  test('preserves a measured Claude Ultra 5h window including a true zero', async () => {
    const result = await parseClaudeStatusLinePayload(
      {
        rate_limits: {
          five_hour: { used_percentage: 0, resets_at: 1796449800 },
          seven_day: { used_percentage: 25, resets_at: 1797019200 },
        },
      },
      { plan: 'claude:ultra', now: new Date('2026-12-05T00:00:00.000Z') },
    );

    const w5h = result.windows.find((w) => w.window === '5h');
    const w7d = result.windows.find((w) => w.window === '7d');
    expect(w5h?.state).toBe('observed');
    expect(w5h?.reason).toBe('plan_window_contradiction');
    expect(w5h?.usedPct).toBe(0);
    expect(w5h?.remainingFraction).toBe(1);
    expect(w7d?.state).toBe('observed');
    expect(w7d?.usedPct).toBe(25);
  });

  test('schema drift records redacted rawRef and preserves lastValid with usedPct null', async () => {
    const rawDir = createTempDir();
    const prior = (
      await parseClaudeStatusLinePayload(
        {
          rate_limits: {
            five_hour: { used_percentage: 42, resets_at: 1796449800 },
            seven_day: { used_percentage: 15, resets_at: 1797019200 },
          },
        },
        { plan: 'claude:max', now: new Date('2026-12-05T00:00:00.000Z') },
      )
    ).windows;

    const reader = new ClaudeQuotaReader({
      plan: 'claude:max',
      rawDir,
      runUsageCommand: async () =>
        JSON.stringify({
          type: 'result',
          local_command: 'usage',
          result: 'Completely redesigned text format without percentages sk-ant-secret-key',
        }),
    });

    const drift = await reader.read({
      now: new Date('2026-12-05T00:10:00.000Z'),
      previousWindows: prior,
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
    expect(drift.windows.find((w) => w.window === '5h')?.lastValid?.usedPct).toBe(42);
    expect(drift.windows.find((w) => w.window === '7d')?.lastValid?.usedPct).toBe(15);

    if (!drift.rawRef) {
      throw new Error('Expected rawRef');
    }
    const content = readFileSync(drift.rawRef, 'utf8');
    expect(content).not.toContain('sk-ant-secret-key');
    expect(content).toContain('[REDACTED]');
  });

  test('readFromInbox parses statusline-*.ndjson and reports inbox_empty when absent, preserving lastValid on CLI auth failure', async () => {
    const inboxDir = createTempDir();
    const reader = new ClaudeQuotaReader({
      plan: 'claude:max',
      inboxDir,
      runUsageCommand: async () =>
        JSON.stringify({
          is_error: true,
          api_error: 'no_credential',
          result: 'Not logged in · Please run /login',
        }),
    });

    const empty = await reader.readFromInbox({ now: new Date('2026-12-05T00:00:00.000Z') });
    expect(empty.windows).toHaveLength(2);
    expect(
      empty.windows.every((w) => w.state === 'unavailable' && w.reason === 'inbox_empty'),
    ).toBe(true);

    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      join(inboxDir, 'statusline-777.ndjson'),
      `${JSON.stringify({
        t: '2026-12-05T00:05:00.000Z',
        payload: {
          session_id: 's-inbox',
          rate_limits: {
            five_hour: { used_percentage: 7, resets_at: 1796449800 },
            seven_day: { used_percentage: 19, resets_at: 1797019200 },
          },
        },
      })}\n`,
      'utf8',
    );

    const fromInbox = await reader.readFromInbox();
    expect(fromInbox.windows.find((w) => w.window === '5h')?.usedPct).toBe(7);
    expect(fromInbox.windows.find((w) => w.window === '7d')?.usedPct).toBe(19);

    const authErr = await reader.read({
      now: new Date('2026-12-05T00:10:00.000Z'),
      previousWindows: fromInbox.windows,
    });
    expect(authErr.windows).toHaveLength(2);
    for (const w of authErr.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('auth_required');
      expect(w.usedPct).toBeNull();
      expect(w.remainingFraction).toBeNull();
      expect(w.lastValid).not.toBeNull();
    }
    expect(authErr.windows.find((w) => w.window === '5h')?.lastValid?.usedPct).toBe(7);
  });

  test('readFromInbox ignores trailing non-quota statusLine ticks and avoids spurious schema_drift when no entry has rate_limits', async () => {
    const inboxDir = createTempDir();
    const rawDir = createTempDir();
    const { writeFileSync } = await import('node:fs');

    // Case 1: Only non-quota ticks (model + context_window, no rate_limits) -> field_missing, rawRef: null
    const file = join(inboxDir, 'statusline-900.ndjson');
    writeFileSync(
      file,
      `${JSON.stringify({
        t: '2026-12-05T00:01:00.000Z',
        payload: {
          session_id: 's-nonquota',
          model: { id: 'claude-haiku-5-5', display_name: 'Haiku 5.5' },
          context_window: { used_percentage: 4 },
        },
      })}\n`,
      'utf8',
    );

    const reader = new ClaudeQuotaReader({
      plan: 'claude:max',
      inboxDir,
      rawDir,
    });

    const noRateLimits = await reader.readFromInbox({ now: new Date('2026-12-05T00:02:00.000Z') });
    expect(noRateLimits.rawRef).toBeNull();
    expect(noRateLimits.windows).toHaveLength(2);
    for (const w of noRateLimits.windows) {
      expect(QuotaWindowSchema.parse(w)).toEqual(w);
      expect(w.state).toBe('unavailable');
      expect(w.reason).toBe('field_missing');
      expect(w.rawRef).toBeNull();
      expect(w.usedPct).toBeNull();
    }

    // Case 2: Valid rate_limits tick followed by a newer non-quota tick -> scans back to valid rate_limits
    writeFileSync(
      file,
      `${[
        JSON.stringify({
          t: '2026-12-05T00:03:00.000Z',
          payload: {
            session_id: 's-mixed',
            rate_limits: {
              five_hour: { used_percentage: 23, resets_at: 1796449800 },
              seven_day: { used_percentage: 14, resets_at: 1797019200 },
            },
          },
        }),
        JSON.stringify({
          t: '2026-12-05T00:04:00.000Z',
          payload: {
            session_id: 's-mixed',
            model: { id: 'claude-haiku-5-5' },
            context_window: { used_percentage: 9 },
          },
        }),
      ].join('\n')}\n`,
      'utf8',
    );

    const scanned = await reader.readFromInbox();
    expect(scanned.rawRef).toBeNull();
    expect(scanned.windows.find((w) => w.window === '5h')).toMatchObject({
      state: 'observed',
      usedPct: 23,
    });
    expect(scanned.windows.find((w) => w.window === '7d')).toMatchObject({
      state: 'observed',
      usedPct: 14,
    });

    // Case 3: Entry with genuinely malformed rate_limits still emits schema_drift + redacted rawRef
    writeFileSync(
      file,
      `${JSON.stringify({
        t: '2026-12-05T00:05:00.000Z',
        payload: {
          session_id: 's-malformed',
          rate_limits: 'corrupted-shape',
        },
      })}\n`,
      'utf8',
    );

    const malformed = await reader.readFromInbox();
    expect(malformed.rawRef).not.toBeNull();
    expect(
      malformed.windows.every((w) => w.state === 'unavailable' && w.reason === 'schema_drift'),
    ).toBe(true);
  });
});

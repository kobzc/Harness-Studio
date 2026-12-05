import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { readStatusLineInbox, StatusLineInboxTailer } from './inbox.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-inbox-test-'));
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

describe('telemetry/inbox', () => {
  test('reads statusline-*.ndjson across files with spaces/accents, skips malformed lines, and extracts latest globally & per session', async () => {
    const inboxDir = join(createTempDir(), 'Relatórios de planejamento', 'ação', 'inbox');
    mkdirSync(inboxDir, { recursive: true });

    const file1 = join(inboxDir, 'statusline-1001.ndjson');
    const file2 = join(inboxDir, 'statusline-1002.ndjson');
    const ignored = join(inboxDir, 'unrelated.ndjson');

    writeFileSync(
      file1,
      `${[
        JSON.stringify({
          t: '2026-12-05T00:01:00.000Z',
          payload: {
            session_id: 'sess-a',
            rate_limits: { five_hour: { used_percentage: 4, resets_at: 1796449800 } },
          },
        }),
        '{not valid json at all',
        JSON.stringify({ t: '2026-12-05T00:01:30.000Z', payload: 'plain string ignored' }),
        JSON.stringify({
          t: '2026-12-05T00:03:00.000Z',
          payload: {
            session_id: 'sess-a',
            rate_limits: { five_hour: { used_percentage: 9, resets_at: 1796449800 } },
          },
        }),
      ].join('\n')}\n`,
      'utf8',
    );

    writeFileSync(
      file2,
      [
        JSON.stringify({
          t: '2026-12-05T00:02:00.000Z',
          payload: {
            session_id: 'sess-b',
            rate_limits: { five_hour: { used_percentage: 7, resets_at: 1796449800 } },
          },
        }),
        '{"t":"2026-12-05T00:04:00.000Z","payload":{"truncated":true', // partial write
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      ignored,
      `${JSON.stringify({ t: '2026-12-05T01:00:00.000Z', payload: { session_id: 'ignored' } })}\n`,
      'utf8',
    );

    const result = await readStatusLineInbox({ inboxDir });
    expect(result.filesRead).toBe(2);
    expect(result.entries).toHaveLength(3);
    expect(result.skippedLines).toBe(3);
    expect(result.latest?.sessionId).toBe('sess-a');
    expect(result.latest?.t).toBe('2026-12-05T00:03:00.000Z');
    expect(result.latestWithRateLimits?.t).toBe('2026-12-05T00:03:00.000Z');
    expect(result.latestBySession['sess-a']?.t).toBe('2026-12-05T00:03:00.000Z');
    expect(result.latestBySession['sess-b']?.t).toBe('2026-12-05T00:02:00.000Z');
  });

  test('latestWithRateLimits skips newer non-quota statusLine ticks', async () => {
    const inboxDir = createTempDir();
    writeFileSync(
      join(inboxDir, 'statusline-500.ndjson'),
      `${[
        JSON.stringify({
          t: '2026-12-05T00:01:00.000Z',
          payload: {
            session_id: 's1',
            rate_limits: { five_hour: { used_percentage: 5 } },
          },
        }),
        JSON.stringify({
          t: '2026-12-05T00:02:00.000Z',
          payload: {
            session_id: 's1',
            model: 'claude-haiku-5-5',
            context_window: { used_percentage: 3 },
          },
        }),
      ].join('\n')}\n`,
      'utf8',
    );

    const result = await readStatusLineInbox({ inboxDir });
    expect(result.latest?.t).toBe('2026-12-05T00:02:00.000Z');
    expect(result.latestWithRateLimits?.t).toBe('2026-12-05T00:01:00.000Z');
  });

  test('StatusLineInboxTailer handles missing dir, incremental appends, partial trailing writes, and truncation', async () => {
    const inboxDir = join(createTempDir(), 'ação inbox');
    const tailer = new StatusLineInboxTailer({ inboxDir });

    // Missing directory returns empty without throwing
    expect(await tailer.poll()).toEqual([]);
    expect(tailer.getLatest()).toBeNull();

    mkdirSync(inboxDir, { recursive: true });
    const file = join(inboxDir, 'statusline-42.ndjson');

    const line1 = JSON.stringify({
      t: '2026-12-05T00:10:00.000Z',
      payload: {
        session_id: 's1',
        rate_limits: { five_hour: { used_percentage: 12, resets_at: 1796449800 } },
      },
    });
    const line2 = JSON.stringify({
      t: '2026-12-05T00:11:00.000Z',
      payload: {
        session_id: 's1',
        rate_limits: { five_hour: { used_percentage: 15, resets_at: 1796449800 } },
      },
    });

    // Write complete line 1 + first half of line 2 (no trailing newline yet)
    writeFileSync(file, `${line1}\n${line2.slice(0, 30)}`, 'utf8');

    const batch1 = await tailer.poll();
    expect(batch1).toHaveLength(1);
    expect(batch1[0]?.t).toBe('2026-12-05T00:10:00.000Z');

    // Finish writing line 2
    appendFileSync(file, `${line2.slice(30)}\n`, 'utf8');
    const batch2 = await tailer.poll();
    expect(batch2).toHaveLength(1);
    expect(batch2[0]?.t).toBe('2026-12-05T00:11:00.000Z');
    expect(tailer.getLatest('s1')?.t).toBe('2026-12-05T00:11:00.000Z');

    // No new bytes -> empty poll
    expect(await tailer.poll()).toEqual([]);

    // File rotated/truncated with a shorter newer snapshot
    const line3 = JSON.stringify({
      t: '2026-12-05T00:12:00.000Z',
      payload: { session_id: 's1', rate_limits: { five_hour: { used_percentage: 20 } } },
    });
    writeFileSync(file, `${line3}\n`, 'utf8');
    const batch3 = await tailer.poll();
    expect(batch3).toHaveLength(1);
    expect(batch3[0]?.t).toBe('2026-12-05T00:12:00.000Z');
  });
});

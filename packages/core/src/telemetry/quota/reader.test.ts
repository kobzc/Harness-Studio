import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { readRecording } from '../../raw/ndjson-recorder.js';
import { normalizeQuotaWindow } from './normalize.js';
import { buildLastValidLookup, recordRawQuotaPayload } from './reader.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-quota-reader-'));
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

describe('telemetry/quota/reader', () => {
  test('recordRawQuotaPayload writes redacted NDJSON in paths with spaces and accents', async () => {
    const rawDir = join(createTempDir(), 'Relatórios de planejamento', 'ação');
    const rawRef = await recordRawQuotaPayload({
      rawDir,
      providerId: 'codex',
      kind: 'schema-drift',
      rawPayload: {
        unexpected: true,
        access_token: 'super-secret-token-123',
        email: 'user@example.com',
        key: 'sk-ant-api03-secret999',
      },
    });

    expect(rawRef).not.toBeNull();
    if (!rawRef) {
      throw new Error('Expected rawRef');
    }

    const diskText = readFileSync(rawRef, 'utf8');
    expect(diskText).not.toContain('super-secret-token-123');
    expect(diskText).not.toContain('user@example.com');
    expect(diskText).not.toContain('sk-ant-api03-secret999');

    const entries = await readRecording(rawRef);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.dir).toBe('in');
    expect(entries[0]?.line).toContain('[REDACTED]');
  });

  test('buildLastValidLookup resolves prior observed windows and falls back to external lookup', () => {
    const observed = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:plus',
      bucket: 'codex',
      window: '5h',
      state: 'observed',
      usedPct: 33,
      resetsAt: '2026-12-05T05:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    const notApplicable = normalizeQuotaWindow({
      providerId: 'codex',
      plan: 'codex:pro',
      bucket: 'codex',
      window: '5h',
      state: 'not_applicable',
      readAt: '2026-12-05T00:00:00.000Z',
      source: 'codex-appserver',
    });

    const lookup = buildLastValidLookup([observed, notApplicable], (provider, bucket, window) => {
      if (provider === 'codex' && bucket === 'codex' && window === '7d') {
        return {
          usedPct: 60,
          remainingFraction: 0.4,
          resetsAt: '2026-12-10T00:00:00.000Z',
          readAt: '2026-12-04T20:00:00.000Z',
        };
      }
      return null;
    });

    expect(lookup('codex', 'codex', '5h')).toEqual({
      usedPct: 33,
      remainingFraction: 0.67,
      resetsAt: '2026-12-05T05:00:00.000Z',
      readAt: '2026-12-05T00:00:00.000Z',
    });
    expect(lookup('codex', 'codex', '7d')).toEqual({
      usedPct: 60,
      remainingFraction: 0.4,
      resetsAt: '2026-12-10T00:00:00.000Z',
      readAt: '2026-12-04T20:00:00.000Z',
    });
    expect(lookup('claude', 'claude', '5h')).toBeNull();
  });
});

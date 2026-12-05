import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProviderIdSchema, RuntimeIdSchema, TokenUsageSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const FIXTURES_ROOT = join(REPO_ROOT, 'fixtures');

const EXPECTED_FIXTURES = [
  ['codex', '0.173.0', 'single-turn'],
  ['codex', '0.173.0', 'multi-turn'],
  ['codex', '0.173.0', 'resume'],
  ['codex', '0.173.0', 'interrupt'],
  ['codex', '0.173.0', 'quota-read'],
  ['antigravity', '1.5.23', 'single-turn'],
  ['antigravity', '1.5.23', 'multi-turn'],
  ['antigravity', '1.5.23', 'resume'],
  ['antigravity', '1.5.23', 'interrupt'],
  ['antigravity', '1.5.23', 'quota-read'],
  ['claude', '2.1.334', 'single-turn'],
  ['claude', '2.1.334', 'multi-turn'],
  ['claude', '2.1.334', 'resume'],
  ['claude', '2.1.334', 'interrupt'],
  ['claude', '2.1.334', 'quota-read'],
] as const;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET_RE =
  /\b(?:sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|(?:AKIA|ASIA)[0-9A-Z]{6,}|AIza[0-9A-Za-z_-]{6,})\b/g;
const BEARER_UNREDACTED_RE = /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/-]+=*/gi;
const WIN_USER_PATH_RE = /([A-Za-z]:[/\\]+Users[/\\]+)(?!hs-user\b)([^\\/"'\s\r\n,;}\])]+)/gi;
const POSIX_USER_PATH_RE = /(\/(?:Users|home)\/)(?!hs-user\b)([^\\/"'\s\r\n,;}\])]+)/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ANON_UUID_RE = /^00000000-0000-4000-8000-\d{12}$/;
const UNANONYMIZED_UNDERSCORE_ID_RE =
  /(?<![A-Za-z0-9_])(msg|req|toolu|call)_(?!anon_)[A-Za-z0-9]{6,}(?![A-Za-z0-9_-])/g;
const UNANONYMIZED_USER_ID_RE = /(?<![A-Za-z0-9_-])user-(?!anon-)[A-Za-z0-9]{6,}(?![A-Za-z0-9_-])/g;

const RESERVED_PROTOCOL_USERNAMES = new Set([
  'user',
  'system',
  'assistant',
  'tool',
  'node',
  'local',
  'default',
  'plan',
  'auto',
  'error',
  'success',
  'in',
  'out',
  'err',
  'line',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

describe('fixtures hygiene & D.6 validation', () => {
  test('all 15 promoted M0 fixtures exist with stream.ndjson, meta.json, and expected.json', () => {
    expect(existsSync(FIXTURES_ROOT)).toBe(true);
    for (const [provider, version, scenario] of EXPECTED_FIXTURES) {
      const dir = join(FIXTURES_ROOT, provider, version, scenario);
      expect(existsSync(join(dir, 'stream.ndjson')), `${dir}/stream.ndjson`).toBe(true);
      expect(existsSync(join(dir, 'meta.json')), `${dir}/meta.json`).toBe(true);
      expect(existsSync(join(dir, 'expected.json')), `${dir}/expected.json`).toBe(true);
    }
  });

  test('fixtures/** contain zero emails, API keys, non-anonymized UUIDs, home paths, or os username', () => {
    expect(existsSync(FIXTURES_ROOT)).toBe(true);
    const files = collectFiles(FIXTURES_ROOT);
    expect(files.length).toBeGreaterThanOrEqual(45);

    const currentUser = userInfo().username;
    const currentHost = hostname();
    const userRe =
      currentUser.length >= 3 && !RESERVED_PROTOCOL_USERNAMES.has(currentUser.toLowerCase())
        ? new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(currentUser)}(?![A-Za-z0-9_])`, 'i')
        : null;
    const hostRe =
      currentHost.length >= 3 && currentHost.toLowerCase() !== 'localhost'
        ? new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(currentHost)}(?![A-Za-z0-9_])`, 'i')
        : null;

    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text.match(EMAIL_RE), `email leak in ${file}`).toBeNull();
      expect(text.match(SECRET_RE), `secret leak in ${file}`).toBeNull();
      expect(text.match(BEARER_UNREDACTED_RE), `bearer leak in ${file}`).toBeNull();
      expect(text.match(WIN_USER_PATH_RE), `Windows user path leak in ${file}`).toBeNull();
      expect(text.match(POSIX_USER_PATH_RE), `POSIX user path leak in ${file}`).toBeNull();
      expect(text.toLowerCase()).not.toContain('zzz games');

      if (userRe) {
        expect(userRe.test(text), `os username leak in ${file}`).toBe(false);
      }
      if (hostRe) {
        expect(hostRe.test(text), `hostname leak in ${file}`).toBe(false);
      }

      const uuids = text.match(UUID_RE) ?? [];
      for (const uuid of uuids) {
        expect(ANON_UUID_RE.test(uuid), `non-anonymized UUID ${uuid} in ${file}`).toBe(true);
      }

      expect(
        text.match(UNANONYMIZED_UNDERSCORE_ID_RE),
        `un-anonymized provider ID in ${file}`,
      ).toBeNull();
      expect(text.match(UNANONYMIZED_USER_ID_RE), `un-anonymized user-* ID in ${file}`).toBeNull();
    }
  });

  test('every fixture satisfies D.6 stream.ndjson, meta.json, and expected.json contracts', () => {
    expect(existsSync(FIXTURES_ROOT)).toBe(true);

    for (const [provider, version, scenario] of EXPECTED_FIXTURES) {
      const dir = join(FIXTURES_ROOT, provider, version, scenario);

      const streamRaw = readFileSync(join(dir, 'stream.ndjson'), 'utf8');
      const lines = streamRaw.split(/\r?\n/).filter((line) => line.trim().length > 0);
      expect(lines.length, `empty stream.ndjson in ${dir}`).toBeGreaterThan(0);

      for (const line of lines) {
        const entry = JSON.parse(line) as { t: unknown; dir: unknown; line: unknown };
        expect(typeof entry.t).toBe('number');
        expect(['in', 'out', 'err']).toContain(entry.dir);
        expect(typeof entry.line).toBe('string');

        const inner = (entry.line as string).trimStart();
        if (inner.startsWith('{')) {
          expect(() => JSON.parse(entry.line as string)).not.toThrow();
        }
      }

      const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as {
        provider: unknown;
        cliVersion: unknown;
        runtimeId: unknown;
        scenario: unknown;
        recordedAt: unknown;
        argv: unknown;
        notes: unknown;
      };
      expect(ProviderIdSchema.parse(meta.provider)).toBe(provider);
      expect(meta.cliVersion).toBe(version);
      expect(() => RuntimeIdSchema.parse(meta.runtimeId)).not.toThrow();
      expect(meta.scenario).toBe(scenario);
      expect(typeof meta.recordedAt).toBe('string');
      expect(Number.isNaN(Date.parse(meta.recordedAt as string))).toBe(false);
      expect(Array.isArray(meta.argv)).toBe(true);
      expect(typeof meta.notes).toBe('string');

      const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as {
        turns?: Array<{
          turnId: string;
          model?: string;
          isSubagent?: boolean;
          input: number;
          cacheRead: number;
          cacheWrite: number;
          output: number;
          reasoning: number | null;
        }>;
        totals: {
          input: number;
          cacheRead: number;
          cacheWrite: number;
          output: number;
          reasoning: number | null;
        };
        oracle: string;
      };

      TokenUsageSchema.parse(expected.totals);
      expect(typeof expected.oracle).toBe('string');
      expect(expected.oracle.trim().length).toBeGreaterThan(0);

      if (expected.turns && expected.turns.length > 0) {
        let sumInput = 0;
        let sumCacheRead = 0;
        let sumCacheWrite = 0;
        let sumOutput = 0;
        let sumReasoning: number | null = null;

        for (const turn of expected.turns) {
          expect(typeof turn.turnId).toBe('string');
          expect(turn.turnId.length).toBeGreaterThan(0);
          if (ANON_UUID_RE.test(turn.turnId)) {
            expect(streamRaw, `turnId ${turn.turnId} missing in ${dir}/stream.ndjson`).toContain(
              turn.turnId,
            );
          }
          TokenUsageSchema.parse(turn);
          sumInput += turn.input;
          sumCacheRead += turn.cacheRead;
          sumCacheWrite += turn.cacheWrite;
          sumOutput += turn.output;
          if (turn.reasoning !== null) {
            sumReasoning = (sumReasoning ?? 0) + turn.reasoning;
          }
        }

        expect(expected.totals).toEqual({
          input: sumInput,
          cacheRead: sumCacheRead,
          cacheWrite: sumCacheWrite,
          output: sumOutput,
          reasoning: sumReasoning,
        });
      }
    }
  });
});

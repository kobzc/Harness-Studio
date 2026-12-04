import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  buildSafeCliEnv,
  EVIDENCE_ROOT,
  evidenceDir,
  localIsoDate,
  SANDBOX_DIR,
  writeEvidenceJson,
  writeEvidenceText,
} from './common.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-m0-common-'));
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

describe('m0/common', () => {
  test('SANDBOX_DIR and evidenceDir return expected paths and validate dates', () => {
    expect(SANDBOX_DIR).toBe('C:\\hs-poc\\sandbox');
    expect(EVIDENCE_ROOT).toBe('C:\\hs-poc\\evidence');
    expect(evidenceDir('2026-12-03')).toBe('C:\\hs-poc\\evidence\\2026-12-03');

    const today = localIsoDate(new Date(2026, 11, 3, 23, 55, 0));
    expect(today).toBe('2026-12-03');
    expect(evidenceDir()).toBe(join(EVIDENCE_ROOT, localIsoDate()));

    expect(() => evidenceDir('2026-02-30')).toThrow();
    expect(() => evidenceDir('2026-13-01')).toThrow();
    expect(() => evidenceDir('../escape')).toThrow();
    expect(() => evidenceDir('not-a-date')).toThrow();
  });

  test('buildSafeCliEnv merges User PATH while enforcing allowlist and denylist', () => {
    const base: NodeJS.ProcessEnv = {
      Path: 'C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
      LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
      OPENAI_API_KEY: 'sk-proj-secret-base',
      ANTHROPIC_API_KEY: 'sk-ant-secret-base',
      UNRELATED_TOKEN: 'should-drop',
    };

    const env = buildSafeCliEnv({
      base,
      extra: {
        CODEX_HOME: 'C:\\tmp\\empty-codex',
        GEMINI_API_KEY: 'AIza-secret-extra',
        OPENAI_BASE_URL: 'https://evil.example.com',
      },
      userPathEntries: [
        'C:\\Users\\dev\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
        'C:\\Windows\\System32',
      ],
    });

    expect(env.CODEX_HOME).toBe('C:\\tmp\\empty-codex');
    expect(env).not.toHaveProperty('OPENAI_API_KEY');
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('GEMINI_API_KEY');
    expect(env).not.toHaveProperty('OPENAI_BASE_URL');
    expect(env).not.toHaveProperty('UNRELATED_TOKEN');

    const pathVal = env.PATH ?? env.Path ?? '';
    expect(pathVal).toContain('C:\\Windows\\System32');
    expect(pathVal).toContain('C:\\Users\\dev\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin');
    expect(
      pathVal.split(';').filter((entry) => entry.toLowerCase() === 'c:\\windows\\system32'),
    ).toHaveLength(1);
  });

  test('writeEvidenceJson and writeEvidenceText redact secrets and emails', async () => {
    const dir = createTempDir();
    const jsonPath = join(dir, 'nested', 'summary.json');
    const mdPath = join(dir, 'nested', 'E0.md');

    await writeEvidenceJson(jsonPath, {
      email: 'alice@example.com',
      access_token: 'tok-secret-123',
      nested: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJ0ZXN0IjoxfQ.sig',
    });
    await writeEvidenceText(mdPath, 'Key: sk-proj-abc123456789\nUser: bob@example.org\n');

    const jsonText = readFileSync(jsonPath, 'utf8');
    expect(jsonText).not.toContain('alice@example.com');
    expect(jsonText).not.toContain('tok-secret-123');
    expect(jsonText).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(JSON.parse(jsonText)).toEqual({
      email: '[REDACTED]',
      access_token: '[REDACTED]',
      nested: 'Bearer [REDACTED]',
    });

    const mdText = readFileSync(mdPath, 'utf8');
    expect(mdText).not.toContain('sk-proj-abc123456789');
    expect(mdText).not.toContain('bob@example.org');
    expect(mdText).toContain('[REDACTED]');
  });
});

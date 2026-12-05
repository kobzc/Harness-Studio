import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { Anonymizer } from './anonymize.js';
import { parsePromoteFixtureArgs, promoteFixture } from './promote-fixture.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-anonymize-'));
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

describe('Anonymizer', () => {
  test('maps UUIDs deterministically and preserves correlation across lines', () => {
    const anon = new Anonymizer({ username: 'alice', hostname: 'devbox-99' });

    const threadUuid = '01a242f4-71eb-7913-a05e-7e792a18c0a7';
    const turnUuid = '01a242f4-756d-7941-9767-89883d095008';

    const line1 = JSON.stringify({
      method: 'turn/started',
      params: { threadId: threadUuid, turn: { id: turnUuid } },
    });
    const line2 = JSON.stringify({
      method: 'thread/tokenUsage/updated',
      params: { threadId: threadUuid.toUpperCase(), turnId: turnUuid },
    });

    const out1 = anon.anonymize(line1);
    const out2 = anon.anonymize(line2);

    const parsed1 = JSON.parse(out1) as { params: { threadId: string; turn: { id: string } } };
    const parsed2 = JSON.parse(out2) as { params: { threadId: string; turnId: string } };

    expect(parsed1.params.threadId).toBe('00000000-0000-4000-8000-000000000001');
    expect(parsed1.params.turn.id).toBe('00000000-0000-4000-8000-000000000002');
    expect(parsed2.params.threadId).toBe(parsed1.params.threadId);
    expect(parsed2.params.turnId).toBe(parsed1.params.turn.id);
    expect(anon.lookupUuid(threadUuid)).toBe('00000000-0000-4000-8000-000000000001');
    expect(anon.lookupUuid(turnUuid)).toBe('00000000-0000-4000-8000-000000000002');
  });

  test('masks emails, API keys, and Windows/POSIX user home paths while preserving JSON validity', () => {
    const anon = new Anonymizer({
      username: 'alice',
      hostname: 'devbox-99',
      workspaceNames: ['Zzz Games'],
      sensitiveMcpNames: ['hostinger'],
    });

    const payload = {
      email: 'alice.work@example.com',
      apiKey: 'sk-ant-api03-topsecret123456',
      ghToken: 'ghp_1234567890abcdef',
      awsKey: 'AKIAIOSFODNN7EXAMPLE',
      googleKey: 'AIzaSyDummyKey12345678',
      winPath: 'C:\\Users\\alice\\.codex\\config.toml',
      nestedCmd: '"C:\\\\Users\\\\alice\\\\AppData\\\\Local\\\\pwsh.exe" -Command ok',
      posixPath: '/Users/alice/Zzz Games/repo',
      linuxPath: '/home/bob/project',
      host: 'devbox-99',
      mcp: 'hostinger',
      note: 'User alice on devbox-99 opened Zzz Games',
    };

    const rawJson = JSON.stringify(payload);
    const out = anon.anonymize(rawJson);
    const parsed = JSON.parse(out) as typeof payload;

    expect(parsed.email).toBe('[REDACTED]');
    expect(parsed.apiKey).toBe('[REDACTED]');
    expect(parsed.ghToken).toBe('[REDACTED]');
    expect(parsed.awsKey).toBe('[REDACTED]');
    expect(parsed.googleKey).toBe('[REDACTED]');
    expect(parsed.winPath).toBe('C:\\Users\\hs-user\\.codex\\config.toml');
    expect(parsed.nestedCmd).toBe(
      '"C:\\\\Users\\\\hs-user\\\\AppData\\\\Local\\\\pwsh.exe" -Command ok',
    );
    expect(parsed.posixPath).toBe('/Users/hs-user/hs-workspace/repo');
    expect(parsed.linuxPath).toBe('/home/hs-user/project');
    expect(parsed.host).toBe('hs-host');
    expect(parsed.mcp).toBe('hs-mcp-1');
    expect(parsed.note).toBe('User hs-user on hs-host opened hs-workspace');

    const plainText = '  user (C:\\Users\\alice\\.codex\\config.toml): ignored';
    expect(anon.anonymize(plainText)).toBe(
      '  user (C:\\Users\\hs-user\\.codex\\config.toml): ignored',
    );
  });

  test('masks current os.userInfo().username in paths and standalone occurrences', () => {
    const currentUser = userInfo().username;
    const anon = new Anonymizer();

    const line = JSON.stringify({
      home: `C:\\Users\\${currentUser}\\.codex`,
      uri: `file:///C:/Users/${currentUser}/.gemini/plan.md`,
    });
    const out = anon.anonymize(line);
    const parsed = JSON.parse(out) as { home: string; uri: string };

    expect(parsed.home).toBe('C:\\Users\\hs-user\\.codex');
    expect(parsed.uri).toBe('file:///C:/Users/hs-user/.gemini/plan.md');
    expect(out.toLowerCase()).not.toContain(`users\\${currentUser.toLowerCase()}`);
    expect(out.toLowerCase()).not.toContain(`users/${currentUser.toLowerCase()}`);
  });

  test('correlates provider message/request/tool IDs without corrupting protocol names', () => {
    const anon = new Anonymizer({ username: 'alice', hostname: 'devbox-99' });

    const line1 = JSON.stringify({
      capabilities: ['msg_lifecycle_v1'],
      tools: ['call_mcp_tool'],
      hookId: 'user-prompt-submit:5:C:\\Users\\alice\\.codex\\hooks.json',
      message: {
        id: 'msg_011ChhSH86TdMQHvHqHAUMFQ',
        content: [{ type: 'tool_use', id: 'toolu_01YWhnpsWQ1gRVVyQ1bY18CK' }],
      },
      requestId: 'req_011ChhSH7bCa42TC5WtzdWTc',
      userId: 'user-AbCdEf123456',
      callId: 'call_XYZ789abc',
    });

    const line2 = JSON.stringify({
      tool_use_id: 'toolu_01YWhnpsWQ1gRVVyQ1bY18CK',
      parent_msg: 'msg_011ChhSH86TdMQHvHqHAUMFQ',
      requestId: 'req_011ChhSH7bCa42TC5WtzdWTc',
      userId: 'user-AbCdEf123456',
      callId: 'call_XYZ789abc',
    });

    const p1 = JSON.parse(anon.anonymize(line1)) as {
      capabilities: string[];
      tools: string[];
      hookId: string;
      message: { id: string; content: Array<{ id: string }> };
      requestId: string;
      userId: string;
      callId: string;
    };
    const p2 = JSON.parse(anon.anonymize(line2)) as {
      tool_use_id: string;
      parent_msg: string;
      requestId: string;
      userId: string;
      callId: string;
    };

    expect(p1.capabilities).toEqual(['msg_lifecycle_v1']);
    expect(p1.tools).toEqual(['call_mcp_tool']);
    expect(p1.hookId).toBe('user-prompt-submit:5:C:\\Users\\hs-user\\.codex\\hooks.json');

    expect(p1.message.id).not.toBe('msg_011ChhSH86TdMQHvHqHAUMFQ');
    expect(p1.message.id).toBe(p2.parent_msg);
    expect(p1.message.content[0]?.id).not.toBe('toolu_01YWhnpsWQ1gRVVyQ1bY18CK');
    expect(p1.message.content[0]?.id).toBe(p2.tool_use_id);
    expect(p1.requestId).not.toBe('req_011ChhSH7bCa42TC5WtzdWTc');
    expect(p1.requestId).toBe(p2.requestId);
    expect(p1.userId).not.toBe('user-AbCdEf123456');
    expect(p1.userId).toBe(p2.userId);
    expect(p1.callId).not.toBe('call_XYZ789abc');
    expect(p1.callId).toBe(p2.callId);
  });
});

describe('promoteFixture', () => {
  test('writes anonymized stream.ndjson, meta.json, and expected.json with correlated UUIDs', async () => {
    const dir = createTempDir();
    const sourcePath = join(dir, 'raw.ndjson');
    const fixturesRoot = join(dir, 'fixtures');

    const rawThread = '11111111-1111-4111-8111-111111111111';
    const rawTurn = '22222222-2222-4222-8222-222222222222';
    const rawLines = [
      {
        t: 0,
        dir: 'out',
        line: JSON.stringify({
          method: 'turn/start',
          params: { threadId: rawThread, cwd: 'C:\\Users\\alice\\Zzz Games' },
        }),
      },
      {
        t: 50,
        dir: 'in',
        line: JSON.stringify({
          method: 'thread/tokenUsage/updated',
          params: { threadId: rawThread, turnId: rawTurn, email: 'alice@example.com' },
        }),
      },
      {
        t: 75,
        dir: 'err',
        line: 'warning: C:\\Users\\alice\\.codex\\config.toml ignored',
      },
    ];
    writeFileSync(sourcePath, `${rawLines.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8');

    const res = await promoteFixture({
      sourcePath,
      provider: 'codex',
      cliVersion: '0.173.0',
      runtimeId: 'codex-appserver',
      scenario: 'single-turn',
      recordedAt: '2026-12-04T21:27:37.800Z',
      argv: ['codex', 'app-server', '--resume', rawThread, 'C:\\Users\\alice\\app'],
      notes: 'Captured on alice workstation',
      fixturesRoot,
      anonymizerOptions: { username: 'alice', hostname: 'alice-pc' },
      expected: (anon) => ({
        turns: [
          {
            turnId: anon.lookupUuid(rawTurn) ?? 'missing',
            model: 'gpt-6-luna',
            input: 100,
            cacheRead: 20,
            cacheWrite: 0,
            output: 10,
            reasoning: 0,
          },
        ],
        totals: { input: 100, cacheRead: 20, cacheWrite: 0, output: 10, reasoning: 0 },
        oracle: 'thread/tokenUsage/updated.params.tokenUsage.total',
      }),
    });

    expect(res.lineCount).toBe(3);
    const streamOut = readFileSync(join(res.fixtureDir, 'stream.ndjson'), 'utf8');
    expect(streamOut).not.toContain('alice');
    expect(streamOut).not.toContain(rawThread);
    expect(streamOut).not.toContain(rawTurn);
    expect(streamOut).toContain('hs-workspace');
    expect(streamOut).toContain('[REDACTED]');

    const metaOut = JSON.parse(readFileSync(join(res.fixtureDir, 'meta.json'), 'utf8')) as {
      argv: string[];
      notes: string;
    };
    expect(metaOut.argv).toEqual([
      'codex',
      'app-server',
      '--resume',
      '00000000-0000-4000-8000-000000000001',
      'C:\\Users\\hs-user\\app',
    ]);
    expect(metaOut.notes).toBe('Captured on hs-user workstation');

    const expectedOut = JSON.parse(readFileSync(join(res.fixtureDir, 'expected.json'), 'utf8')) as {
      turns: Array<{ turnId: string }>;
    };
    expect(expectedOut.turns[0]?.turnId).toBe('00000000-0000-4000-8000-000000000002');
  });

  test('parsePromoteFixtureArgs parses required and optional CLI flags', () => {
    const parsed = parsePromoteFixtureArgs([
      '--source',
      'C:\\raw.ndjson',
      '--provider',
      'claude',
      '--version',
      '2.1.334',
      '--runtime',
      'claude-streamjson',
      '--scenario',
      'single-turn',
      '--expected-json',
      'C:\\expected.json',
      '--argv-json',
      '["-p","hello"]',
      '--notes',
      'test note',
    ]);

    expect(parsed.provider).toBe('claude');
    expect(parsed.runtimeId).toBe('claude-streamjson');
    expect(parsed.argv).toEqual(['-p', 'hello']);
    expect(parsed.notes).toBe('test note');
  });
});

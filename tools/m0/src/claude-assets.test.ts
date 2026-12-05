import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

const ASSETS_DIR = resolve(import.meta.dirname, '..', 'assets');
const COLLECTOR_PATH = join(ASSETS_DIR, 'statusline-collector.mjs');
const PERMISSION_STUB_PATH = join(ASSETS_DIR, 'permission-mcp-stub.mjs');

const tempDirs: string[] = [];

function createTempDir(prefix = 'hs-claude-assets-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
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

interface RunAssetResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  pid: number | undefined;
}

function runStatuslineCollector(options: {
  stdinText?: string;
  keepStdinOpen?: boolean;
  env?: Record<string, string>;
}): Promise<RunAssetResult> {
  return new Promise((resolveRun, rejectRun) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, [COLLECTOR_PATH], {
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', rejectRun);
    child.on('close', (code, signal) => {
      resolveRun({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        durationMs: Date.now() - startedAt,
        pid: child.pid,
      });
    });

    if (options.stdinText !== undefined) {
      child.stdin.write(options.stdinText);
    }
    if (!options.keepStdinOpen) {
      child.stdin.end();
    }
  });
}

describe('m0/assets statusline-collector.mjs', () => {
  test('appends {t, payload} NDJSON to HS_INBOX_DIR, prints short status line, and exits 0 in < 300 ms', async () => {
    const inboxDir = createTempDir('hs-statusline-inbox-');
    const samplePayload = {
      model: { id: 'claude-haiku-4-5', display_name: 'Haiku 4.5' },
      context_window: { used_percentage: 24 },
      rate_limits: {
        five_hour: { used_percentage: 14, resets_at: 1796400000 },
        seven_day: { used_percentage: 9, resets_at: 1796900000 },
      },
      prompt_cache: { hit_ratio: 0.85 },
    };

    const res = await runStatuslineCollector({
      stdinText: JSON.stringify(samplePayload),
      env: { HS_INBOX_DIR: inboxDir },
    });

    expect(res.code).toBe(0);
    expect(res.durationMs).toBeLessThan(300);
    expect(res.stdout.trim().length).toBeGreaterThan(0);
    expect(res.stdout.trim().length).toBeLessThan(120);

    const files = readdirSync(inboxDir).filter((name) => name.endsWith('.ndjson'));
    expect(files).toHaveLength(1);
    const firstFile = files[0];
    expect(firstFile).toBe(`statusline-${res.pid}.ndjson`);
    if (!firstFile) {
      throw new Error('Expected statusline ndjson file');
    }

    const lines = readFileSync(join(inboxDir, firstFile), 'utf8').trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    const firstLine = lines[0];
    if (!firstLine) {
      throw new Error('Expected non-empty NDJSON line');
    }
    const entry = JSON.parse(firstLine) as { t: string; payload: unknown };
    expect(Number.isNaN(Date.parse(entry.t))).toBe(false);
    expect(entry.payload).toEqual(samplePayload);
  });

  test('fails open with exit 0 on malformed JSON and empty stdin', async () => {
    const inboxDir = createTempDir('hs-statusline-bad-');

    const malformed = await runStatuslineCollector({
      stdinText: '{not valid json\n',
      env: { HS_INBOX_DIR: inboxDir },
    });
    expect(malformed.code).toBe(0);
    expect(malformed.durationMs).toBeLessThan(1500);
    expect(malformed.stdout.trim().length).toBeGreaterThan(0);

    const malformedFile = join(inboxDir, `statusline-${malformed.pid}.ndjson`);
    expect(existsSync(malformedFile)).toBe(true);
    const parsedMalformed = JSON.parse(readFileSync(malformedFile, 'utf8').trim()) as {
      t: string;
      payload: unknown;
    };
    expect(parsedMalformed.payload).toBe('{not valid json');

    const empty = await runStatuslineCollector({
      stdinText: '',
      env: { HS_INBOX_DIR: inboxDir },
    });
    expect(empty.code).toBe(0);
    expect(empty.durationMs).toBeLessThan(1500);
    expect(empty.stdout.trim().length).toBeGreaterThan(0);
  });

  test('fails open with exit 0 when HS_INBOX_DIR is unwritable and when stdin stays open', async () => {
    const dir = createTempDir('hs-statusline-unwritable-');
    const blockingFile = join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'occupied', 'utf8');

    const unwritable = await runStatuslineCollector({
      stdinText: JSON.stringify({ ok: true }),
      env: { HS_INBOX_DIR: blockingFile },
    });
    expect(unwritable.code).toBe(0);
    expect(unwritable.durationMs).toBeLessThan(1500);
    expect(unwritable.stdout.trim().length).toBeGreaterThan(0);

    const openInbox = createTempDir('hs-statusline-open-');
    const hangingPipe = await runStatuslineCollector({
      keepStdinOpen: true,
      env: { HS_INBOX_DIR: openInbox },
    });
    expect(hangingPipe.code).toBe(0);
    expect(hangingPipe.durationMs).toBeLessThan(1500);
    expect(hangingPipe.stdout.trim().length).toBeGreaterThan(0);
  });
});

describe('m0/assets permission-mcp-stub.mjs', () => {
  test('handles initialize, notifications/initialized, tools/list, and denies permission_prompt while logging to HS_PERM_LOG', async () => {
    const dir = createTempDir('hs-perm-stub-');
    const logPath = join(dir, 'perm-requests.ndjson');

    const responses = await new Promise<{
      code: number | null;
      stdoutLines: string[];
      stderr: string;
    }>((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, [PERMISSION_STUB_PATH], {
        env: { ...process.env, HS_PERM_LOG: logPath },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
      child.on('error', rejectRun);
      child.on('close', (code) => {
        const stdoutText = Buffer.concat(stdoutChunks).toString('utf8').trim();
        resolveRun({
          code,
          stdoutLines: stdoutText.length > 0 ? stdoutText.split(/\r?\n/) : [],
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        });
      });

      const requests = [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'claude-code-test', version: '2.1.334' },
          },
        },
        {
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'permission_prompt',
            arguments: {
              tool_name: 'Edit',
              input: { file_path: 'README.md', old_string: 'old', new_string: 'new' },
              tool_use_id: 'toolu_cp8_001',
            },
          },
        },
      ];

      for (const req of requests) {
        child.stdin.write(`${JSON.stringify(req)}\n`);
      }
      child.stdin.end();
    });

    expect(responses.code).toBe(0);
    expect(responses.stderr).toBe('');
    expect(responses.stdoutLines).toHaveLength(3);
    const [rawInit, rawList, rawCall] = responses.stdoutLines;
    if (!rawInit || !rawList || !rawCall) {
      throw new Error('Expected 3 JSON-RPC responses from permission-mcp-stub');
    }

    const initResp = JSON.parse(rawInit) as {
      jsonrpc: string;
      id: number;
      result: { protocolVersion: string; capabilities: { tools: unknown } };
    };
    expect(initResp.jsonrpc).toBe('2.0');
    expect(initResp.id).toBe(1);
    expect(initResp.result.protocolVersion).toBe('2025-03-26');
    expect(initResp.result.capabilities.tools).toBeDefined();

    const listResp = JSON.parse(rawList) as {
      id: number;
      result: { tools: Array<{ name: string }> };
    };
    expect(listResp.id).toBe(2);
    expect(listResp.result.tools.map((tool) => tool.name)).toContain('permission_prompt');

    const callResp = JSON.parse(rawCall) as {
      id: number;
      result: { content: Array<{ type: string; text: string }> };
    };
    expect(callResp.id).toBe(3);
    const callContent = callResp.result.content[0];
    expect(callContent?.type).toBe('text');
    expect(JSON.parse(callContent?.text ?? '{}')).toEqual({
      behavior: 'deny',
      message: 'Denied by M0 C-P8 stub',
    });

    expect(existsSync(logPath)).toBe(true);
    const logEntries = readFileSync(logPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const toolCalls = logEntries.filter((entry) => entry.event === 'tools/call');
    expect(toolCalls).toHaveLength(1);
    expect(JSON.stringify(toolCalls[0])).toContain('toolu_cp8_001');
    expect(JSON.stringify(toolCalls[0])).toContain('README.md');
  });
});

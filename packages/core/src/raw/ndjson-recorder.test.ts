import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { NdjsonRecorder, readRecording } from './ndjson-recorder.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-recorder-'));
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

describe('NdjsonRecorder & readRecording', () => {
  test('records redacted NDJSON entries in D.6 format and reads them back', async () => {
    const root = createTempDir();
    const file = join(root, 'Relatórios de planejamento', 'ação', 'stream.ndjson');

    let fakeNow = 1000;
    const recorder = new NdjsonRecorder(file, { now: () => fakeNow });

    recorder.record(
      'out',
      '{"method":"auth","access_token":"secret-tok","email":"dev@example.com"}',
    );
    fakeNow += 25;
    recorder.record('in', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1IjoiMSJ9.abc');
    fakeNow += 40;
    recorder.record('err', 'token leaked sk-ant-api03-topsecret999 ação');

    await recorder.close();
    // Idempotent second close
    await recorder.close();

    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('secret-tok');
    expect(raw).not.toContain('dev@example.com');
    expect(raw).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(raw).not.toContain('sk-ant-api03-topsecret999');

    const entries = await readRecording(file);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      t: 0,
      dir: 'out',
      line: '{"method":"auth","access_token":"[REDACTED]","email":"[REDACTED]"}',
    });
    expect(entries[1]).toEqual({
      t: 25,
      dir: 'in',
      line: 'Authorization: Bearer [REDACTED]',
    });
    expect(entries[2]).toEqual({
      t: 65,
      dir: 'err',
      line: 'token leaked [REDACTED] ação',
    });
  });
});

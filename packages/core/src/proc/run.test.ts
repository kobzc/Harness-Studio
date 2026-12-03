import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { buildChildEnv } from './env.js';
import { spawnSafe, UnsafeArgumentError } from './run.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'hs-run-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('spawnSafe', () => {
  test('unsafe arg for cmd throws UnsafeArgumentError and safe args succeed', async () => {
    const dir = createTempDir();
    const cmdFile = join(dir, 'echo.cmd');
    writeFileSync(cmdFile, '@echo off\r\necho %*\r\n', 'utf8');
    const env = buildChildEnv(process.env);

    expect(() =>
      spawnSafe({ file: cmdFile, prefixArgs: [], via: 'cmd' }, ['a&b'], { cwd: dir, env }),
    ).toThrow(UnsafeArgumentError);

    expect(() =>
      spawnSafe({ file: cmdFile, prefixArgs: [], via: 'cmd' }, ['foo|bar'], { cwd: dir, env }),
    ).toThrow(UnsafeArgumentError);

    expect(() =>
      spawnSafe({ file: cmdFile, prefixArgs: [], via: 'cmd' }, ['%PATH%'], { cwd: dir, env }),
    ).toThrow(UnsafeArgumentError);

    if (process.platform === 'win32') {
      const child = spawnSafe(
        { file: cmdFile, prefixArgs: [], via: 'cmd' },
        ['--flag=1', 'a/b/c.ts'],
        { cwd: dir, env },
      );
      const res = await child.result;
      expect(res.code).toBe(0);
      expect(res.stdout).toContain('--flag=1');
      expect(res.stdout).toContain('a/b/c.ts');
    }
  });

  test('exe and node-shim pass special characters literally without shell interpretation', async () => {
    const dir = createTempDir();
    const env = buildChildEnv(process.env);

    const exeChild = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write(process.argv[1])', 'a&b'],
      { cwd: dir, env },
    );
    const exeRes = await exeChild.result;
    expect(exeRes.code).toBe(0);
    expect(exeRes.stdout).toBe('a&b');

    const shimScript = join(dir, 'shim.mjs');
    writeFileSync(shimScript, 'process.stdout.write(process.argv[2]);', 'utf8');
    const shimChild = spawnSafe(
      { file: process.execPath, prefixArgs: [shimScript], via: 'node-shim' },
      ['a&b|c'],
      { cwd: dir, env },
    );
    const shimRes = await shimChild.result;
    expect(shimRes.code).toBe(0);
    expect(shimRes.stdout).toBe('a&b|c');
  });

  test('timeout kills entire process tree (60s grandchild dies within <= 2s on 500ms timeout)', async () => {
    const dir = createTempDir();
    const pidFile = join(dir, 'grandchild.pid');
    const env = buildChildEnv(process.env);

    const parentScript = `
      const { spawn } = require('node:child_process');
      const fs = require('node:fs');
      const grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(grandchild.pid));
      setTimeout(() => {}, 60000);
    `;

    const started = Date.now();
    const safeChild = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', parentScript],
      { cwd: dir, env, timeoutMs: 500 },
    );
    const res = await safeChild.result;
    const elapsed = Date.now() - started;

    expect(res.timedOut).toBe(true);
    expect(elapsed).toBeLessThanOrEqual(2000);
    expect(existsSync(pidFile)).toBe(true);
    const grandchildPid = Number(readFileSync(pidFile, 'utf8').trim());
    await new Promise((r) => setTimeout(r, 50));
    expect(isPidAlive(grandchildPid)).toBe(false);
  });

  test('caps stdout at maxStdoutBytes and sets truncated: true', async () => {
    const dir = createTempDir();
    const env = buildChildEnv(process.env);

    const capped = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write("A".repeat(10240))'],
      { cwd: dir, env, maxStdoutBytes: 1024 },
    );
    const cappedRes = await capped.result;
    expect(cappedRes.code).toBe(0);
    expect(cappedRes.truncated).toBe(true);
    expect(Buffer.byteLength(cappedRes.stdout, 'utf8')).toBeLessThanOrEqual(1024);

    const uncapped = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write("A".repeat(100))'],
      { cwd: dir, env, maxStdoutBytes: 1024 },
    );
    const uncappedRes = await uncapped.result;
    expect(uncappedRes.code).toBe(0);
    expect(uncappedRes.truncated).toBe(false);
    expect(uncappedRes.stdout).toBe('A'.repeat(100));
  });

  test('supports cwd with spaces and accents preserving UTF-8 output', async () => {
    const root = createTempDir();
    const accentedCwd = join(root, 'Relatórios de planejamento', 'ação');
    mkdirSync(accentedCwd, { recursive: true });
    const env = buildChildEnv(process.env);

    const safeChild = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write(process.cwd())'],
      { cwd: accentedCwd, env },
    );
    const res = await safeChild.result;
    expect(res.code).toBe(0);
    expect(res.stdout).toBe(accentedCwd);

    if (process.platform === 'win32') {
      const cmdPath = join(accentedCwd, 'ação script.cmd');
      writeFileSync(cmdPath, '@echo off\r\necho %*\r\n', 'utf8');
      const cmdChild = spawnSafe(
        { file: cmdPath, prefixArgs: [], via: 'cmd' },
        ['hello world', 'a/b'],
        { cwd: accentedCwd, env },
      );
      const cmdRes = await cmdChild.result;
      expect(cmdRes.code).toBe(0);
      expect(cmdRes.stdout).toContain('hello world');
      expect(cmdRes.stdout).toContain('a/b');
    }
  });

  test('kill() terminates running child and spawn error rejects result', async () => {
    const dir = createTempDir();
    const env = buildChildEnv(process.env);

    const sleeper = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'setTimeout(() => {}, 60000)'],
      { cwd: dir, env },
    );
    await sleeper.kill();
    const sleeperRes = await sleeper.result;
    expect(sleeperRes.timedOut).toBe(false);

    const missing = spawnSafe(
      { file: join(dir, 'does-not-exist.exe'), prefixArgs: [], via: 'exe' },
      [],
      { cwd: dir, env },
    );
    await expect(missing.result).rejects.toThrow();
  });

  test('validates unsafe chars in cmd.file and safely quotes NTFS metacharacters like & and ()', async () => {
    const dir = createTempDir();
    const env = buildChildEnv(process.env);

    for (const badFile of [
      join(dir, 'bad"quote.cmd'),
      join(dir, '%TEMP%.cmd'),
      join(dir, '!VAR!.cmd'),
      join(dir, 'line\nbreak.cmd'),
      join(dir, 'cr\rbreak.cmd'),
    ]) {
      expect(() =>
        spawnSafe({ file: badFile, prefixArgs: [], via: 'cmd' }, [], { cwd: dir, env }),
      ).toThrow(UnsafeArgumentError);
    }

    if (process.platform === 'win32') {
      const parenDir = join(dir, 'app(1)');
      mkdirSync(parenDir, { recursive: true });
      const parenCmd = join(parenDir, 'tool.cmd');
      writeFileSync(parenCmd, '@echo off\r\necho PAREN_OK %*\r\n', 'utf8');

      const ampCmd = join(dir, 'a&echo_injected.cmd');
      writeFileSync(ampCmd, '@echo off\r\necho AMP_OK %*\r\n', 'utf8');

      const parenRes = await spawnSafe({ file: parenCmd, prefixArgs: [], via: 'cmd' }, ['--ok'], {
        cwd: dir,
        env,
      }).result;
      expect(parenRes.code).toBe(0);
      expect(parenRes.stdout).toContain('PAREN_OK --ok');

      const ampRes = await spawnSafe({ file: ampCmd, prefixArgs: [], via: 'cmd' }, ['--safe'], {
        cwd: dir,
        env,
      }).result;
      expect(ampRes.code).toBe(0);
      expect(ampRes.stdout).toContain('AMP_OK --safe');
    }
  });

  test('stdout truncation trims incomplete trailing multi-byte UTF-8 sequences without exceeding maxStdoutBytes', async () => {
    const dir = createTempDir();
    const env = buildChildEnv(process.env);

    const twoByteChild = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write("ã".repeat(600))'],
      { cwd: dir, env, maxStdoutBytes: 1025 },
    );
    const twoByteRes = await twoByteChild.result;
    expect(twoByteRes.code).toBe(0);
    expect(twoByteRes.truncated).toBe(true);
    expect(twoByteRes.stdout).not.toContain('\uFFFD');
    expect(Buffer.byteLength(twoByteRes.stdout, 'utf8')).toBeLessThanOrEqual(1025);
    expect(Buffer.byteLength(twoByteRes.stdout, 'utf8')).toBe(1024);

    const fourByteChild = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', 'process.stdout.write("😀".repeat(300))'],
      { cwd: dir, env, maxStdoutBytes: 1025 },
    );
    const fourByteRes = await fourByteChild.result;
    expect(fourByteRes.code).toBe(0);
    expect(fourByteRes.truncated).toBe(true);
    expect(fourByteRes.stdout).not.toContain('\uFFFD');
    expect(Buffer.byteLength(fourByteRes.stdout, 'utf8')).toBeLessThanOrEqual(1025);
    expect(Buffer.byteLength(fourByteRes.stdout, 'utf8')).toBe(1024);
  });
});

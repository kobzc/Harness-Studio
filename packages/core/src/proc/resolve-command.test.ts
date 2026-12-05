import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { resolveCommand } from './resolve-command.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-resolve-cmd-'));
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

describe('resolveCommand', () => {
  test('resolves npm shim .cmd via node-shim using %dp0%', async () => {
    const dir = createTempDir();
    const binDir = join(dir, 'bin');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(
      join(binDir, 'foo.cmd'),
      [
        '@ECHO off',
        'IF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe") ELSE (SET "_prog=node")',
        'endLocal & "%_prog%"  "%dp0%\\..\\foo-pkg\\cli.js" %*',
      ].join('\r\n'),
      'utf8',
    );

    const resolved = await resolveCommand('foo', {
      PATH: binDir,
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
    });

    expect(resolved).toEqual({
      file: process.execPath,
      prefixArgs: [resolve(binDir, '../foo-pkg/cli.js')],
      via: 'node-shim',
    });
  });

  test('resolves pnpm shim .cmd via node-shim tolerating %~dp0 and .mjs/.cjs', async () => {
    const dir = createTempDir();
    writeFileSync(
      join(dir, 'tool.cmd'),
      '@SETLOCAL\r\nnode "%~dp0\\..\\tool\\entry.mjs" %*\r\n',
      'utf8',
    );

    const resolved = await resolveCommand('tool', {
      Path: dir,
      Pathext: '.CMD;.EXE',
    });

    expect(resolved).toEqual({
      file: process.execPath,
      prefixArgs: [resolve(dir, '../tool/entry.mjs')],
      via: 'node-shim',
    });
  });

  test('resolves generic .cmd without node shim as via: cmd', async () => {
    const dir = createTempDir();
    const cmdPath = join(dir, 'bar.cmd');
    writeFileSync(cmdPath, '@echo off\r\necho hello %*\r\n', 'utf8');

    const resolved = await resolveCommand('bar', {
      PATH: dir,
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
    });

    expect(resolved).toEqual({
      file: cmdPath,
      prefixArgs: [],
      via: 'cmd',
    });
  });

  test('resolves .exe binary as via: exe', async () => {
    const dir = createTempDir();
    const exePath = join(dir, 'baz.exe');
    writeFileSync(exePath, 'MZ', 'utf8');

    const resolved = await resolveCommand('baz', {
      PATH: dir,
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
    });

    expect(resolved).toEqual({
      file: exePath,
      prefixArgs: [],
      via: 'exe',
    });
  });

  test('prefers PATHEXT .cmd over extensionless POSIX shim in npm .bin on win32', async () => {
    const dir = createTempDir();
    writeFileSync(join(dir, 'cli'), '#!/bin/sh\necho posix\n', 'utf8');
    writeFileSync(
      join(dir, 'cli.cmd'),
      '@echo off\r\nnode "%dp0%\\..\\cli\\index.cjs" %*\r\n',
      'utf8',
    );

    const resolved = await resolveCommand('cli', { PATH: dir });
    if (process.platform === 'win32') {
      expect(resolved.via).toBe('node-shim');
      expect(resolved.prefixArgs).toEqual([resolve(dir, '../cli/index.cjs')]);
    } else {
      expect(resolved.via).toBe('exe');
    }
  });

  test('resolves direct path with separators and rejects missing command', async () => {
    const dir = createTempDir();
    const directCmd = join(dir, 'direct.cmd');
    writeFileSync(directCmd, '@echo off\r\necho ok\r\n', 'utf8');

    const resolved = await resolveCommand(directCmd, {});
    expect(resolved).toEqual({
      file: directCmd,
      prefixArgs: [],
      via: 'cmd',
    });

    await expect(resolveCommand('definitely-missing-hs-cmd-xyz', { PATH: dir })).rejects.toThrow();
  });
});

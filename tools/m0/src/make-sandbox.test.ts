import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { makeSandbox, parseMakeSandboxArgs } from './make-sandbox.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-m0-sandbox-test-'));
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

describe('m0/make-sandbox', () => {
  test('parses CLI options --dir and --force', () => {
    expect(parseMakeSandboxArgs([])).toEqual({
      dir: 'C:\\hs-poc\\sandbox',
      force: false,
      help: false,
    });
    expect(parseMakeSandboxArgs(['--dir', 'C:\\tmp\\sb', '--force'])).toEqual({
      dir: 'C:\\tmp\\sb',
      force: true,
      help: false,
    });
  });

  test('creates minimal TS project with git commit and passing node --test suite', async () => {
    const targetDir = createTempDir();
    const result = await makeSandbox({ dir: targetDir });

    expect(result.dir).toBe(targetDir);
    expect(result.commitCount).toBe(1);
    expect(result.headSha).toMatch(/^[0-9a-f]{40}$/);

    for (const relPath of [
      'package.json',
      'src/contracts/order.ts',
      'src/billing/index.ts',
      'src/shipping/index.ts',
      'src/catalog/index.ts',
      'src/order.test.ts',
    ]) {
      expect(existsSync(join(targetDir, relPath))).toBe(true);
    }

    const pkg = JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')) as {
      type: string;
      scripts: { test: string };
    };
    expect(pkg.type).toBe('module');
    expect(pkg.scripts.test).toContain('node --test');

    const gitLog = execFileSync('git', ['-C', targetDir, 'log', '--oneline'], {
      encoding: 'utf8',
    }).trim();
    expect(gitLog).toContain('chore: init m0 sandbox');

    const gitStatus = execFileSync('git', ['-C', targetDir, 'status', '--porcelain'], {
      encoding: 'utf8',
    }).trim();
    expect(gitStatus).toBe('');

    const testOut = execFileSync(process.execPath, ['--test', 'src/order.test.ts'], {
      cwd: targetDir,
      encoding: 'utf8',
    });
    expect(testOut).toContain('pass');
  });

  test('refuses non-empty directory without --force and recreates cleanly with --force', async () => {
    const targetDir = createTempDir();
    await makeSandbox({ dir: targetDir });

    writeFileSync(join(targetDir, 'extra.txt'), 'dirty', 'utf8');

    await expect(makeSandbox({ dir: targetDir })).rejects.toThrow(/--force/i);

    const recreated = await makeSandbox({ dir: targetDir, force: true });
    expect(recreated.commitCount).toBe(1);
    expect(existsSync(join(targetDir, 'extra.txt'))).toBe(false);
  });
});

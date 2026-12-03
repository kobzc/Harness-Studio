import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { killTree } from './kill-tree.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-kill-tree-'));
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

async function waitForFile(filePath: string, timeoutMs = 3000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) {
      const content = readFileSync(filePath, 'utf8').trim();
      if (content.length > 0) {
        return content;
      }
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('killTree', () => {
  test('kills parent and grandchild process tree', async () => {
    const dir = createTempDir();
    const pidFile = join(dir, 'grandchild.pid');

    const parentScript = `
      const { spawn } = require('node:child_process');
      const fs = require('node:fs');
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
      setTimeout(() => {}, 60000);
    `;

    const parent = spawn(process.execPath, ['-e', parentScript], {
      stdio: 'ignore',
      detached: process.platform !== 'win32',
    });

    try {
      const parentPid = parent.pid;
      expect(parentPid).toBeTypeOf('number');
      const grandchildPid = Number(await waitForFile(pidFile));
      expect(isPidAlive(grandchildPid)).toBe(true);

      const started = Date.now();
      await killTree(parentPid as number);
      const elapsed = Date.now() - started;

      expect(elapsed).toBeLessThanOrEqual(2000);
      await new Promise((r) => setTimeout(r, 50));
      expect(isPidAlive(parentPid as number)).toBe(false);
      expect(isPidAlive(grandchildPid)).toBe(false);
    } finally {
      if (parent.pid && isPidAlive(parent.pid)) {
        await killTree(parent.pid);
      }
    }
  });

  test('resolves gracefully for already-exited PID and invalid PIDs', async () => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    const pid = child.pid as number;
    await new Promise<void>((resolveExit) => {
      child.once('close', () => resolveExit());
    });

    await expect(killTree(pid)).resolves.toBeUndefined();
    await expect(killTree(0)).resolves.toBeUndefined();
    await expect(killTree(-1)).resolves.toBeUndefined();
  });
});

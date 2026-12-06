import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '@hs/core';
import type { ScriptInfo } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runScriptsCli } from './cli.js';

async function createTempRepo(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  await runGit(dir, ['init']);
  await runGit(dir, ['config', 'user.email', 'cli@harness.local']);
  await runGit(dir, ['config', 'user.name', 'Harness CLI']);
  writeFileSync(join(dir, 'index.ts'), 'export const x = 1;\n', 'utf8');
  await runGit(dir, ['add', 'index.ts']);
  await runGit(dir, ['commit', '-m', 'init']);
  return dir;
}

describe('packages/scripts CLI', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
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

  it('lists all 5 built-in v0.1 scripts as JSON', async () => {
    let stdout = '';
    let stderr = '';

    const code = await runScriptsCli(['list'], {
      stdout(chunk) {
        stdout += chunk;
      },
      stderr(chunk) {
        stderr += chunk;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as ScriptInfo[];
    expect(parsed.map((s) => s.id)).toEqual([
      'git.diff-summary',
      'report.build',
      'routing.apply',
      'spec.status',
      'verify.bundle',
    ]);
  });

  it('executes git.diff-summary with --args JSON and outputs strict JSON to stdout', async () => {
    const repoDir = await createTempRepo(makeTempDir('hs-cli-diff-'));
    writeFileSync(join(repoDir, 'extra.txt'), 'new file\n', 'utf8');

    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(
      ['git.diff-summary', '--args', JSON.stringify({ repoPath: repoDir })],
      {
        stdout(chunk) {
          stdout += chunk;
        },
        stderr(chunk) {
          stderr += chunk;
        },
      },
    );

    expect(code).toBe(0);
    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as {
      headSha: string | null;
      files: Array<{ path: string; kind: string }>;
      totals: { files: number; untracked: number };
    };
    expect(parsed.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(parsed.files).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'extra.txt', kind: 'untracked' })]),
    );
    expect(parsed.totals.untracked).toBe(1);
  });

  it('reads arguments from stdin JSON when --args is omitted and executes spec.status', async () => {
    const repoDir = await createTempRepo(makeTempDir('hs-cli-spec-'));
    mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
    writeFileSync(
      join(repoDir, '.harness-studio', 'project.yaml'),
      'version: 1\nspec:\n  - SPEC.md\n',
      'utf8',
    );
    writeFileSync(join(repoDir, 'SPEC.md'), '- [ ] Pending item <!-- id: CLI-1 -->\n', 'utf8');

    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(['spec.status'], {
      stdin: JSON.stringify({ projectRoot: repoDir }),
      stdout(chunk) {
        stdout += chunk;
      },
      stderr(chunk) {
        stderr += chunk;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as {
      items: Array<{ id: string; status: string }>;
      summary: { total: number; pending: number };
    };
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({ id: 'CLI-1', status: 'pending' });
    expect(parsed.summary).toMatchObject({ total: 1, pending: 1 });
  });

  it('prints usage and exits 0 for --help and -h', async () => {
    for (const flag of ['--help', '-h']) {
      let stdout = '';
      let stderr = '';
      const code = await runScriptsCli([flag], {
        stdout(chunk) {
          stdout += chunk;
        },
        stderr(chunk) {
          stderr += chunk;
        },
      });
      expect(code).toBe(0);
      expect(stderr).toBe('');
      expect(stdout).toMatch(/Usage:\s*hs-scripts/i);
    }
  });

  it('returns non-zero and writes JSON error to stderr for unknown script or invalid JSON args', async () => {
    let stdout = '';
    let stderr = '';
    const badJsonCode = await runScriptsCli(['git.diff-summary', '--args', '{not-json'], {
      stdout(chunk) {
        stdout += chunk;
      },
      stderr(chunk) {
        stderr += chunk;
      },
    });
    expect(badJsonCode).toBe(1);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr)).toMatchObject({ error: expect.stringMatching(/json/i) });

    stdout = '';
    stderr = '';
    const unknownCode = await runScriptsCli(['unknown.script'], {
      stdout(chunk) {
        stdout += chunk;
      },
      stderr(chunk) {
        stderr += chunk;
      },
    });
    expect(unknownCode).toBe(1);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr)).toMatchObject({ error: expect.stringMatching(/not found/i) });
  });
});

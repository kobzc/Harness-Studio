import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_POLICY_YAML, type ScriptInfo, type VerifyResult } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runScriptsCli } from './cli.js';

function gitSync(cwd: string, args: string[]): void {
  const res = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  }
}

function createTempRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init']);
  gitSync(dir, ['config', 'user.email', 'cli@harness.local']);
  gitSync(dir, ['config', 'user.name', 'Harness CLI']);
  writeFileSync(join(dir, 'index.ts'), 'export const x = 1;\n', 'utf8');
  gitSync(dir, ['add', 'index.ts']);
  gitSync(dir, ['commit', '-m', 'init']);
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

  it('lists registered @hs/scripts commands as JSON including verify.bundle', async () => {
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
    expect(parsed.map((s) => s.id)).toContain('verify.bundle');
    expect(parsed.map((s) => s.id)).toContain('report.build');
    expect(parsed.map((s) => s.id)).toContain('routing.apply');
  });

  it('executes routing.apply via --args JSON and writes active-routing.md <= 1200 chars', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-cli-routing-'));
    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(
      [
        'routing.apply',
        '--args',
        JSON.stringify({ projectRoot: repoDir, version: 1, policy: DEFAULT_POLICY_YAML }),
      ],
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
    const parsed = JSON.parse(stdout) as { policyVersion: number; activeRoutingMd: string };
    expect(parsed.policyVersion).toBe(1);
    expect(parsed.activeRoutingMd).toContain('v1');
    expect(parsed.activeRoutingMd.length).toBeLessThanOrEqual(1200);
  });

  it('executes report.build via --args JSON and outputs deterministic markdown + json', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-cli-report-'));
    writeFileSync(join(repoDir, 'untracked-cli.txt'), 'hello\n', 'utf8');

    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(
      [
        'report.build',
        '--args',
        JSON.stringify({ repoRoot: repoDir, projectName: 'CLI Demo', summary: 'CLI summary' }),
      ],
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
    const parsed = JSON.parse(stdout) as { markdown: string; json: Record<string, unknown> };
    expect(parsed.markdown).toContain('CLI Demo');
    expect(parsed.markdown).toContain('CLI summary');
    expect(parsed.markdown).toContain('untracked-cli.txt');
    expect(parsed.json.untracked).toEqual(['untracked-cli.txt']);
  });

  it('executes verify.bundle via --args JSON and outputs strict VerifyResult JSON to stdout', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-cli-verify-'));
    const rawDir = makeTempDir('hs-cli-raw-');
    mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
    writeFileSync(
      join(repoDir, '.harness-studio', 'verify.yaml'),
      `version: 1
fail_fast: false
steps:
  - id: smoke
    run: [${JSON.stringify(process.execPath)}, "-e", "console.log('cli verify ok')"]
`,
      'utf8',
    );

    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(
      ['verify.bundle', '--args', JSON.stringify({ worktreePath: repoDir, rawDir })],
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
    const parsed = JSON.parse(stdout) as VerifyResult;
    expect(parsed.status).toBe('passed');
    expect(parsed.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(parsed.steps[0]).toMatchObject({ id: 'smoke', status: 'passed', exitCode: 0 });
  });

  it('reads arguments from stdin JSON when --args is omitted and returns VERIFY_CONFIG_MISSING when verify.yaml is absent', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-cli-missing-'));

    let stdout = '';
    let stderr = '';
    const code = await runScriptsCli(['verify.bundle'], {
      stdin: JSON.stringify({ worktreePath: repoDir }),
      stdout(chunk) {
        stdout += chunk;
      },
      stderr(chunk) {
        stderr += chunk;
      },
    });

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr)).toMatchObject({
      code: 'VERIFY_CONFIG_MISSING',
    });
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
    const badJsonCode = await runScriptsCli(['verify.bundle', '--args', '{not-json'], {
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
    expect(JSON.parse(stderr)).toMatchObject({
      code: 'SCRIPT_NOT_FOUND',
      error: expect.stringMatching(/not found/i),
    });
  });
});

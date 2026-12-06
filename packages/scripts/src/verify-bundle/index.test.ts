import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VerifyConfigError } from './config.js';
import { runVerifyBundle, type VerifyProgressEvent } from './index.js';

function gitSync(cwd: string, args: string[]): string {
  const res = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  }
  return res.stdout.trim();
}

function createTempRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  gitSync(dir, ['init']);
  gitSync(dir, ['config', 'user.email', 'verify@harness.local']);
  gitSync(dir, ['config', 'user.name', 'Harness Verify']);
  writeFileSync(join(dir, '.gitignore'), '.harness-studio/out/\n', 'utf8');
  writeFileSync(join(dir, 'src.txt'), 'initial content\n', 'utf8');
  gitSync(dir, ['add', '.gitignore', 'src.txt']);
  gitSync(dir, ['commit', '-m', 'init']);
  return dir;
}

function writeVerifyYaml(repoDir: string, content: string): void {
  mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
  writeFileSync(join(repoDir, '.harness-studio', 'verify.yaml'), content, 'utf8');
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

async function waitForPidExit(pid: number, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isPidAlive(pid);
}

describe('verify-bundle', () => {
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

  it('passes when all steps succeed, binds headSha/treeStateHash, records untracked and rawRef', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-pass-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    writeFileSync(join(repoDir, 'notes.txt'), 'untracked note\n', 'utf8');

    const nodePath = JSON.stringify(process.execPath);
    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: false
steps:
  - id: step-one
    run: [${nodePath}, "-e", "console.log('ok one sk-ant-secret1234567890')"]
    timeout_s: 30
  - id: step-two
    cmd: ${nodePath}
    args: ["-e", "console.log('ok two')"]
    timeout_s: 30
`,
    );

    const progress: VerifyProgressEvent[] = [];
    const result = await runVerifyBundle({
      repoRoot: repoDir,
      rawDir,
      baseEnv: { ...process.env, OPENAI_API_KEY: 'sk-proj-should-not-leak' },
      onProgress: (ev) => progress.push(ev),
    });

    const expectedSha = gitSync(repoDir, ['rev-parse', 'HEAD']).toLowerCase();
    expect(result.status).toBe('passed');
    expect(result.headSha).toBe(expectedSha);
    expect(result.treeStateHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.treeStateHashAfter).toBe(result.treeStateHash);
    expect(result.untracked).toContain('notes.txt');
    expect(result.skipped).toEqual([]);
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]).toMatchObject({
      id: 'step-one',
      status: 'passed',
      exitCode: 0,
    });
    expect(result.steps[0]?.tail).toContain('[REDACTED]');
    expect(result.steps[0]?.tail).not.toContain('sk-ant-secret1234567890');
    expect(existsSync(result.steps[0]?.rawRef ?? '')).toBe(true);
    const rawLog = readFileSync(result.steps[0]?.rawRef ?? '', 'utf8');
    expect(rawLog).toContain('[REDACTED]');
    expect(rawLog).not.toContain('sk-ant-secret1234567890');

    expect(result.steps[1]).toMatchObject({
      id: 'step-two',
      status: 'passed',
      exitCode: 0,
    });
    expect(progress).toEqual([
      { stepId: 'step-one', status: 'running' },
      { stepId: 'step-one', status: 'passed' },
      { stepId: 'step-two', status: 'running' },
      { stepId: 'step-two', status: 'passed' },
    ]);
  });

  it('continues remaining steps on failure when fail_fast is false and skips remaining when fail_fast is true', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-failfast-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    const nodePath = JSON.stringify(process.execPath);

    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: false
steps:
  - id: fail-step
    run: [${nodePath}, "-e", "console.error('boom'); process.exit(2)"]
  - id: after-fail
    run: [${nodePath}, "-e", "console.log('still ran')"]
`,
    );

    const continueResult = await runVerifyBundle({ repoRoot: repoDir, rawDir });
    expect(continueResult.status).toBe('failed');
    expect(continueResult.steps[0]).toMatchObject({
      id: 'fail-step',
      status: 'failed',
      exitCode: 2,
    });
    expect(continueResult.steps[1]).toMatchObject({
      id: 'after-fail',
      status: 'passed',
      exitCode: 0,
    });

    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: true
steps:
  - id: fail-step
    run: [${nodePath}, "-e", "process.exit(1)"]
  - id: skipped-step
    run: [${nodePath}, "-e", "console.log('should not run')"]
`,
    );

    const fastResult = await runVerifyBundle({ repoRoot: repoDir, rawDir });
    expect(fastResult.status).toBe('failed');
    expect(fastResult.steps[0]).toMatchObject({
      id: 'fail-step',
      status: 'failed',
      exitCode: 1,
    });
    expect(fastResult.steps[1]).toMatchObject({
      id: 'skipped-step',
      status: 'skipped',
      exitCode: null,
      ms: 0,
    });
  });

  it('marks verification as stale (never passed) when a file in the repo is edited mid-run', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-stale-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    const nodePath = JSON.stringify(process.execPath);

    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: false
steps:
  - id: pass-step
    run: [${nodePath}, "-e", "console.log('all good')"]
`,
    );

    const result = await runVerifyBundle({
      repoRoot: repoDir,
      rawDir,
      onProgress: (ev) => {
        if (ev.stepId === 'pass-step' && ev.status === 'running') {
          writeFileSync(join(repoDir, 'src.txt'), 'edited mid-run!\n', 'utf8');
        }
      },
    });

    expect(result.steps[0]?.status).toBe('passed');
    expect(result.treeStateHashAfter).not.toBe(result.treeStateHash);
    expect(result.status).toBe('stale');
  });

  it('parses JUnit XML output from steps, lists every <skipped/> testcase, and populates junitTotals', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-junit-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    const nodePath = JSON.stringify(process.execPath);

    const junitScript = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "fs.mkdirSync('.harness-studio/out', { recursive: true });",
      `fs.writeFileSync(path.join('.harness-studio', 'out', 'unit.xml'), [`,
      `'<?xml version="1.0" encoding="UTF-8"?>',`,
      `'<testsuite name="unit" tests="3" failures="0" errors="0" skipped="2">',`,
      `'  <testcase classname="math.test.ts" name="adds numbers" />',`,
      `'  <testcase classname="math.test.ts" name="divides by zero"><skipped/></testcase>',`,
      `'  <testcase classname="auth.test.ts" name="oauth login"><skipped>manual only</skipped></testcase>',`,
      `'</testsuite>'`,
      `].join('\\n'), 'utf8');`,
    ].join(' ');

    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: false
steps:
  - id: unit
    run: [${nodePath}, "-e", ${JSON.stringify(junitScript)}]
    junit: .harness-studio/out/unit.xml
    timeout_s: 30
`,
    );

    const result = await runVerifyBundle({ repoRoot: repoDir, rawDir });

    expect(result.status).toBe('passed');
    expect(result.treeStateHashAfter).toBe(result.treeStateHash);
    expect(result.skipped).toEqual([
      { step: 'unit', name: 'math.test.ts > divides by zero' },
      { step: 'unit', name: 'auth.test.ts > oauth login' },
    ]);
    expect(result.junitTotals).toEqual({
      tests: 3,
      failures: 0,
      errors: 0,
      skipped: 2,
    });
  });

  it('kills the entire process tree (child + grandchild) on step timeout', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-timeout-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    const pidDir = makeTempDir('hs-verify-pids-');
    const childPidFile = join(pidDir, 'child.pid');
    const grandchildPidFile = join(pidDir, 'grandchild.pid');

    const treeSpawnerScript = [
      "const fs = require('node:fs');",
      "const { spawn } = require('node:child_process');",
      `fs.writeFileSync(${JSON.stringify(childPidFile)}, String(process.pid), 'utf8');`,
      `const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });`,
      `fs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(grand.pid), 'utf8');`,
      'setInterval(() => {}, 1000);',
    ].join(' ');

    const nodePath = JSON.stringify(process.execPath);
    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: true
steps:
  - id: hang-tree
    run: [${nodePath}, "-e", ${JSON.stringify(treeSpawnerScript)}]
    timeout_s: 0.6
`,
    );

    const result = await runVerifyBundle({ repoRoot: repoDir, rawDir });

    expect(result.status).toBe('failed');
    expect(result.steps[0]?.status).toBe('timeout');

    const childPid = Number(readFileSync(childPidFile, 'utf8').trim());
    const grandchildPid = Number(readFileSync(grandchildPidFile, 'utf8').trim());
    expect(Number.isInteger(childPid) && childPid > 0).toBe(true);
    expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true);

    expect(await waitForPidExit(childPid)).toBe(true);
    expect(await waitForPidExit(grandchildPid)).toBe(true);
  });

  it('throws VERIFY_CONFIG_MISSING when .harness-studio/verify.yaml does not exist', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-missing-'));

    await expect(runVerifyBundle({ repoRoot: repoDir })).rejects.toMatchObject({
      name: 'VerifyConfigError',
      code: 'VERIFY_CONFIG_MISSING',
    });

    try {
      await runVerifyBundle({ repoRoot: repoDir });
    } catch (err) {
      expect(err).toBeInstanceOf(VerifyConfigError);
    }
  });

  it('rejects path escapes in step cwd or junit paths', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-escape-'));
    const nodePath = JSON.stringify(process.execPath);

    writeVerifyYaml(
      repoDir,
      `version: 1
steps:
  - id: bad-cwd
    run: [${nodePath}, "-e", "console.log('hi')"]
    cwd: ../outside
`,
    );
    await expect(runVerifyBundle({ repoRoot: repoDir })).rejects.toMatchObject({
      code: 'PATH_ESCAPES',
    });

    writeVerifyYaml(
      repoDir,
      `version: 1
steps:
  - id: bad-junit
    run: [${nodePath}, "-e", "console.log('hi')"]
    junit: ../outside.xml
`,
    );
    await expect(runVerifyBundle({ repoRoot: repoDir })).rejects.toMatchObject({
      code: 'PATH_ESCAPES',
    });
  });

  it('executes cleanly in a repo and step cwd containing spaces and Portuguese accents', async () => {
    const baseDir = makeTempDir('hs-verify-spaces-');
    const repoDir = createTempRepo(join(baseDir, 'Projeto Ação Espaços'));
    const subDir = join(repoDir, 'Módulo Verificação');
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(subDir, 'marker.txt'), 'ok\n', 'utf8');
    gitSync(repoDir, ['add', 'Módulo Verificação/marker.txt']);
    gitSync(repoDir, ['commit', '-m', 'add accented dir']);

    const rawDir = join(baseDir, 'Logs Ação');
    const nodePath = JSON.stringify(process.execPath);
    writeVerifyYaml(
      repoDir,
      `version: 1
fail_fast: false
steps:
  - id: accented-cwd
    run: [${nodePath}, "-e", "console.log(process.cwd())"]
    cwd: Módulo Verificação
    timeout_s: 30
`,
    );

    const result = await runVerifyBundle({ repoRoot: repoDir, rawDir });

    expect(result.status).toBe('passed');
    expect(result.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.treeStateHashAfter).toBe(result.treeStateHash);
    expect(result.steps[0]?.status).toBe('passed');
    expect(result.steps[0]?.tail).toContain('Módulo Verificação');
  });

  it('strips denied billing API keys from child environment', async () => {
    const repoDir = createTempRepo(makeTempDir('hs-verify-env-'));
    const rawDir = makeTempDir('hs-verify-raw-');
    const nodePath = JSON.stringify(process.execPath);

    writeVerifyYaml(
      repoDir,
      `version: 1
steps:
  - id: check-env
    run: [${nodePath}, "-e", "console.log(JSON.stringify({ openai: process.env.OPENAI_API_KEY ?? null, custom: process.env.SAFE_VAR ?? null, stepDenied: process.env.ANTHROPIC_API_KEY ?? null }))"]
    env:
      SAFE_VAR: hello
      ANTHROPIC_API_KEY: sk-ant-should-be-stripped
`,
    );

    const result = await runVerifyBundle({
      repoRoot: repoDir,
      rawDir,
      baseEnv: { ...process.env, OPENAI_API_KEY: 'sk-proj-denied' },
    });

    expect(result.status).toBe('passed');
    const envReport = JSON.parse(result.steps[0]?.tail.trim() ?? '{}') as {
      openai: string | null;
      custom: string | null;
      stepDenied: string | null;
    };
    expect(envReport).toEqual({
      openai: null,
      custom: 'hello',
      stepDenied: null,
    });
  });
});

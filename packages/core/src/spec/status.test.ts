import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VerifyResult } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { openDatabase } from '../db/sqlite.js';
import { getHeadSha } from '../git/git.js';
import { treeStateHash } from '../git/tree-hash.js';
import { parseSpecMarkdown } from './parse.js';
import { evaluateSpecStatus, getProjectSpecStatus } from './status.js';

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
}

function makeVerifyResult(overrides: Partial<VerifyResult> = {}): VerifyResult {
  return {
    headSha: 'a'.repeat(40),
    treeStateHash: '1'.repeat(64),
    treeStateHashAfter: '1'.repeat(64),
    status: 'passed',
    steps: [],
    untracked: [],
    skipped: [],
    startedAt: '2026-12-06T12:00:00.000Z',
    endedAt: '2026-12-06T12:00:05.000Z',
    ...overrides,
  };
}

describe('spec/status', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('classifies pending, done_unverified, done_verified, and verified_stale strictly by evidence', () => {
    const headSha = 'a'.repeat(40);
    const hashV1 = '1'.repeat(64);
    const hashV2 = '2'.repeat(64);
    const items = parseSpecMarkdown(
      [
        '- [ ] Pendência aberta <!-- id: REQ-1 -->',
        '- [x] Item marcado no markdown <!-- id: REQ-2 -->',
      ].join('\n'),
      'docs/SPEC.md',
    );

    // 1. No verification runs -> [ ] is pending, [x] is done_unverified
    const noEvidence = evaluateSpecStatus(items, {
      currentTreeStateHash: hashV1,
      currentHeadSha: headSha,
      verificationRuns: [],
      tasks: [],
    });
    expect(noEvidence[0]).toMatchObject({ id: 'REQ-1', status: 'pending' });
    expect(noEvidence[0]?.evidence).toBeUndefined();
    expect(noEvidence[1]).toMatchObject({ id: 'REQ-2', status: 'done_unverified' });
    expect(noEvidence[1]?.evidence).toBeUndefined();

    // 2. Failed run at matching hash MUST NOT mark done_verified
    const failedOnly = evaluateSpecStatus(items, {
      currentTreeStateHash: hashV1,
      currentHeadSha: headSha,
      verificationRuns: [
        {
          id: 'run-failed',
          projectId: 'proj-1',
          taskId: null,
          worktreePath: '/repo',
          headSha,
          treeStateHash: hashV1,
          treeStateHashAfter: hashV1,
          status: 'failed',
          result: makeVerifyResult({
            headSha,
            treeStateHash: hashV1,
            treeStateHashAfter: hashV1,
            status: 'failed',
          }),
          startedAt: '2026-12-06T12:00:00.000Z',
          endedAt: '2026-12-06T12:00:05.000Z',
        },
      ],
      tasks: [],
    });
    expect(failedOnly[1]).toMatchObject({ id: 'REQ-2', status: 'done_unverified' });
    expect(failedOnly[1]?.evidence).toBeUndefined();

    // 3. Passed run at matching treeStateHash -> done_verified with evidence
    const passedRun = {
      id: 'run-passed-1',
      projectId: 'proj-1',
      taskId: null,
      worktreePath: '/repo',
      headSha,
      treeStateHash: hashV1,
      treeStateHashAfter: hashV1,
      status: 'passed' as const,
      result: makeVerifyResult({
        headSha,
        treeStateHash: hashV1,
        treeStateHashAfter: hashV1,
        status: 'passed',
      }),
      startedAt: '2026-12-06T12:01:00.000Z',
      endedAt: '2026-12-06T12:01:10.000Z',
    };
    const verified = evaluateSpecStatus(items, {
      currentTreeStateHash: hashV1,
      currentHeadSha: headSha,
      verificationRuns: [passedRun],
      tasks: [],
    });
    expect(verified[0]).toMatchObject({ id: 'REQ-1', status: 'pending' });
    expect(verified[1]).toMatchObject({
      id: 'REQ-2',
      status: 'done_verified',
      evidence: {
        runId: 'run-passed-1',
        headSha,
        at: '2026-12-06T12:01:10.000Z',
      },
    });

    // 4. Passed run at older treeStateHash -> verified_stale with evidence
    const stale = evaluateSpecStatus(items, {
      currentTreeStateHash: hashV2,
      currentHeadSha: headSha,
      verificationRuns: [passedRun],
      tasks: [],
    });
    expect(stale[1]).toMatchObject({
      id: 'REQ-2',
      status: 'verified_stale',
      evidence: {
        runId: 'run-passed-1',
        headSha,
        at: '2026-12-06T12:01:10.000Z',
      },
    });
  });

  it('scopes task-bound verification runs to matching specRef items without leaking to unrelated items', () => {
    const headSha = 'b'.repeat(40);
    const hash = '3'.repeat(64);
    const items = parseSpecMarkdown(
      ['- [x] [AC-1] First checked item', '- [x] [AC-2] Second checked item'].join('\n'),
      'SPEC.md',
    );

    const statuses = evaluateSpecStatus(items, {
      currentTreeStateHash: hash,
      currentHeadSha: headSha,
      tasks: [
        {
          id: 'task-ac1',
          projectId: 'proj-1',
          title: 'Implement AC-1',
          class: 'N2',
          status: 'open',
          specRef: 'AC-1',
          baseSha: headSha,
          baselineChanges: [],
          createdAt: '2026-12-06T12:00:00.000Z',
          updatedAt: '2026-12-06T12:00:00.000Z',
        },
      ],
      verificationRuns: [
        {
          id: 'run-ac1',
          projectId: 'proj-1',
          taskId: 'task-ac1',
          worktreePath: '/repo',
          headSha,
          treeStateHash: hash,
          treeStateHashAfter: hash,
          status: 'passed',
          result: makeVerifyResult({
            headSha,
            treeStateHash: hash,
            treeStateHashAfter: hash,
          }),
          startedAt: '2026-12-06T12:02:00.000Z',
          endedAt: '2026-12-06T12:02:05.000Z',
        },
      ],
    });

    expect(statuses[0]).toMatchObject({
      id: 'AC-1',
      status: 'done_verified',
      evidence: { runId: 'run-ac1', headSha, at: '2026-12-06T12:02:05.000Z' },
    });
    expect(statuses[1]).toMatchObject({
      id: 'AC-2',
      status: 'done_unverified',
    });
    expect(statuses[1]?.evidence).toBeUndefined();
  });

  it('evaluates live Git repository treeStateHash transitions (done_unverified -> done_verified -> verified_stale)', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'hs-spec-status-'));
    tempDirs.push(sandbox);

    const repoDir = join(sandbox, 'Projeto Spec');
    mkdirSync(join(repoDir, '.harness-studio'), { recursive: true });
    mkdirSync(join(repoDir, 'docs'), { recursive: true });

    gitSync(repoDir, ['init', '--quiet', '-b', 'main']);
    gitSync(repoDir, ['config', 'user.email', 'test@harness.local']);
    gitSync(repoDir, ['config', 'user.name', 'Harness Test']);
    gitSync(repoDir, ['config', 'core.autocrlf', 'false']);

    writeFileSync(
      join(repoDir, '.harness-studio', 'project.yaml'),
      'version: 1\nspec: [docs/SPEC.md]\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'docs', 'SPEC.md'),
      ['- [x] [SPEC-1] Feature implementada', '- [ ] [SPEC-2] Próxima etapa'].join('\n'),
      'utf8',
    );
    gitSync(repoDir, ['add', '-A']);
    gitSync(repoDir, ['commit', '--quiet', '-m', 'init']);

    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const repos = createRepositories(db);
      const project = repos.projects.add({ rootPath: repoDir, name: 'Projeto Spec' });

      // Before verification -> done_unverified
      const before = await getProjectSpecStatus({
        projectRoot: project.rootPath,
        projectId: project.id,
        verificationRepo: repos.verification,
        tasksRepo: repos.tasks,
      });
      expect(before[0]).toMatchObject({ id: 'SPEC-1', status: 'done_unverified', line: 1 });
      expect(before[1]).toMatchObject({ id: 'SPEC-2', status: 'pending', line: 2 });

      // Record passed verification at current treeStateHash -> done_verified
      const headSha = (await getHeadSha(repoDir)) ?? 'UNBORN';
      const currentHash = await treeStateHash(repoDir);
      const run = repos.verification.insert({
        projectId: project.id,
        worktreePath: repoDir,
        result: makeVerifyResult({
          headSha,
          treeStateHash: currentHash,
          treeStateHashAfter: currentHash,
          status: 'passed',
          endedAt: '2026-12-06T12:10:00.000Z',
        }),
      });

      const afterPass = await getProjectSpecStatus({
        projectRoot: project.rootPath,
        projectId: project.id,
        verificationRepo: repos.verification,
        tasksRepo: repos.tasks,
      });
      expect(afterPass[0]).toMatchObject({
        id: 'SPEC-1',
        status: 'done_verified',
        evidence: {
          runId: run.id,
          headSha,
          at: '2026-12-06T12:10:00.000Z',
        },
      });

      // Dirty the repo -> verified_stale
      writeFileSync(join(repoDir, 'changed.txt'), 'new change\n', 'utf8');
      const afterDirty = await getProjectSpecStatus({
        projectRoot: project.rootPath,
        projectId: project.id,
        verificationRepo: repos.verification,
        tasksRepo: repos.tasks,
      });
      expect(afterDirty[0]).toMatchObject({
        id: 'SPEC-1',
        status: 'verified_stale',
        evidence: {
          runId: run.id,
          headSha,
          at: '2026-12-06T12:10:00.000Z',
        },
      });
    } finally {
      db.close();
    }
  });
});

import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type HarnessEvent,
  type OperationalAttempt,
  OperationalCapsuleSchema,
  type Project,
  type RewindPlan,
  type RewindRecord,
} from '@hs/protocol';
import { ulid } from 'ulid';
import { isPathInsideRoot, runGit, sameFilesystemPath } from '../git/git.js';
import { createIsolatedWorktree, isolatedGitConfig } from '../git/isolated-worktree.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { listWorktrees } from '../git/worktrees.js';
import { redact } from '../raw/redact.js';
import { OperationError } from './errors.js';
import type { OperationalStore } from './operational-store.js';

const refused = () =>
  new OperationError('REWIND_UNAVAILABLE', 'A stopped, managed write worktree is required.');

export class AssistedRewind {
  private readonly store: OperationalStore;
  private readonly directory: string;
  private readonly notify: (event: HarnessEvent) => void;
  private readonly inFlight = new Set<string>();

  constructor(store: OperationalStore, directory: string, notify: (event: HarnessEvent) => void) {
    this.store = store;
    this.directory = directory;
    this.notify = notify;
  }

  private source(project: Project, runId: string): OperationalAttempt & { worktree: string } {
    const run = this.store.get(project.id, runId);
    if (
      !run?.worktree ||
      run.access !== 'isolated_write' ||
      run.queue ||
      run.continuedByRunId ||
      !['failed', 'interrupted', 'reconciliation_required'].includes(run.status) ||
      this.store.active(project.id, run.taskId)
    )
      throw refused();
    return { ...run, worktree: run.worktree };
  }

  history(projectId: string, runId: string) {
    return this.store.db.db
      .prepare(`SELECT previous_path AS previousPath, checkpoint_id AS checkpointId,
      created_at AS createdAt FROM worktree_rewinds WHERE project_id=? AND run_id=? ORDER BY id DESC LIMIT 10`)
      .all(projectId, runId);
  }

  async plan(project: Project, runId: string): Promise<RewindPlan> {
    const run = this.source(project, runId);
    const [root, managed, worktree] = await Promise.all([
      realpath(project.rootPath),
      realpath(join(this.directory, 'worktrees')),
      realpath(run.worktree),
    ]).catch(() => {
      throw refused();
    });
    if (
      !sameFilesystemPath(root, project.rootPath) ||
      !sameFilesystemPath(worktree, run.worktree) ||
      !isPathInsideRoot(managed, worktree) ||
      !(await listWorktrees(root)).some(
        (tree) => !tree.isMain && sameFilesystemPath(tree.path, worktree),
      )
    )
      throw refused();
    const gitConfig = await isolatedGitConfig(root, this.directory);
    const git = (args: string[]) =>
      runGit(worktree, [...gitConfig, ...args], {
        disableLazyFetch: true,
        maxStdoutBytes: 256 * 1024,
      });
    const snapshot = await fixtureTreeSnapshot(worktree);
    const listed = await Promise.all([
      git([
        'diff',
        '--name-only',
        '-z',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        run.baseSha,
        '--',
      ]),
      git([
        'diff',
        '--cached',
        '--name-only',
        '-z',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        run.baseSha,
        '--',
      ]),
      git(['ls-files', '--others', '-z']),
    ]);
    if (listed.some((entry) => entry.truncated)) throw refused();
    const paths = [
      ...new Set(listed.flatMap((entry) => entry.stdout.split('\0').filter(Boolean))),
    ].sort();
    if (paths.length > 1000 || paths.some((path) => path.length > 512 || redact(path) !== path))
      throw new OperationError(
        'REWIND_PRIVATE',
        'Review the affected paths in the original worktree.',
      );
    const scope = {
      previousPath: worktree,
      previousHead: snapshot.headSha,
      baseSha: run.baseSha,
      previousHash: snapshot.treeStateHash,
      paths,
    };
    const digest = createHash('sha256')
      .update(JSON.stringify([project.id, runId, scope]))
      .digest('hex');
    return { digest, ...scope };
  }

  async apply(
    project: Project,
    runId: string,
    digest: string,
    revalidate: () => void,
  ): Promise<RewindRecord> {
    if (this.inFlight.has(runId)) throw refused();
    this.inFlight.add(runId);
    let replacement: string | undefined;
    try {
      const previous = await this.plan(project, runId);
      if (previous.digest !== digest)
        throw new OperationError('REWIND_CHANGED', 'Refresh the rewind preview.');
      const directory = join(this.directory, 'worktrees');
      await mkdir(directory, { recursive: true });
      const id = ulid();
      const path = join(await realpath(directory), `rewind_${id}`);
      revalidate();
      await createIsolatedWorktree(project.rootPath, this.directory, path, previous.baseSha);
      replacement = path;
      const snapshot = await fixtureTreeSnapshot(path);
      if (
        snapshot.headSha !== previous.baseSha ||
        (await this.plan(project, runId)).digest !== digest
      )
        throw new OperationError('REWIND_CHANGED', 'Refresh the rewind preview.');
      revalidate();
      const checkpointId = ulid();
      const event = this.store.db.transaction(() => {
        const run = this.source(project, runId);
        if (!sameFilesystemPath(run.worktree, previous.previousPath)) throw refused();
        const task = this.store.repos.tasks.getById(run.taskId);
        if (!task) throw refused();
        const event = this.store.append(run, 'operation.rewound', {
          checkpointId,
          paths: previous.paths,
          previousHead: previous.previousHead,
          previousHash: previous.previousHash,
        });
        const capsule = OperationalCapsuleSchema.parse({
          version: 1,
          projectId: project.id,
          taskId: task.id,
          sourceRunId: runId,
          sourceSessionId: run.sessionId,
          provider: run.provider,
          objective: task.title,
          specRef: task.specRef,
          worktree: path,
          ...snapshot,
          baseSha: previous.baseSha,
          result: null,
          eventId: event.eventId,
          capturedAt: event.ts,
        });
        this.store.db.db
          .prepare('INSERT INTO worktree_rewinds VALUES (?,?,?,?,?,?,?,?,?)')
          .run(
            id,
            runId,
            project.id,
            previous.previousPath,
            path,
            previous.previousHead,
            previous.previousHash,
            checkpointId,
            event.ts,
          );
        this.store.db.db
          .prepare(`UPDATE operational_attempts
          SET worktree=?, head_sha=?, tree_state_hash=?, checkpoint_id=?, capsule_json=?
          WHERE run_id=?`)
          .run(
            path,
            snapshot.headSha,
            snapshot.treeStateHash,
            checkpointId,
            JSON.stringify(capsule),
            runId,
          );
        this.store.db.db
          .prepare(
            "UPDATE runs SET status='interrupted', native_session_ref=NULL, worktree_path=? WHERE id=?",
          )
          .run(path, runId);
        this.store.repos.tasks.updateStatus({
          taskId: task.id,
          toStatus: 'interrupted',
          actor: 'core',
          evidenceRef: event.eventId,
        });
        return event;
      });
      replacement = undefined;
      this.notify(event);
      return { ...previous, replacementPath: path, checkpointId };
    } finally {
      if (replacement) {
        await runGit(project.rootPath, ['worktree', 'remove', '--', replacement], {
          disableLazyFetch: true,
        }).catch(() => undefined);
      }
      this.inFlight.delete(runId);
    }
  }
}

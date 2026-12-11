import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isPathInsideRoot, runGit, sameFilesystemPath } from '../git/git.js';
import { isolatedGitConfig } from '../git/isolated-worktree.js';
import {
  projectWorktreeRepositories,
  registeredOperationalWorktree,
} from '../git/project-workspace.js';
import { listWorktrees } from '../git/worktrees.js';
import { DAY, type StorageCatalog } from './protection.js';

export class WorktreeRetention {
  private readonly catalog: StorageCatalog;
  private readonly hasWork: () => boolean;

  constructor(catalog: StorageCatalog, hasWork: () => boolean) {
    this.catalog = catalog;
    this.hasWork = hasWork;
  }

  async preview(projectId: string, runId: string) {
    const { db } = this.catalog.handle;
    const project = this.catalog.repos.projects.getById(projectId);
    const row = db
      .prepare(`SELECT a.worktree,a.base_sha,t.status,r.ended_at FROM operational_attempts a
      JOIN runs r ON r.id=a.run_id JOIN tasks t ON t.id=a.task_id WHERE a.project_id=? AND a.run_id=?`)
      .get(projectId, runId);
    const path = typeof row?.worktree === 'string' ? row.worktree : null;
    if (!path || !project || !row || !isPathInsideRoot(join(this.catalog.root, 'worktrees'), path))
      throw new Error('The managed worktree is unavailable.');
    const now = this.catalog.now();
    const cutoff = new Date(
      now.getTime() - this.catalog.policy().protectReviewDays * DAY,
    ).toISOString();
    const reasons = new Set<string>();
    const add = (condition: unknown, reason: string) => {
      if (condition) reasons.add(reason);
    };
    add(this.hasWork(), 'active_sessions');
    add(row.status !== 'completed_verified' && row.status !== 'cancelled', 'active_task');
    const ended = Date.parse(String(row.ended_at));
    add(
      !Number.isFinite(ended) ||
        now.getTime() - ended < this.catalog.policy().archiveAfterDays * DAY,
      'too_recent',
    );
    add(
      db
        .prepare(`SELECT 1 FROM operational_attempts a JOIN runs r ON r.id=a.run_id
      LEFT JOIN operational_queue q ON q.run_id=a.run_id
      LEFT JOIN tasks t ON t.id=a.task_id
      WHERE a.worktree=? AND (a.checkpoint_id IS NOT NULL OR q.state='waiting'
        OR r.status IN ('starting','running','reconciliation_required') OR t.status NOT IN ('completed_verified','cancelled'))
      UNION ALL SELECT 1 FROM sessions WHERE worktree=? AND ended_at IS NULL
      UNION ALL SELECT 1 FROM workspace_drafts WHERE worktree=?
      UNION ALL SELECT 1 FROM worktree_rewinds WHERE previous_path=? OR replacement_path=?
      UNION ALL SELECT 1 FROM worktree_locks WHERE worktree_path=? LIMIT 1`)
        .get(path, path, path, path, path, path),
      'pending_handoff_or_queue',
    );
    add(
      db
        .prepare(`SELECT 1 FROM verification_runs WHERE project_id=? AND worktree_path=? AND ended_at>=?
      UNION ALL SELECT 1 FROM operational_attempts a JOIN storage_artifacts s ON s.session_id=a.session_id OR s.task_id=a.task_id
      LEFT JOIN artifact_references r ON r.artifact_id=s.id
      WHERE a.worktree=? AND a.project_id=? AND (s.pinned=1 OR
        (r.ref_kind='active_architectural_decision' AND r.released_at IS NULL)) LIMIT 1`)
        .get(projectId, path, cutoff, path, projectId),
      'protected_worktree',
    );
    const journal = db.prepare('SELECT state FROM retained_worktrees WHERE path=?').get(path);
    add(journal?.state === 'pending' || journal?.state === 'needs_review', 'worktree_needs_review');
    add(journal?.state === 'removed', 'worktree_removed');
    let head = '';
    let repository = project.rootPath;
    if (!reasons.size) {
      try {
        const owned = await registeredOperationalWorktree(project, this.catalog.root, path);
        if (!owned?.tree.detached || owned.tree.locked || owned.tree.prunable)
          throw new Error('Worktree identity changed.');
        repository = owned.repository;
        head = (await runGit(path, ['rev-parse', '--verify', 'HEAD'])).stdout.trim();
        const config = await isolatedGitConfig(repository, this.catalog.root);
        const status = await runGit(
          path,
          [...config, 'status', '--porcelain', '--untracked-files=all', '--ignored'],
          { disableLazyFetch: true },
        );
        add(
          head !== row.base_sha || status.truncated || !!status.stdout,
          'worktree_contains_changes',
        );
      } catch {
        reasons.add('worktree_needs_review');
      }
    }
    return {
      name: basename(path),
      reasons: [...reasons],
      digest: createHash('sha256')
        .update(JSON.stringify([projectId, runId, path, head, row.ended_at]))
        .digest('hex'),
      path,
      root: repository,
    };
  }

  async recover() {
    const { db } = this.catalog.handle;
    for (const row of db
      .prepare("SELECT path,project_id FROM retained_worktrees WHERE state='pending'")
      .all()) {
      const path = String(row.path);
      const project = this.catalog.repos.projects.getById(String(row.project_id));
      let state = 'needs_review';
      try {
        const exists = await lstat(path).then(
          () => true,
          (err: NodeJS.ErrnoException) => {
            if (err.code === 'ENOENT') return false;
            throw err;
          },
        );
        if (project && !exists) {
          const repositories = await projectWorktreeRepositories(project, this.catalog.root);
          const registered = await Promise.all(repositories.map((root) => listWorktrees(root)));
          if (
            repositories.length &&
            !registered.flat().some((entry) => sameFilesystemPath(entry.path, path))
          )
            state = 'removed';
        }
      } catch {
        /* Inaccessible paths retain their journal and need review. */
      }
      db.prepare('UPDATE retained_worktrees SET state=? WHERE path=?').run(state, path);
    }
  }

  async remove(projectId: string, runId: string, digest: string, revalidate: () => void) {
    const preview = await this.preview(projectId, runId);
    if (preview.reasons.length || digest !== preview.digest)
      throw new Error('The worktree preview is stale or protected.');
    const { db } = this.catalog.handle;
    const config = await isolatedGitConfig(preview.root, this.catalog.root);
    const checked = await this.preview(projectId, runId);
    if (this.hasWork() || checked.reasons.length || digest !== checked.digest)
      throw new Error('The worktree changed after confirmation.');
    revalidate();
    const updated = db
      .prepare(`INSERT OR IGNORE INTO retained_worktrees VALUES (?,?,'pending',?)`)
      .run(preview.path, projectId, this.catalog.now().toISOString());
    if (!updated.changes) throw new Error('The worktree already has a retirement record.');
    try {
      await runGit(preview.root, [...config, 'worktree', 'remove', '--', preview.path], {
        disableLazyFetch: true,
      });
      db.prepare("UPDATE retained_worktrees SET state='removed' WHERE path=?").run(preview.path);
      return {};
    } catch (error) {
      db.prepare("UPDATE retained_worktrees SET state='needs_review' WHERE path=?").run(
        preview.path,
      );
      throw error;
    }
  }
}

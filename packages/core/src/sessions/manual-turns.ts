import { realpath } from 'node:fs/promises';
import type { ManualTurn, ManualTurnSchema, Project } from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';
import { sameFilesystemPath } from '../git/git.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { redact } from '../raw/redact.js';
import { OperationError } from '../runs/errors.js';

const unavailable = () =>
  new OperationError(
    'MANUAL_TURN_UNAVAILABLE',
    'The interactive turn or its Git revision is unavailable in this project.',
  );
const select = `SELECT t.id,t.session_id AS sessionId,t.task_id AS taskId,s.provider,
 t.summary,t.head_sha AS headSha,t.tree_state_hash AS treeStateHash,t.recorded_at AS recordedAt,
 v.id AS verificationId,v.status AS verificationStatus
 FROM manual_turns t JOIN sessions s ON s.id=t.session_id
 LEFT JOIN verification_runs v ON v.id=(SELECT c.verification_id FROM manual_turn_checks c
 JOIN verification_runs x ON x.id=c.verification_id WHERE c.turn_id=t.id
 ORDER BY x.ended_at DESC,x.id DESC LIMIT 1)`;

export class ManualTurns {
  private readonly repos: Repositories;

  constructor(repos: Repositories) {
    this.repos = repos;
  }

  list(projectId: string, filters: { sessionId?: string; taskId?: string }) {
    return this.repos.productRecords.handle.db
      .prepare(`${select} WHERE t.project_id=?
      AND (? IS NULL OR t.session_id=?) AND (? IS NULL OR t.task_id=?)
      ORDER BY t.recorded_at DESC,t.id DESC LIMIT 100`)
      .all(
        projectId,
        filters.sessionId ?? null,
        filters.sessionId ?? null,
        filters.taskId ?? null,
        filters.taskId ?? null,
      ) as unknown as ManualTurn[];
  }

  get(projectId: string, id: string) {
    const row = this.repos.productRecords.handle.db
      .prepare(`${select} WHERE t.project_id=? AND t.id=?`)
      .get(projectId, id) as unknown as ManualTurn | undefined;
    if (!row) throw unavailable();
    return row;
  }

  async record(project: Project, input: z.output<typeof ManualTurnSchema>, revalidate: () => void) {
    const handle = this.repos.productRecords.handle;
    const scope = () => {
      const session = handle.db
        .prepare(`SELECT s.worktree FROM sessions s JOIN interactive_sessions i ON i.session_id=s.id
        WHERE s.id=? AND s.project_id=? AND s.role='interactive' AND i.started_at IS NOT NULL`)
        .get(input.sessionId, project.id);
      if (
        typeof session?.worktree !== 'string' ||
        !sameFilesystemPath(session.worktree, project.rootPath) ||
        this.repos.tasks.getById(input.taskId)?.projectId !== project.id
      )
        throw unavailable();
    };
    scope();
    const root = await realpath(project.rootPath);
    if (!sameFilesystemPath(root, project.rootPath)) throw unavailable();
    const snapshot = await fixtureTreeSnapshot(root);
    return handle.transaction(() => {
      revalidate();
      scope();
      const id = ulid();
      handle.db
        .prepare('INSERT INTO manual_turns VALUES (?,?,?,?,?,?,?,?)')
        .run(
          id,
          input.sessionId,
          project.id,
          input.taskId,
          redact(input.summary),
          snapshot.headSha,
          snapshot.treeStateHash,
          new Date().toISOString(),
        );
      return this.get(project.id, id);
    });
  }

  async assertTree(project: Project, id: string, taskId?: string) {
    const turn = this.get(project.id, id);
    if (turn.taskId !== taskId) throw unavailable();
    const root = await realpath(project.rootPath);
    if (!sameFilesystemPath(root, project.rootPath)) throw unavailable();
    const current = await fixtureTreeSnapshot(root);
    if (current.headSha !== turn.headSha || current.treeStateHash !== turn.treeStateHash)
      throw new OperationError(
        'MANUAL_TURN_CHANGED',
        'Record a new turn for the current Git tree before verification.',
      );
    return turn;
  }

  linkCheck(turn: ManualTurn, verificationId: string) {
    this.repos.productRecords.handle.db
      .prepare('INSERT INTO manual_turn_checks VALUES (?,?)')
      .run(verificationId, turn.id);
  }
}

import type { VerifyResult, VerifyStatus } from '@hs/protocol';
import { ulid } from 'ulid';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import {
  asNullableString,
  asString,
  type DbRow,
  parseEnumValue,
  parseJsonColumn,
} from './shared.js';

const VERIFY_STATUSES = ['passed', 'failed', 'stale', 'error'] as const;

export interface VerificationRunRecord {
  id: string;
  projectId: string;
  taskId: string | null;
  worktreePath: string;
  headSha: string;
  treeStateHash: string;
  treeStateHashAfter: string;
  status: VerifyStatus;
  result: VerifyResult;
  startedAt: string;
  endedAt: string;
}

export interface InsertVerificationRunInput {
  id?: string;
  projectId: string;
  taskId?: string | null;
  worktreePath: string;
  headSha?: string;
  treeStateHash?: string;
  treeStateHashAfter?: string;
  status?: VerifyStatus;
  result: VerifyResult;
  startedAt?: string;
  endedAt?: string;
}

function mapVerificationRow(row: DbRow): VerificationRunRecord {
  return {
    id: asString(row.id, 'id'),
    projectId: asString(row.project_id, 'project_id'),
    taskId: asNullableString(row.task_id, 'task_id'),
    worktreePath: asString(row.worktree_path, 'worktree_path'),
    headSha: asString(row.head_sha, 'head_sha'),
    treeStateHash: asString(row.tree_state_hash, 'tree_state_hash'),
    treeStateHashAfter: asString(row.tree_state_hash_after, 'tree_state_hash_after'),
    status: parseEnumValue(asString(row.status, 'status'), VERIFY_STATUSES, 'status'),
    result: parseJsonColumn<VerifyResult>(row.result_json, 'result_json'),
    startedAt: asString(row.started_at, 'started_at'),
    endedAt: asString(row.ended_at, 'ended_at'),
  };
}

/** Manages SHA- and tree-hash-bound verification runs (`verification_runs`). */
export class VerificationRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  insert(input: InsertVerificationRunInput): VerificationRunRecord {
    const id = input.id ?? ulid();
    const taskId = input.taskId ?? null;
    const headSha = input.headSha ?? input.result.headSha;
    const treeStateHash = input.treeStateHash ?? input.result.treeStateHash;
    const treeStateHashAfter = input.treeStateHashAfter ?? input.result.treeStateHashAfter;
    const status = parseEnumValue(input.status ?? input.result.status, VERIFY_STATUSES, 'status');
    const startedAt = input.startedAt ?? input.result.startedAt;
    const endedAt = input.endedAt ?? input.result.endedAt;

    this.handle.db
      .prepare(
        `INSERT INTO verification_runs (
           id, project_id, task_id, worktree_path, head_sha,
           tree_state_hash, tree_state_hash_after, status, result_json, started_at, ended_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        taskId,
        input.worktreePath,
        headSha,
        treeStateHash,
        treeStateHashAfter,
        status,
        JSON.stringify(input.result),
        startedAt,
        endedAt,
      );

    return {
      id,
      projectId: input.projectId,
      taskId,
      worktreePath: input.worktreePath,
      headSha,
      treeStateHash,
      treeStateHashAfter,
      status,
      result: input.result,
      startedAt,
      endedAt,
    };
  }

  getById(id: string): VerificationRunRecord | null {
    const row = this.handle.db
      .prepare(
        `SELECT id, project_id, task_id, worktree_path, head_sha,
                tree_state_hash, tree_state_hash_after, status, result_json, started_at, ended_at
         FROM verification_runs
         WHERE id = ?`,
      )
      .get(id) as DbRow | undefined;

    return row ? mapVerificationRow(row) : null;
  }

  getLatestForProject(projectId: string, taskId?: string): VerificationRunRecord | null {
    return this.queryProjectRuns(projectId, taskId, 1)[0] ?? null;
  }

  listByProject(projectId: string, taskId?: string): VerificationRunRecord[] {
    return this.queryProjectRuns(projectId, taskId);
  }

  private queryProjectRuns(
    projectId: string,
    taskId?: string,
    limit?: number,
  ): VerificationRunRecord[] {
    const conditions: string[] = ['project_id = ?'];
    const params: SQLInputValue[] = [projectId];

    if (taskId !== undefined) {
      conditions.push('task_id = ?');
      params.push(taskId);
    }

    const limitClause = limit !== undefined ? 'LIMIT ?' : '';
    if (limit !== undefined) {
      params.push(limit);
    }

    const rows = this.handle.db
      .prepare(
        `SELECT id, project_id, task_id, worktree_path, head_sha,
                tree_state_hash, tree_state_hash_after, status, result_json, started_at, ended_at
         FROM verification_runs
         WHERE ${conditions.join(' AND ')}
         ORDER BY ended_at DESC, rowid DESC
         ${limitClause}`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapVerificationRow);
  }
}

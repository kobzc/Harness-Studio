import { type FileChange, type Task, type TaskClass, TaskClassSchema } from '@hs/protocol';
import { ulid } from 'ulid';
import type { DatabaseHandle } from '../sqlite.js';
import {
  asNullableString,
  asString,
  type DbRow,
  parseJsonColumn,
  resolveTimestamp,
} from './shared.js';

export const TASK_TRANSITION_ACTORS = ['user', 'core'] as const;
export type TaskTransitionActor = (typeof TASK_TRANSITION_ACTORS)[number];

export interface TaskTransitionRecord {
  id: string;
  taskId: string;
  fromStatus: string | null;
  toStatus: string;
  evidenceRef: string | null;
  actor: TaskTransitionActor;
  at: string;
}

export interface CreateTaskInput {
  id?: string;
  projectId: string;
  title: string;
  class?: TaskClass | null;
  status?: string;
  specRef?: string | null;
  baseSha: string;
  baselineChanges?: FileChange[];
  actor?: TaskTransitionActor;
  createdAt?: string;
}

export interface UpdateTaskStatusInput {
  taskId: string;
  toStatus: string;
  actor: TaskTransitionActor;
  evidenceRef?: string | null;
  at?: string;
}

function mapTaskRow(row: DbRow): Task {
  const rawClass = asNullableString(row.class, 'class');
  return {
    id: asString(row.id, 'id'),
    projectId: asString(row.project_id, 'project_id'),
    title: asString(row.title, 'title'),
    class: rawClass !== null ? TaskClassSchema.parse(rawClass) : null,
    status: asString(row.status, 'status'),
    specRef: asNullableString(row.spec_ref, 'spec_ref'),
    baseSha: asString(row.base_sha, 'base_sha'),
    baselineChanges: parseJsonColumn<FileChange[]>(
      row.baseline_changes_json,
      'baseline_changes_json',
    ),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

function mapTransitionRow(row: DbRow): TaskTransitionRecord {
  const actor = asString(row.actor, 'actor');
  if (actor !== 'user' && actor !== 'core') {
    throw new Error(`Invalid task transition actor: ${actor}`);
  }
  return {
    id: asString(row.id, 'id'),
    taskId: asString(row.task_id, 'task_id'),
    fromStatus: asNullableString(row.from_status, 'from_status'),
    toStatus: asString(row.to_status, 'to_status'),
    evidenceRef: asNullableString(row.evidence_ref, 'evidence_ref'),
    actor,
    at: asString(row.at, 'at'),
  };
}

/** Manages tasks (`tasks`) and their auditable status transitions (`task_transitions`). */
export class TasksRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  create(input: CreateTaskInput): Task {
    const id = input.id ?? ulid();
    const taskClass =
      input.class !== undefined && input.class !== null ? TaskClassSchema.parse(input.class) : null;
    const status = input.status ?? 'open';
    const specRef = input.specRef ?? null;
    const baselineChanges = input.baselineChanges ?? [];
    const createdAt = resolveTimestamp(input.createdAt);
    const actor = input.actor ?? 'core';

    return this.handle.transaction(() => {
      this.handle.db
        .prepare(
          `INSERT INTO tasks (
             id, project_id, title, class, status, spec_ref,
             base_sha, baseline_changes_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.title,
          taskClass,
          status,
          specRef,
          input.baseSha,
          JSON.stringify(baselineChanges),
          createdAt,
          createdAt,
        );

      this.handle.db
        .prepare(
          `INSERT INTO task_transitions (id, task_id, from_status, to_status, evidence_ref, actor, at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(ulid(), id, null, status, null, actor, createdAt);

      return {
        id,
        projectId: input.projectId,
        title: input.title,
        class: taskClass,
        status,
        specRef,
        baseSha: input.baseSha,
        baselineChanges,
        createdAt,
        updatedAt: createdAt,
      };
    });
  }

  getById(id: string): Task | null {
    const row = this.handle.db
      .prepare(
        `SELECT id, project_id, title, class, status, spec_ref,
                base_sha, baseline_changes_json, created_at, updated_at
         FROM tasks
         WHERE id = ?`,
      )
      .get(id) as DbRow | undefined;

    return row ? mapTaskRow(row) : null;
  }

  listByProject(projectId: string): Task[] {
    const rows = this.handle.db
      .prepare(
        `SELECT id, project_id, title, class, status, spec_ref,
                base_sha, baseline_changes_json, created_at, updated_at
         FROM tasks
         WHERE project_id = ?
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(projectId) as DbRow[];

    return rows.map(mapTaskRow);
  }

  updateStatus(input: UpdateTaskStatusInput): Task {
    const at = resolveTimestamp(input.at);
    const evidenceRef = input.evidenceRef ?? null;

    return this.handle.transaction(() => {
      const current = this.getById(input.taskId);
      if (!current) {
        throw new Error(`Task not found: ${input.taskId}`);
      }

      this.handle.db
        .prepare(
          `INSERT INTO task_transitions (id, task_id, from_status, to_status, evidence_ref, actor, at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(ulid(), current.id, current.status, input.toStatus, evidenceRef, input.actor, at);

      this.handle.db
        .prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?')
        .run(input.toStatus, at, current.id);

      return {
        ...current,
        status: input.toStatus,
        updatedAt: at,
      };
    });
  }

  listTransitions(taskId: string): TaskTransitionRecord[] {
    const rows = this.handle.db
      .prepare(
        `SELECT id, task_id, from_status, to_status, evidence_ref, actor, at
         FROM task_transitions
         WHERE task_id = ?
         ORDER BY at ASC, rowid ASC`,
      )
      .all(taskId) as DbRow[];

    return rows.map(mapTransitionRow);
  }
}

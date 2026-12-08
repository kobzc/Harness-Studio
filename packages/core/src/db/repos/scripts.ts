import { ulid } from 'ulid';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import {
  asBooleanInt,
  asNullableString,
  asNumber,
  asString,
  type DbRow,
  isPlainObject,
  parseJsonObject,
  resolveTimestamp,
  serializeJsonColumn,
} from './shared.js';

export interface ScriptRunRecord {
  id: string;
  scriptId: string;
  scriptVersion: string;
  projectId: string | null;
  taskId: string | null;
  args: Record<string, unknown>;
  status: string;
  quarantined: boolean;
  wallMs: number;
  rawRef: string | null;
  startedAt: string;
}

export interface RecordScriptRunInput {
  id?: string;
  scriptId: string;
  scriptVersion: string;
  projectId?: string | null;
  taskId?: string | null;
  args: Record<string, unknown>;
  status: string;
  quarantined?: boolean;
  wallMs: number;
  rawRef?: string | null;
  startedAt?: string;
}

function mapScriptRunRow(row: DbRow): ScriptRunRecord {
  return {
    id: asString(row.id, 'id'),
    scriptId: asString(row.script_id, 'script_id'),
    scriptVersion: asString(row.script_version, 'script_version'),
    projectId: asNullableString(row.project_id, 'project_id'),
    taskId: asNullableString(row.task_id, 'task_id'),
    args: parseJsonObject(row.args_json, 'args_json'),
    status: asString(row.status, 'status'),
    quarantined: asBooleanInt(row.quarantined, 'quarantined'),
    wallMs: asNumber(row.wall_ms, 'wall_ms'),
    rawRef: asNullableString(row.raw_ref, 'raw_ref'),
    startedAt: asString(row.started_at, 'started_at'),
  };
}

/** Manages deterministic Script Registry execution logs and quarantine state (`script_runs`). */
export class ScriptsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  recordRun(input: RecordScriptRunInput): ScriptRunRecord {
    if (!Number.isFinite(input.wallMs) || input.wallMs < 0) {
      throw new Error(`Invalid wallMs: ${String(input.wallMs)}`);
    }
    if (!isPlainObject(input.args)) {
      throw new Error('Invalid args_json: expected plain object');
    }
    const id = input.id ?? ulid();
    const projectId = input.projectId ?? null;
    const taskId = input.taskId ?? null;
    const quarantined = input.quarantined ?? input.status === 'quarantined';
    const rawRef = input.rawRef ?? null;
    const startedAt = resolveTimestamp(input.startedAt);

    this.handle.db
      .prepare(
        `INSERT INTO script_runs (
           id, script_id, script_version, project_id, task_id,
           args_json, status, quarantined, wall_ms, raw_ref, started_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.scriptId,
        input.scriptVersion,
        projectId,
        taskId,
        serializeJsonColumn(input.args, 'args_json'),
        input.status,
        quarantined ? 1 : 0,
        input.wallMs,
        rawRef,
        startedAt,
      );

    return {
      id,
      scriptId: input.scriptId,
      scriptVersion: input.scriptVersion,
      projectId,
      taskId,
      args: input.args,
      status: input.status,
      quarantined,
      wallMs: input.wallMs,
      rawRef,
      startedAt,
    };
  }

  listByScript(scriptId: string, limit?: number): ScriptRunRecord[] {
    const params: SQLInputValue[] = [scriptId];
    const limitClause = limit !== undefined ? 'LIMIT ?' : '';
    if (limit !== undefined) {
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error(`Invalid limit: ${String(limit)}`);
      }
      params.push(limit);
    }

    const rows = this.handle.db
      .prepare(
        `SELECT id, script_id, script_version, project_id, task_id,
                args_json, status, quarantined, wall_ms, raw_ref, started_at
         FROM script_runs
         WHERE script_id = ?
         ORDER BY started_at DESC, rowid DESC
         ${limitClause}`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapScriptRunRow);
  }

  listByProject(projectId: string, limit?: number): ScriptRunRecord[] {
    const params: SQLInputValue[] = [projectId];
    const limitClause = limit !== undefined ? 'LIMIT ?' : '';
    if (limit !== undefined) {
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error(`Invalid limit: ${String(limit)}`);
      }
      params.push(limit);
    }

    const rows = this.handle.db
      .prepare(
        `SELECT id, script_id, script_version, project_id, task_id,
                args_json, status, quarantined, wall_ms, raw_ref, started_at
         FROM script_runs
         WHERE project_id = ?
         ORDER BY started_at DESC, rowid DESC
         ${limitClause}`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapScriptRunRow);
  }

  /** Total recorded runs and the instant of the latest one (`null` when none were recorded). */
  countRuns(): { total: number; lastStartedAt: string | null } {
    const row = this.handle.db
      .prepare('SELECT COUNT(*) AS total, MAX(started_at) AS last_started_at FROM script_runs')
      .get() as DbRow;
    return {
      total: asNumber(row.total, 'total'),
      lastStartedAt: asNullableString(row.last_started_at, 'last_started_at'),
    };
  }

  isQuarantined(scriptId: string): boolean {
    const row = this.handle.db
      .prepare('SELECT 1 AS found FROM script_runs WHERE script_id = ? AND quarantined = 1 LIMIT 1')
      .get(scriptId) as { found?: number } | undefined;

    return row?.found === 1;
  }

  listQuarantined(): ScriptRunRecord[] {
    const rows = this.handle.db
      .prepare(
        `SELECT id, script_id, script_version, project_id, task_id,
                args_json, status, quarantined, wall_ms, raw_ref, started_at
         FROM (
           SELECT *,
             ROW_NUMBER() OVER (
               PARTITION BY script_id
               ORDER BY started_at DESC, rowid DESC
             ) AS rn
           FROM script_runs
           WHERE quarantined = 1
         )
         WHERE rn = 1
         ORDER BY started_at DESC, id DESC`,
      )
      .all() as DbRow[];

    return rows.map(mapScriptRunRow);
  }

  clearQuarantine(scriptId: string): number {
    const result = this.handle.db
      .prepare('UPDATE script_runs SET quarantined = 0 WHERE script_id = ? AND quarantined = 1')
      .run(scriptId);

    return Number(result.changes);
  }
}

import {
  EventOriginSchema,
  type HarnessEvent,
  HarnessEventSchema,
  ProviderIdSchema,
} from '@hs/protocol';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import {
  asNullableString,
  asNumber,
  asString,
  type DbRow,
  parseJsonColumn,
  serializeJsonColumn,
} from './shared.js';

export interface ListProjectEventsOptions {
  limit?: number;
  type?: string;
  runId?: string;
  order?: 'asc' | 'desc';
}

export interface ListRecentEventsFilter {
  projectId?: string;
  taskId?: string;
  runId?: string;
  type?: string;
}

function mapEventRow(row: DbRow): HarnessEvent {
  const rawProvider = asNullableString(row.provider, 'provider');
  return {
    eventId: asString(row.event_id, 'event_id'),
    ts: asString(row.ts, 'ts'),
    projectId: asNullableString(row.project_id, 'project_id'),
    taskId: asNullableString(row.task_id, 'task_id'),
    runId: asNullableString(row.run_id, 'run_id'),
    turnId: asNullableString(row.turn_id, 'turn_id'),
    providerId: rawProvider !== null ? ProviderIdSchema.parse(rawProvider) : null,
    origin: EventOriginSchema.parse(asString(row.origin, 'origin')),
    type: asString(row.type, 'type'),
    causationId: asNullableString(row.causation_id, 'causation_id'),
    depth: asNumber(row.depth, 'depth'),
    payload: parseJsonColumn<unknown>(row.payload_json, 'payload_json'),
    rawRef: asNullableString(row.raw_ref, 'raw_ref'),
  };
}

/** Manages validated `HarnessEvent` persistence and queries (`events` table). */
export class EventsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  append<P = unknown>(event: HarnessEvent<P>): HarnessEvent<P> {
    const parsed = HarnessEventSchema.parse(event);
    const payloadJson = serializeJsonColumn(parsed.payload, 'payload_json');

    this.handle.db
      .prepare(
        `INSERT INTO events (
           event_id, ts, project_id, task_id, run_id, turn_id,
           provider, origin, type, causation_id, depth, payload_json, raw_ref
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.eventId,
        parsed.ts,
        parsed.projectId,
        parsed.taskId,
        parsed.runId,
        parsed.turnId,
        parsed.providerId,
        parsed.origin,
        parsed.type,
        parsed.causationId,
        parsed.depth,
        payloadJson,
        parsed.rawRef,
      );

    return {
      ...parsed,
      payload: parsed.payload as P,
    };
  }

  listByProject(projectId: string, opts?: ListProjectEventsOptions): HarnessEvent[] {
    const conditions: string[] = ['project_id = ?'];
    const params: SQLInputValue[] = [projectId];

    if (opts?.type !== undefined) {
      conditions.push('type = ?');
      params.push(opts.type);
    }
    if (opts?.runId !== undefined) {
      conditions.push('run_id = ?');
      params.push(opts.runId);
    }

    const direction = opts?.order === 'desc' ? 'DESC' : 'ASC';
    const limitClause = opts?.limit !== undefined ? 'LIMIT ?' : '';
    if (opts?.limit !== undefined) {
      if (!Number.isInteger(opts.limit) || opts.limit <= 0) {
        throw new Error(`Invalid limit: ${String(opts.limit)}`);
      }
      params.push(opts.limit);
    }

    const rows = this.handle.db
      .prepare(
        `SELECT event_id, ts, project_id, task_id, run_id, turn_id,
                provider, origin, type, causation_id, depth, payload_json, raw_ref
         FROM events
         WHERE ${conditions.join(' AND ')}
         ORDER BY ts ${direction}, rowid ${direction}
         ${limitClause}`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapEventRow);
  }

  /** Cursor by insertion order, independent of the wall clock. A cursor belongs to one run. */
  pageRun(projectId: string, runId: string, limit: number, after?: string) {
    const cursor =
      after === undefined
        ? { seq: 0 }
        : this.handle.db
            .prepare(
              'SELECT rowid AS seq FROM events WHERE project_id = ? AND run_id = ? AND event_id = ?',
            )
            .get(projectId, runId, after);
    if (!cursor || typeof cursor.seq !== 'number') return null;
    const rows = this.handle.db
      .prepare(`SELECT * FROM events
      WHERE project_id = ? AND run_id = ? AND rowid > ? ORDER BY rowid LIMIT ?`)
      .all(projectId, runId, cursor.seq, limit + 1);
    const events = rows.slice(0, limit).map(mapEventRow);
    return { events, nextCursor: rows.length > limit ? (events.at(-1)?.eventId ?? null) : null };
  }

  listByRun(runId: string): HarnessEvent[] {
    const rows = this.handle.db
      .prepare(
        `SELECT event_id, ts, project_id, task_id, run_id, turn_id,
                provider, origin, type, causation_id, depth, payload_json, raw_ref
         FROM events
         WHERE run_id = ?
         ORDER BY ts ASC, rowid ASC`,
      )
      .all(runId) as DbRow[];

    return rows.map(mapEventRow);
  }

  listRecent(limit = 50, filter?: ListRecentEventsFilter): HarnessEvent[] {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`Invalid limit: ${String(limit)}`);
    }
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter?.projectId !== undefined) {
      conditions.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter?.taskId !== undefined) {
      conditions.push('task_id = ?');
      params.push(filter.taskId);
    }
    if (filter?.runId !== undefined) {
      conditions.push('run_id = ?');
      params.push(filter.runId);
    }
    if (filter?.type !== undefined) {
      conditions.push('type = ?');
      params.push(filter.type);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit);

    const rows = this.handle.db
      .prepare(
        `SELECT event_id, ts, project_id, task_id, run_id, turn_id,
                provider, origin, type, causation_id, depth, payload_json, raw_ref
         FROM events
         ${whereClause}
         ORDER BY ts DESC, rowid DESC
         LIMIT ?`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapEventRow);
  }
}

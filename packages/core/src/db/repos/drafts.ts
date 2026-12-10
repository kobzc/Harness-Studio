import { type ProviderId, ProviderIdSchema } from '@hs/protocol';
import { ulid } from 'ulid';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import {
  asNullableString,
  asString,
  type DbRow,
  parseEnumValue,
  resolveTimestamp,
} from './shared.js';

export const DRAFT_ORIGINS = ['gemini_dock', 'prompt_lab', 'user'] as const;
export type DraftOrigin = (typeof DRAFT_ORIGINS)[number];

export const DRAFT_STATUSES = ['new', 'promoted', 'discarded'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export interface DraftRecord {
  id: string;
  projectId: string | null;
  origin: DraftOrigin;
  providerId: ProviderId | null;
  title: string | null;
  body: string;
  status: DraftStatus;
  createdAt: string;
}

export interface CreateDraftInput {
  id?: string;
  projectId?: string | null;
  origin: DraftOrigin;
  providerId?: ProviderId | null;
  title?: string | null;
  body: string;
  status?: DraftStatus;
  createdAt?: string;
}

export interface ListDraftsFilter {
  projectId?: string | null;
  origin?: DraftOrigin;
  status?: DraftStatus;
}

function mapDraftRow(row: DbRow): DraftRecord {
  const rawProvider = asNullableString(row.provider, 'provider');
  return {
    id: asString(row.id, 'id'),
    projectId: asNullableString(row.project_id, 'project_id'),
    origin: parseEnumValue(asString(row.origin, 'origin'), DRAFT_ORIGINS, 'origin'),
    providerId: rawProvider !== null ? ProviderIdSchema.parse(rawProvider) : null,
    title: asNullableString(row.title, 'title'),
    body: asString(row.body, 'body'),
    status: parseEnumValue(asString(row.status, 'status'), DRAFT_STATUSES, 'status'),
    createdAt: asString(row.created_at, 'created_at'),
  };
}

/** Manages prompt drafts inbox (`drafts` table). */
export class DraftsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  create(input: CreateDraftInput): DraftRecord {
    const id = input.id ?? ulid();
    const projectId = input.projectId ?? null;
    const origin = parseEnumValue(input.origin, DRAFT_ORIGINS, 'origin');
    const providerId =
      input.providerId !== undefined && input.providerId !== null
        ? ProviderIdSchema.parse(input.providerId)
        : null;
    const title = input.title ?? null;
    const status = parseEnumValue(input.status ?? 'new', DRAFT_STATUSES, 'status');
    const createdAt = resolveTimestamp(input.createdAt);

    this.handle.db
      .prepare(
        `INSERT INTO drafts (id, project_id, origin, provider, title, body, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, projectId, origin, providerId, title, input.body, status, createdAt);

    return {
      id,
      projectId,
      origin,
      providerId,
      title,
      body: input.body,
      status,
      createdAt,
    };
  }

  getById(id: string): DraftRecord | null {
    const row = this.handle.db
      .prepare(
        'SELECT id, project_id, origin, provider, title, body, status, created_at FROM drafts WHERE id = ?',
      )
      .get(id) as DbRow | undefined;

    return row ? mapDraftRow(row) : null;
  }

  list(filter?: ListDraftsFilter, limit?: number): DraftRecord[] {
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter?.projectId !== undefined) {
      if (filter.projectId === null) {
        conditions.push('project_id IS NULL');
      } else {
        conditions.push('project_id = ?');
        params.push(filter.projectId);
      }
    }
    if (filter?.origin !== undefined) {
      conditions.push('origin = ?');
      params.push(parseEnumValue(filter.origin, DRAFT_ORIGINS, 'origin'));
    }
    if (filter?.status !== undefined) {
      conditions.push('status = ?');
      params.push(parseEnumValue(filter.status, DRAFT_STATUSES, 'status'));
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    if (limit !== undefined) params.push(limit);
    const rows = this.handle.db
      .prepare(
        `SELECT id, project_id, origin, provider, title, body, status, created_at
         FROM drafts
         ${whereClause}
         ORDER BY created_at DESC, rowid DESC
         ${limit === undefined ? '' : 'LIMIT ?'}`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapDraftRow);
  }

  updateStatus(id: string, status: DraftStatus): DraftRecord {
    const parsedStatus = parseEnumValue(status, DRAFT_STATUSES, 'status');
    const result = this.handle.db
      .prepare('UPDATE drafts SET status = ? WHERE id = ?')
      .run(parsedStatus, id);

    if (result.changes === 0) {
      throw new Error(`Draft not found: ${id}`);
    }

    const updated = this.getById(id);
    if (!updated) {
      throw new Error(`Draft not found after update: ${id}`);
    }
    return updated;
  }
}

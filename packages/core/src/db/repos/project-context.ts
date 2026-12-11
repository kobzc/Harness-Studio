import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import type {
  ContextEntry,
  ContextPage,
  ResourceAddSchema,
  ResourceInventory,
  ResourceListSchema,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { redact } from '../../raw/redact.js';
import type { DatabaseHandle } from '../sqlite.js';

type Add = z.output<typeof ResourceAddSchema>;
type Scope = z.output<typeof ResourceListSchema>;
type Row = {
  id: string;
  project_id: string;
  task_id: string | null;
  session_id: string | null;
  kind: ContextEntry['kind'];
  body: string | null;
  archive: Uint8Array | null;
  sha256: string;
  original_bytes: number;
  created_at: string;
};
const day = 86_400_000;
const fields =
  'id, project_id, task_id, session_id, kind, body, sha256, original_bytes, created_at';
const hash = (body: string) => createHash('sha256').update(body).digest('hex');

export class ProjectContextRepo {
  private readonly database: DatabaseHandle;
  private readonly now: () => number;

  constructor(database: DatabaseHandle, now = () => Date.now()) {
    this.database = database;
    this.now = now;
  }

  checkScope({ projectId, taskId, sessionId }: Scope) {
    const { db } = this.database;
    if (
      taskId &&
      !db.prepare('SELECT 1 FROM tasks WHERE project_id = ? AND id = ?').get(projectId, taskId)
    )
      throw new Error('Task does not belong to the project.');
    if (sessionId) {
      const session = db
        .prepare(`SELECT r.task_id FROM sessions s
        LEFT JOIN runs r ON s.run_id = r.id AND r.project_id = s.project_id
        WHERE s.project_id = ? AND s.id = ?`)
        .get(projectId, sessionId);
      if (!session || (taskId && session.task_id !== taskId))
        throw new Error('Session does not belong to the selected scope.');
    }
  }

  add(input: Add): ContextEntry {
    this.checkScope(input);
    const body = redact(input.body);
    const id = ulid();
    const taskId =
      input.taskId ??
      (input.sessionId
        ? (this.database.db
            .prepare(`SELECT r.task_id FROM sessions s
          JOIN runs r ON s.run_id = r.id AND r.project_id = s.project_id
          WHERE s.project_id = ? AND s.id = ?`)
            .get(input.projectId, input.sessionId)?.task_id as string | undefined)
        : undefined) ??
      null;
    const sessionId = input.sessionId ?? null;
    const bytes = Buffer.byteLength(body);
    const createdAt = new Date(this.now()).toISOString();
    if (
      input.supersedes &&
      !this.database.db
        .prepare(`SELECT 1 FROM project_context
      WHERE id = ? AND project_id = ? AND task_id IS ? AND session_id IS ? AND kind = ? AND body IS NOT NULL`)
        .get(input.supersedes, input.projectId, taskId, sessionId, input.kind)
    )
      throw new Error('The previous context revision does not match this scope.');
    this.database.db
      .prepare(`INSERT INTO project_context
      (id, project_id, task_id, session_id, kind, body, sha256, original_bytes, created_at, supersedes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        id,
        input.projectId,
        taskId,
        sessionId,
        input.kind,
        body,
        hash(body),
        bytes,
        createdAt,
        input.supersedes ?? null,
      );
    return {
      id,
      taskId,
      sessionId,
      kind: input.kind,
      body,
      bytes,
      storedBytes: bytes,
      createdAt,
      archived: false,
      superseded: false,
      canArchive: false,
    };
  }

  retention(projectId: string): number {
    return (
      (this.database.db
        .prepare('SELECT archive_after_days FROM project_retention WHERE project_id = ?')
        .get(projectId)?.archive_after_days as number | undefined) ?? 14
    );
  }

  setRetention(projectId: string, days: number) {
    this.database.db
      .prepare(`INSERT INTO project_retention (project_id, archive_after_days) VALUES (?, ?)
      ON CONFLICT(project_id) DO UPDATE SET archive_after_days = excluded.archive_after_days`)
      .run(projectId, days);
  }

  page(scope: Scope): ContextPage {
    this.checkScope(scope);
    const { projectId, taskId, sessionId, before } = scope;
    const { db } = this.database;
    const conditions = ['project_id = ?'];
    const params = [projectId];
    if (taskId) {
      conditions.push('task_id = ?');
      params.push(taskId);
    }
    if (sessionId) {
      conditions.push('session_id = ?');
      params.push(sessionId);
    }
    if (before) {
      conditions.push('id < ?');
      params.push(before);
    }
    const rows = db
      .prepare(`SELECT ${fields}, length(archive) AS archived_bytes,
      EXISTS(SELECT 1 FROM project_context revision WHERE revision.supersedes = entry.id) AS superseded
      FROM project_context entry WHERE ${conditions.join(' AND ')} ORDER BY id DESC LIMIT 21`)
      .all(...params) as unknown as Array<
      Row & { archived_bytes: number | null; superseded: number }
    >;
    const cutoff = this.now() - this.retention(projectId) * day;
    const projected = rows.slice(0, 20).map(
      (row): ContextEntry => ({
        id: row.id,
        taskId: row.task_id,
        sessionId: row.session_id,
        kind: row.kind,
        body: row.body,
        bytes: row.original_bytes,
        storedBytes: row.archived_bytes ?? row.original_bytes,
        createdAt: row.created_at,
        archived: row.archived_bytes !== null,
        superseded: row.superseded === 1,
        canArchive: row.body !== null && this.eligible(row, cutoff),
      }),
    );
    return { rows: projected, before: rows.length > 20 ? (projected.at(-1)?.id ?? null) : null };
  }

  private eligible(row: Row, cutoff: number) {
    if (row.kind !== 'note' || Date.parse(row.created_at) > cutoff || !row.task_id) return false;
    const { db } = this.database;
    return Boolean(
      db
        .prepare(`SELECT 1 FROM tasks t
      WHERE t.project_id = ? AND t.id = ? AND t.status = 'completed_verified'
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.project_id = t.project_id AND r.task_id = t.id
        AND r.status IN ('starting','running','queued','interrupted','waiting_quota','reconciliation_required'))
      AND NOT EXISTS (SELECT 1 FROM operational_attempts a JOIN operational_queue q ON q.run_id = a.run_id
        WHERE a.project_id = t.project_id AND a.task_id = t.id AND q.state != 'continued')
      AND NOT EXISTS (SELECT 1 FROM workspace_drafts d WHERE d.project_id = t.project_id AND d.task_id = t.id)`)
        .get(row.project_id, row.task_id),
    );
  }

  archive(projectId: string, entryId: string, restore: boolean) {
    return this.database.transaction(() => {
      const { db } = this.database;
      const row = db
        .prepare('SELECT * FROM project_context WHERE project_id = ? AND id = ?')
        .get(projectId, entryId) as Row | undefined;
      if (!row) throw new Error('Context entry not found.');
      if (restore && row.archive) {
        const body = gunzipSync(row.archive, { maxOutputLength: 16_000 }).toString('utf8');
        if (hash(body) !== row.sha256 || Buffer.byteLength(body) !== row.original_bytes)
          throw new Error('Archive integrity check failed.');
        db.prepare('UPDATE project_context SET body = ?, archive = NULL WHERE id = ?').run(
          body,
          row.id,
        );
      } else if (!restore && row.body !== null) {
        if (!this.eligible(row, this.now() - this.retention(projectId) * day))
          throw new Error('This context entry is protected or too recent.');
        const archive = gzipSync(row.body);
        db.prepare('UPDATE project_context SET body = NULL, archive = ? WHERE id = ?').run(
          archive,
          row.id,
        );
      }
      return {};
    });
  }

  essential(
    projectId: string,
    taskId: string,
    sessionId: string,
    limit = 8,
  ): Array<{ id: string; kind: string; body: string }> {
    return this.database.db
      .prepare(`WITH RECURSIVE lineage(id) AS (
        SELECT ? UNION SELECT session.parent_session_id FROM sessions session JOIN lineage ON session.id=lineage.id
        WHERE session.project_id=? AND session.parent_session_id IS NOT NULL
      ) SELECT id, kind, body FROM project_context entry
      WHERE project_id = ? AND (task_id IS NULL OR task_id = ?) AND (session_id IS NULL OR session_id IN (SELECT id FROM lineage))
        AND kind IN ('decision', 'dependency', 'evidence') AND body IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM project_context revision WHERE revision.supersedes = entry.id)
      ORDER BY CASE WHEN task_id = ? THEN 0 ELSE 1 END, id DESC LIMIT ?`)
      .all(sessionId, projectId, projectId, taskId, taskId, limit) as Array<{
      id: string;
      kind: string;
      body: string;
    }>;
  }

  async inventory(projectId: string): Promise<ResourceInventory> {
    const { path, db } = this.database;
    const asOf = new Date(this.now()).toISOString();
    const archiveAfterDays = this.retention(projectId);
    const cutoff = this.now() - archiveAfterDays * day;
    const candidates = db
      .prepare(`SELECT * FROM project_context
      WHERE project_id=? AND kind='note' AND body IS NOT NULL AND task_id IS NOT NULL AND created_at<=?
      ORDER BY id LIMIT 101`)
      .all(projectId, new Date(cutoff).toISOString()) as Row[];
    const preview = {
      eligible: 0,
      originalBytes: 0,
      archivedBytes: 0,
      limited: candidates.length > 100,
    };
    for (const candidate of candidates.slice(0, 100)) {
      if (candidate.body === null || !this.eligible(candidate, cutoff)) continue;
      preview.eligible++;
      preview.originalBytes += candidate.original_bytes;
      preview.archivedBytes += gzipSync(candidate.body).length;
    }
    const row = db
      .prepare(`SELECT
      COALESCE(SUM(CASE WHEN body IS NOT NULL THEN original_bytes ELSE 0 END),0) AS live,
      COALESCE(SUM(length(archive)),0) AS archived FROM project_context WHERE project_id = ?`)
      .get(projectId);
    const size = (file: string) =>
      path === ':memory:'
        ? Promise.resolve(0)
        : stat(file)
            .then((x) => x.size)
            .catch((err) => {
              if (err?.code === 'ENOENT') return 0;
              throw err;
            });
    const [databaseBytes, walBytes] = await Promise.all([size(path), size(`${path}-wal`)]);
    const projectContextBytes = Number(row?.live ?? 0);
    const projectArchiveBytes = Number(row?.archived ?? 0);
    const alert = (total: number, warning: number, critical: number) =>
      total >= critical ? 'critical' : total >= warning ? 'warning' : 'normal';
    return {
      asOf,
      coreRssBytes: process.memoryUsage.rss(),
      databaseBytes,
      walBytes,
      projectContextBytes,
      projectArchiveBytes,
      archiveAfterDays,
      providerCache: 'unknown',
      retentionPreview: preview,
      alerts: {
        database: alert(databaseBytes + walBytes, 1_500_000_000, 3_000_000_000),
        projectContext: alert(
          projectContextBytes + projectArchiveBytes,
          500_000_000,
          1_000_000_000,
        ),
      },
    };
  }
}

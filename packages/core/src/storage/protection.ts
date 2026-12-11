import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  type RetentionAction,
  type StorageArtifact,
  type StorageClass,
  type StoragePolicy,
  StoragePolicySchema,
  type StorageReceipt,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { Repositories } from '../db/repos/index.js';
import { redact } from '../raw/redact.js';
import { archivePath, digest, fileWithin, readArtifact, relativeFile } from './files.js';

export const DAY = 86_400_000;
export const DEFAULT_STORAGE_POLICY: StoragePolicy = {
  archiveAfterDays: 14,
  expireAfterDays: 90,
  protectReviewDays: 14,
  globalWarningBytes: 1_500_000_000,
  globalCriticalBytes: 3_000_000_000,
  projectWarningBytes: 500_000_000,
  projectCriticalBytes: 1_000_000_000,
  segmentBytes: 25_000_000,
  recordingBytes: 100_000_000,
  automaticArchive: false,
  allowExpiry: false,
};
export type MutableStorageClass = Extract<
  StorageClass,
  | 'raw_ndjson_stream'
  | 'verification_and_script_logs'
  | 'handoff_and_checkpoint_blobs'
  | 'rebuildable_cache'
  | 'rebuildable_index'
>;
export interface ArtifactRow {
  id: string;
  rel_path: string;
  class: MutableStorageClass;
  project_id: string | null;
  task_id: string | null;
  session_id: string | null;
  sha256: string;
  original_bytes: number;
  archive_sha256: string | null;
  archive_bytes: number | null;
  state: StorageArtifact['state'];
  pinned: number;
  created_at: string;
  archived_at: string | null;
}
export type RefKind =
  | 'active_task'
  | 'pending_handoff_or_queue'
  | 'open_session'
  | 'active_architectural_decision'
  | 'recent_review_or_report'
  | 'pinned_by_user';
export const toArtifact = (row: ArtifactRow): StorageArtifact => ({
  id: row.id,
  name: redact(basename(row.rel_path)),
  class: row.class,
  projectId: row.project_id,
  taskId: row.task_id,
  state: row.state,
  pinned: row.pinned === 1,
  bytes:
    row.state === 'archived'
      ? (row.archive_bytes ?? 0)
      : row.state === 'active'
        ? row.original_bytes
        : 0,
  sha256: row.sha256,
  createdAt: row.created_at,
});

export class StorageCatalog {
  readonly repos: Repositories;
  readonly root: string;
  readonly now: () => Date;

  constructor(repos: Repositories, root: string, now = () => new Date()) {
    this.repos = repos;
    this.root = realpathSync(root);
    this.now = now;
  }

  get handle() {
    return this.repos.productRecords.handle;
  }

  policy() {
    return (
      StoragePolicySchema.safeParse(this.repos.settings.get('storage_policy')).data ??
      DEFAULT_STORAGE_POLICY
    );
  }

  policySet(policy: StoragePolicy) {
    this.repos.settings.set('storage_policy', StoragePolicySchema.parse(policy));
    return this.policy();
  }

  get(id: string) {
    const row = this.handle.db.prepare('SELECT * FROM storage_artifacts WHERE id=?').get(id) as
      | ArtifactRow
      | undefined;
    if (!row) throw new Error('Storage artifact unavailable.');
    return row;
  }

  list(projectId?: string, before?: string) {
    return this.handle.db
      .prepare(`SELECT * FROM storage_artifacts WHERE (project_id=? OR project_id IS NULL OR ? IS NULL)
      AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT 100`)
      .all(
        projectId ?? null,
        projectId ?? null,
        before ?? null,
        before ?? null,
      ) as unknown as ArtifactRow[];
  }

  register(
    path: string,
    kind: MutableStorageClass,
    scope?: {
      projectId?: string | null;
      taskId?: string | null;
      sessionId?: string | null;
      review?: boolean;
    },
  ) {
    const rel = relativeFile(this.root, resolve(path));
    const [folder] = rel.split('/');
    if (
      !['raw', 'cache', 'indexes', 'handoffs'].includes(folder ?? '') ||
      (kind === 'rebuildable_cache' && folder !== 'cache') ||
      (kind === 'rebuildable_index' && folder !== 'indexes')
    )
      throw new Error('Artifact is outside a managed class directory.');
    const existing = this.handle.db
      .prepare('SELECT id FROM storage_artifacts WHERE rel_path=?')
      .get(rel);
    if (typeof existing?.id === 'string') return existing.id;
    const file = readArtifact(fileWithin(this.root, rel));
    const id = ulid();
    const project = scope?.projectId ?? null;
    const task = scope?.taskId ?? null;
    const session = scope?.sessionId ?? null;
    if (
      (task && this.repos.tasks.getById(task)?.projectId !== project) ||
      (session &&
        !this.handle.db
          .prepare('SELECT 1 FROM sessions WHERE project_id=? AND id=?')
          .get(project, session))
    )
      throw new Error('Artifact scope does not own the task or session.');
    return this.handle.transaction(() => {
      this.handle.db
        .prepare(`INSERT INTO storage_artifacts
        (id,rel_path,class,project_id,task_id,session_id,sha256,original_bytes,state,created_at)
        VALUES (?,?,?,?,?,?,?,?,'active',?)`)
        .run(
          id,
          rel,
          kind,
          project,
          task,
          session,
          digest(file),
          file.length,
          this.now().toISOString(),
        );
      if (scope?.review && task) this.protect(id, 'recent_review_or_report', task);
      return id;
    });
  }

  protect(id: string, kind: RefKind, owner: string, until: string | null = null) {
    this.handle.db
      .prepare(`INSERT INTO artifact_references (artifact_id,ref_kind,owner_id,created_at,protect_until)
      VALUES (?,?,?,?,?) ON CONFLICT(artifact_id,ref_kind,owner_id) DO UPDATE SET
      created_at=excluded.created_at,released_at=NULL,protect_until=excluded.protect_until`)
      .run(id, kind, owner, this.now().toISOString(), until);
  }

  release(id: string, kind: RefKind, owner: string) {
    this.handle.db
      .prepare(
        'UPDATE artifact_references SET released_at=? WHERE artifact_id=? AND ref_kind=? AND owner_id=?',
      )
      .run(this.now().toISOString(), id, kind, owner);
  }

  pin(id: string, pinned: boolean) {
    this.handle.transaction(() => {
      this.get(id);
      this.handle.db
        .prepare('UPDATE storage_artifacts SET pinned=? WHERE id=?')
        .run(Number(pinned), id);
      if (pinned) this.protect(id, 'pinned_by_user', 'user');
      else this.release(id, 'pinned_by_user', 'user');
    });
  }

  reasons(row: ArtifactRow, action: RetentionAction, policy = this.policy()): string[] {
    const { db } = this.handle;
    const now = this.now();
    const task = row.task_id ? this.repos.tasks.getById(row.task_id) : null;
    const reasons = new Set<string>();
    const rebuildable = row.class === 'rebuildable_cache' || row.class === 'rebuildable_index';
    if (action === 'restore') return row.state === 'archived' ? [] : ['wrong_state'];
    if (row.state !== (action === 'expire' ? 'archived' : 'active')) reasons.add('wrong_state');
    if (action === 'prune' ? !rebuildable : rebuildable) reasons.add('wrong_class');
    if (row.pinned) reasons.add('pinned_by_user');
    if (row.task_id && (!task || !['completed_verified', 'cancelled'].includes(task.status)))
      reasons.add('active_task');
    if (
      row.task_id &&
      db
        .prepare(`SELECT 1 FROM operational_attempts a
      JOIN runs r ON r.id=a.run_id LEFT JOIN operational_queue q ON q.run_id=a.run_id
      WHERE a.task_id=? AND (r.status IN ('starting','running','interrupted','waiting_quota','reconciliation_required')
        OR q.state='waiting') LIMIT 1`)
        .get(row.task_id)
    )
      reasons.add('pending_handoff_or_queue');
    if (
      row.session_id &&
      db.prepare('SELECT 1 FROM sessions WHERE id=? AND ended_at IS NULL').get(row.session_id)
    )
      reasons.add('open_session');
    for (const ref of db
      .prepare(`SELECT ref_kind,created_at FROM artifact_references WHERE artifact_id=?
      AND released_at IS NULL AND (protect_until IS NULL OR protect_until>?)`)
      .all(row.id, now.toISOString())) {
      if (
        ref.ref_kind === 'recent_review_or_report' &&
        now.getTime() -
          Math.max(
            Date.parse(String(ref.created_at)),
            Date.parse(task?.updatedAt ?? row.created_at),
          ) >=
          policy.protectReviewDays * DAY
      )
        continue;
      reasons.add(String(ref.ref_kind));
    }
    if (
      action === 'archive' &&
      now.getTime() - Date.parse(row.created_at) < policy.archiveAfterDays * DAY
    )
      reasons.add('too_recent');
    if (action === 'expire') {
      if (!policy.allowExpiry) reasons.add('expiry_disabled');
      if (
        !row.archived_at ||
        now.getTime() - Date.parse(row.archived_at) < policy.expireAfterDays * DAY
      )
        reasons.add('too_recent');
    }
    return [...reasons];
  }

  receipt(id: string) {
    return this.handle.db
      .prepare(`SELECT id,artifact_id AS artifactId,kind AS action,state,started_at AS at,detail
      FROM retention_operations WHERE id=?`)
      .get(id) as unknown as StorageReceipt;
  }

  journal() {
    return this.handle.db
      .prepare(`SELECT id,artifact_id AS artifactId,kind AS action,state,started_at AS at,detail
      FROM retention_operations ORDER BY id DESC LIMIT 50`)
      .all() as unknown as StorageReceipt[];
  }

  physicalOwners() {
    const rows = this.handle.db
      .prepare("SELECT * FROM storage_artifacts WHERE state IN ('active','archived')")
      .all() as unknown as ArtifactRow[];
    return rows.flatMap((row) => [
      { path: row.rel_path, class: row.class, project: row.project_id, session: row.session_id },
      ...(row.state === 'archived'
        ? [
            {
              path: archivePath(row.id),
              class: 'archived_bundles' as const,
              project: row.project_id,
              session: row.session_id,
            },
          ]
        : []),
    ]);
  }
}

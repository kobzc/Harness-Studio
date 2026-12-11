import type { Repositories } from '../db/repos/index.js';
import type { NdjsonRecorderOptions } from '../raw/ndjson-recorder.js';
import { auditStorage } from './audit.js';
import { StoragePressure, type StoragePressureSignal } from './pressure.js';
import { type ArtifactRow, DAY, type MutableStorageClass, StorageCatalog } from './protection.js';
import { RetentionEngine } from './retention-engine.js';
import { SqliteMaintenance } from './sqlite-maintenance.js';
import { WorktreeRetention } from './worktree-retention.js';

type Scope = Parameters<StorageCatalog['register']>[2];

export class StorageService {
  readonly catalog: StorageCatalog;
  readonly retention: RetentionEngine;
  readonly maintenance: SqliteMaintenance;
  readonly pressure: StoragePressure;
  readonly worktrees: WorktreeRetention;
  private runningAudit?: ReturnType<typeof auditStorage>;
  private activeWork = 0;
  private archiveCursor: string | null = null;

  constructor(
    repos: Repositories,
    root: string,
    onPressure?: (signal: StoragePressureSignal) => void,
  ) {
    this.catalog = new StorageCatalog(repos, root);
    this.pressure = new StoragePressure(root, onPressure);
    this.retention = new RetentionEngine(this.catalog, undefined, (err) =>
      this.pressure.failure(err),
    );
    this.maintenance = new SqliteMaintenance(this.catalog, undefined, () => this.activeWork > 0);
    this.worktrees = new WorktreeRetention(this.catalog, () => this.activeWork > 0);
  }

  beginWork() {
    this.activeWork++;
    return () => {
      this.activeWork--;
    };
  }

  audit() {
    this.runningAudit ??= auditStorage(this.catalog)
      .then((report) => {
        if (
          report.globalAlert !== 'normal' ||
          report.projects.some(({ alert }) => alert !== 'normal')
        )
          this.pressure.report('budget_threshold');
        return report;
      })
      .finally(() => {
        this.runningAudit = undefined;
      });
    return this.runningAudit;
  }

  recording(kind: MutableStorageClass, scope?: Scope): NdjsonRecorderOptions {
    const { segmentBytes, recordingBytes } = this.catalog.policy();
    return {
      segmentBytes,
      recordingBytes,
      onPressure: (code) => this.pressure.report(code),
      onSegment: (path) => {
        this.catalog.register(path, kind, scope);
      },
    };
  }

  async recover() {
    await this.retention.recover();
    await this.worktrees.recover();
    const { db } = this.catalog.handle;
    db.prepare(
      "UPDATE retention_operations SET state='needs_attention',detail='sqlite_interrupted' WHERE state='pending' AND kind='sqlite_maintenance'",
    ).run();
    const rows = db
      .prepare(`SELECT raw_ref AS path,project_id AS projectId,task_id AS taskId,0 AS review
      FROM script_runs WHERE raw_ref IS NOT NULL
      UNION ALL SELECT json_extract(step.value,'$.rawRef'),v.project_id,v.task_id,1 FROM verification_runs v
        JOIN json_each(v.result_json, '$.steps') step WHERE json_extract(step.value,'$.rawRef') IS NOT NULL
      LIMIT 500`)
      .all();
    for (const row of rows) {
      if (typeof row.path !== 'string' || !row.path) continue;
      try {
        this.catalog.register(row.path, 'verification_and_script_logs', {
          projectId: typeof row.projectId === 'string' ? row.projectId : null,
          taskId: typeof row.taskId === 'string' ? row.taskId : null,
          review: row.review === 1,
        });
      } catch (err) {
        this.pressure.failure(err);
      }
    }
  }

  async autoArchive() {
    const policy = this.catalog.policy();
    if (!policy.automaticArchive || this.retention.pending) return;
    this.pressure.assertWritable();
    const cutoff = new Date(
      this.catalog.now().getTime() - policy.archiveAfterDays * DAY,
    ).toISOString();
    const page = this.catalog.handle.db
      .prepare(`SELECT a.* FROM storage_artifacts a
      WHERE a.state='active' AND a.created_at<=? AND a.pinned=0 AND a.class NOT IN ('rebuildable_cache','rebuildable_index')
      AND (? IS NULL OR a.id>?) AND NOT EXISTS (SELECT 1 FROM retention_operations r
        WHERE r.artifact_id=a.id AND r.state IN ('pending','committed','needs_attention'))
      ORDER BY a.id LIMIT 100`)
      .all(cutoff, this.archiveCursor, this.archiveCursor) as unknown as ArtifactRow[];
    const ids: string[] = [];
    for (const row of page) {
      this.archiveCursor = row.id;
      if (this.catalog.reasons(row, 'archive', policy).length === 0) ids.push(row.id);
      if (ids.length === 5) break;
    }
    if (!ids.length) {
      if (page.length < 100) this.archiveCursor = null;
      return;
    }
    const { digest } = await this.retention.preview('archive', ids);
    await this.retention.execute('archive', ids, digest, () => {
      if (!this.catalog.policy().automaticArchive)
        throw new Error('Automatic archive was disabled.');
    });
  }
}

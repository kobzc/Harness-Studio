import { statfsSync, statSync } from 'node:fs';
import type { SqliteMaintenancePreview } from '@hs/protocol';
import { ulid } from 'ulid';
import type { StorageCatalog } from './protection.js';

const bytes = (path: string) => {
  try {
    return statSync(path).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }
};
const value = (row: Record<string, unknown> | undefined, key: string) => Number(row?.[key] ?? 0);

export class SqliteMaintenance {
  private readonly catalog: StorageCatalog;
  private readonly free: () => number;
  private readonly hasWork: () => boolean;
  constructor(
    catalog: StorageCatalog,
    free = () => {
      const fs = statfsSync(catalog.root);
      return fs.bavail * fs.bsize;
    },
    hasWork = () => false,
  ) {
    this.catalog = catalog;
    this.free = free;
    this.hasWork = hasWork;
  }

  preview(): SqliteMaintenancePreview {
    const { handle } = this.catalog;
    const db = handle.db;
    const databaseBytes = bytes(handle.path);
    const walBytes = bytes(`${handle.path}-wal`);
    const requiredBytes = Math.ceil((databaseBytes + walBytes) * 2.2);
    let freeBytes: number | null;
    try {
      freeBytes = this.free();
    } catch {
      freeBytes = null;
    }
    const active =
      this.hasWork() ||
      Boolean(
        db
          .prepare(`SELECT 1 FROM sessions WHERE ended_at IS NULL
      UNION ALL SELECT 1 FROM runs WHERE status IN ('starting','running','queued')
      UNION ALL SELECT 1 FROM script_runs WHERE status IN ('starting','running') LIMIT 1`)
          .get(),
      );
    const blockers: string[] = [];
    if (active) blockers.push('active_sessions');
    if (freeBytes === null) blockers.push('free_space_unknown');
    else if (freeBytes < requiredBytes) blockers.push('insufficient_space');
    return {
      freeBytes,
      requiredBytes,
      recoverableBytes:
        value(db.prepare('PRAGMA freelist_count').get(), 'freelist_count') *
        value(db.prepare('PRAGMA page_size').get(), 'page_size'),
      databaseBytes,
      walBytes,
      active,
      blockers,
      incremental: value(db.prepare('PRAGMA auto_vacuum').get(), 'auto_vacuum') === 2,
    };
  }

  execute(mode: 'incremental' | 'full') {
    const before = this.preview();
    if (mode === 'full' && before.blockers.length) return { preview: before, receipt: null };
    const { db } = this.catalog.handle;
    const id = ulid();
    db.prepare(
      "INSERT INTO retention_operations VALUES (?,'sqlite_maintenance',NULL,'pending',?,NULL,?)",
    ).run(id, this.catalog.now().toISOString(), mode);
    try {
      if (mode === 'full') {
        const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
        if (value(checkpoint, 'busy') > 0) throw new Error('checkpoint_busy');
        if (!before.incremental) db.exec('PRAGMA auto_vacuum = INCREMENTAL');
        db.exec('VACUUM');
      } else {
        db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
        if (before.incremental) db.exec('PRAGMA incremental_vacuum(200)');
      }
      const after = this.preview();
      const released =
        before.databaseBytes + before.walBytes - after.databaseBytes - after.walBytes;
      db.prepare(
        "UPDATE retention_operations SET state='done',finished_at=?,detail=? WHERE id=?",
      ).run(
        this.catalog.now().toISOString(),
        JSON.stringify({ mode, releasedBytes: released }),
        id,
      );
      return { preview: after, receipt: this.catalog.receipt(id) };
    } catch {
      db.prepare(
        "UPDATE retention_operations SET state='needs_attention',finished_at=?,detail=? WHERE id=?",
      ).run(this.catalog.now().toISOString(), 'sqlite_maintenance_failed', id);
      return { preview: this.preview(), receipt: this.catalog.receipt(id) };
    }
  }
}

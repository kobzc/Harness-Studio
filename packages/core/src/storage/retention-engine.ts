import {
  closeSync,
  fsyncSync,
  linkSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { promisify } from 'node:util';
import { gunzipSync, gzip } from 'node:zlib';
import type { RetentionAction, RetentionPreview, StorageReceipt } from '@hs/protocol';
import { ulid } from 'ulid';
import {
  archivePath,
  digest,
  existing,
  fileWithin,
  inspectFile,
  MAX_ARTIFACT_BYTES,
  readArtifact,
  stagedPath,
} from './files.js';
import { type ArtifactRow, type StorageCatalog, toArtifact } from './protection.js';

const compress = promisify(gzip);
const hashChecked = (file: string, hash: string | null) => {
  const data = readArtifact(file);
  if (digest(data) !== hash) throw new Error('Artifact integrity check failed.');
  return data;
};
const writeStage = (file: string, data: Buffer) => {
  const fd = openSync(file, 'wx', 0o600);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};
const unlinkIfPresent = (file: string) => {
  try {
    unlinkSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
};

export class RetentionEngine {
  readonly catalog: StorageCatalog;
  private busy = false;
  private generation = 0;
  private previews = new Map<
    string,
    {
      expiresAt: number;
      eligible: string[];
      action: RetentionAction;
      items: RetentionPreview['items'];
    }
  >();
  private readonly stageBoundary?: () => void;
  private readonly onError?: (err: unknown) => void;
  constructor(
    catalog: StorageCatalog,
    stageBoundary?: () => void,
    onError?: (err: unknown) => void,
  ) {
    this.catalog = catalog;
    this.stageBoundary = stageBoundary;
    this.onError = onError;
  }

  get pending() {
    return this.busy;
  }

  async preview(action: RetentionAction, ids: string[]): Promise<RetentionPreview> {
    const now = this.catalog.now().getTime();
    for (const [key, value] of this.previews) if (value.expiresAt <= now) this.previews.delete(key);
    const rows = ids.length
      ? [...new Set(ids)].map((id) => this.catalog.get(id))
      : this.catalog.list();
    const items = rows.map((row) => ({
      ...toArtifact(row),
      reasons: this.catalog.reasons(row, action),
    }));
    let beforeBytes = 0;
    let estimatedAfterBytes: number | null = 0;
    for (const item of items.filter(({ reasons }) => reasons.length === 0)) {
      beforeBytes += item.bytes;
      if (estimatedAfterBytes === null) continue;
      if (action === 'restore') estimatedAfterBytes += this.catalog.get(item.id).original_bytes;
      if (action === 'archive' && beforeBytes > 20_000_000) estimatedAfterBytes = null;
      if (action === 'archive' && estimatedAfterBytes !== null) {
        try {
          const row = this.catalog.get(item.id);
          estimatedAfterBytes += (
            await compress(hashChecked(fileWithin(this.catalog.root, row.rel_path), row.sha256))
          ).length;
        } catch {
          estimatedAfterBytes = null;
        }
      }
    }
    const token = digest(JSON.stringify([++this.generation, now, action, items]));
    if (this.previews.size >= 24) this.previews.delete(this.previews.keys().next().value ?? '');
    this.previews.set(token, {
      expiresAt: now + 300_000,
      eligible: items.filter(({ reasons }) => !reasons.length).map(({ id }) => id),
      action,
      items,
    });
    return { action, items, beforeBytes, estimatedAfterBytes, digest: token };
  }

  describe(action: RetentionAction, ids: string[], proof: string) {
    const lease = this.previews.get(proof);
    const selected = [...new Set(ids)];
    if (
      !lease ||
      lease.action !== action ||
      lease.expiresAt <= this.catalog.now().getTime() ||
      !selected.length ||
      selected.some((id) => !lease.eligible.includes(id))
    )
      throw new Error('Retention preview expired or does not cover this selection.');
    return lease.items.filter(({ id }) => selected.includes(id));
  }

  async execute(
    action: RetentionAction,
    ids: string[],
    proof: string,
    approved: () => void,
  ): Promise<StorageReceipt[]> {
    const selected = this.describe(action, ids, proof).map(({ id }) => id);
    approved();
    if (this.busy) throw new Error('Storage maintenance is already running.');
    this.previews.delete(proof);
    this.busy = true;
    try {
      const receipts: StorageReceipt[] = [];
      for (const id of selected) {
        approved();
        receipts.push(await this.apply(action, id, approved));
      }
      return receipts;
    } finally {
      this.busy = false;
    }
  }

  private finish(id: string, state: StorageReceipt['state'], detail: string | null = null) {
    this.catalog.handle.db
      .prepare('UPDATE retention_operations SET state=?,finished_at=?,detail=? WHERE id=?')
      .run(state, this.catalog.now().toISOString(), detail, id);
  }

  private async apply(action: RetentionAction, artifactId: string, approved: () => void) {
    const { handle, root } = this.catalog;
    const id = ulid();
    const row = this.catalog.get(artifactId);
    const start = this.catalog.now().toISOString();
    const reasons = this.catalog.reasons(row, action);
    const existingOperation = handle.db
      .prepare(`SELECT 1 FROM retention_operations WHERE artifact_id=?
      AND state IN ('pending','committed','needs_attention')`)
      .get(artifactId);
    if (existingOperation) throw new Error('Resolve the existing recovery journal entry first.');
    const initial = reasons.length ? 'skipped_now_protected' : 'pending';
    handle.db
      .prepare('INSERT INTO retention_operations VALUES (?,?,?,?,?,?,?)')
      .run(
        id,
        action,
        artifactId,
        initial,
        start,
        reasons.length ? start : null,
        reasons.join(',') || null,
      );
    if (reasons.length) return this.catalog.receipt(id);
    const stage = fileWithin(root, stagedPath(id), true);
    const archived = fileWithin(root, archivePath(row.id), true);
    let committed = false;
    try {
      let archiveDigest: string | null = null;
      let archiveBytes: number | null = null;
      if (action === 'archive') {
        const zipped = await compress(hashChecked(fileWithin(root, row.rel_path), row.sha256));
        if (zipped.length > MAX_ARTIFACT_BYTES)
          throw new Error('Archive exceeds the storage limit.');
        writeStage(stage, zipped);
        archiveDigest = digest(zipped);
        archiveBytes = zipped.length;
      } else if (action === 'restore') {
        const original = gunzipSync(hashChecked(archived, row.archive_sha256), {
          maxOutputLength: MAX_ARTIFACT_BYTES,
        });
        if (digest(original) !== row.sha256) throw new Error('Restored content differs.');
        writeStage(stage, original);
      }
      this.stageBoundary?.();
      approved();
      handle.transaction(() => {
        const current = this.catalog.get(artifactId);
        const blocked = this.catalog.reasons(current, action);
        if (blocked.length) {
          this.finish(id, 'skipped_now_protected', blocked.join(','));
          return;
        }
        if (action === 'archive') {
          hashChecked(fileWithin(root, row.rel_path), row.sha256);
          // Keep the staged link until SQLite commits. On restart it proves which final file belongs to this operation.
          linkSync(stage, archived);
          handle.db
            .prepare(
              "UPDATE storage_artifacts SET state='archived',archive_sha256=?,archive_bytes=?,archived_at=? WHERE id=?",
            )
            .run(archiveDigest, archiveBytes, start, row.id);
        } else if (action === 'restore') {
          const original = fileWithin(root, row.rel_path, true);
          if (existing(root, row.rel_path)) hashChecked(original, row.sha256);
          else linkSync(stage, original);
          handle.db.prepare("UPDATE storage_artifacts SET state='active' WHERE id=?").run(row.id);
        } else {
          const from = action === 'expire' ? archived : fileWithin(root, row.rel_path);
          hashChecked(from, action === 'expire' ? row.archive_sha256 : row.sha256);
          if (existing(root, stagedPath(id))) throw new Error('Storage staging path is occupied.');
          renameSync(from, stage);
          handle.db
            .prepare('UPDATE storage_artifacts SET state=? WHERE id=?')
            .run(action === 'expire' ? 'expired_pointer' : 'deleted', row.id);
        }
        this.finish(id, 'committed');
      });
      committed = this.catalog.receipt(id).state === 'committed';
      if (committed) await this.cleanup(id, action, this.catalog.get(artifactId));
      else unlinkIfPresent(stage);
    } catch (err) {
      this.onError?.(err);
      // The journal and staged bytes are intentionally preserved for startup recovery.
      if (committed) this.finish(id, 'needs_attention', 'cleanup_retry');
      else if (!this.stageBoundary) {
        try {
          this.rollback(id, action, row);
        } catch {
          this.finish(id, 'needs_attention', 'rollback_integrity');
        }
      }
      if (this.stageBoundary) throw err;
    }
    return this.catalog.receipt(id);
  }

  private rollback(id: string, action: RetentionAction, row: ArtifactRow) {
    const { root } = this.catalog;
    const stage = existing(root, stagedPath(id));
    if (stage) {
      if (action === 'prune' || action === 'expire') {
        const rel = action === 'expire' ? archivePath(row.id) : row.rel_path;
        hashChecked(stage, action === 'expire' ? row.archive_sha256 : row.sha256);
        linkSync(stage, fileWithin(root, rel, true));
      } else {
        const rel = action === 'archive' ? archivePath(row.id) : row.rel_path;
        const target = existing(root, rel);
        if (target && digest(readArtifact(target)) === digest(readArtifact(stage))) {
          // An existing original during a restore can be independent of the staged link.
          const { ino: fromIno, dev: fromDev } = requireFileIdentity(stage);
          const { ino, dev } = requireFileIdentity(target);
          if (fromIno !== 0n && fromIno === ino && fromDev === dev) unlinkIfPresent(target);
        }
      }
      unlinkIfPresent(stage);
    }
    this.finish(id, 'rolled_back');
  }

  private async cleanup(id: string, action: RetentionAction, row: ArtifactRow) {
    const { root } = this.catalog;
    const remove = (rel: string, hash: string | null) => {
      const file = existing(root, rel);
      if (file) {
        hashChecked(file, hash);
        unlinkIfPresent(file);
      }
    };
    for (let attempt = 0; ; attempt++) {
      try {
        if (action === 'archive') {
          hashChecked(fileWithin(root, archivePath(row.id)), row.archive_sha256);
          if (!this.catalog.reasons({ ...row, state: 'active' }, 'archive').length)
            remove(row.rel_path, row.sha256);
        } else if (action === 'restore') {
          hashChecked(fileWithin(root, row.rel_path), row.sha256);
          remove(archivePath(row.id), row.archive_sha256);
        }
        const stage = existing(root, stagedPath(id));
        if (stage) unlinkIfPresent(stage);
        this.finish(id, 'done');
        return;
      } catch (err) {
        if (
          attempt === 2 ||
          !['EBUSY', 'EPERM'].includes((err as NodeJS.ErrnoException).code ?? '')
        )
          throw err;
        await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
      }
    }
  }

  async recover() {
    const rows = this.catalog.handle.db
      .prepare(`SELECT id,kind,artifact_id,state,detail FROM retention_operations
      WHERE artifact_id IS NOT NULL AND state IN ('pending','committed','needs_attention') ORDER BY id`)
      .all();
    for (const operation of rows) {
      const id = String(operation.id);
      const action = operation.kind as RetentionAction;
      const row = this.catalog.get(String(operation.artifact_id));
      const committed = operation.state === 'committed' || operation.detail === 'cleanup_retry';
      try {
        if (committed) await this.cleanup(id, action, row);
        else this.rollback(id, action, row);
      } catch {
        this.finish(id, 'needs_attention', committed ? 'cleanup_retry' : 'rollback_integrity');
      }
    }
  }
}

function requireFileIdentity(file: string) {
  const identity = inspectFile(file);
  if (!identity) throw new Error('Storage journal file changed.');
  return identity;
}

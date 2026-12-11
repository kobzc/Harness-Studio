import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import { auditStorage } from './audit.js';
import { archivePath, stagedPath } from './files.js';
import { DAY, DEFAULT_STORAGE_POLICY, StorageCatalog } from './protection.js';
import { RetentionEngine } from './retention-engine.js';
import { SqliteMaintenance } from './sqlite-maintenance.js';

let root: string;
let db: DatabaseHandle;
let catalog: StorageCatalog;
let engine: RetentionEngine;
let date: number;
const at = (days: number) => {
  date += DAY * days;
};
const path = (name: string) => join(root, name);
function write(file: string, value = 'scoped fixture contents') {
  writeFileSync(path(file), value);
  return path(file);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hs-storage-tests-'));
  mkdirSync(path('raw'));
  mkdirSync(path('cache'));
  mkdirSync(path('indexes'));
  db = openDatabase(path('harness.db'));
  migrate(db);
  date = Date.now();
  catalog = new StorageCatalog(createRepositories(db), root, () => new Date(date));
  engine = new RetentionEngine(catalog);
});
afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe('storage audit and retention', () => {
  it('reconciles regular file bytes exactly across owners, aliases, SQLite and unindexed files', async () => {
    const a = catalog.repos.projects.add({ rootPath: path('proj-a') });
    const b = catalog.repos.projects.add({ rootPath: path('proj-b') });
    const s = catalog.repos.sessions.create({
      projectId: a.id,
      provider: 'codex',
      role: 'implementation',
      requestedModel: 'fixture',
    });
    const first = write('raw/a.ndjson', 'project-a');
    catalog.register(first, 'raw_ndjson_stream', { projectId: a.id, sessionId: s.id });
    catalog.register(write('raw/b.ndjson', 'project b'), 'verification_and_script_logs', {
      projectId: b.id,
    });
    const id = catalog.register(write('raw/shared.ndjson', 'shared'), 'raw_ndjson_stream');
    catalog.protect(id, 'open_session', 'reference-a');
    catalog.protect(id, 'open_session', 'reference-b');
    linkSync(first, path('hardlink-copy'));
    write('orphan', 'orphan!');
    catalog.policySet({ ...DEFAULT_STORAGE_POLICY, globalWarningBytes: 1, globalCriticalBytes: 2 });
    const report = await auditStorage(catalog);
    const disk =
      statSync(path('harness.db')).size +
      statSync(path('harness.db-wal')).size +
      statSync(path('harness.db-shm')).size;
    expect(report.physicalTotalBytes).toBe(disk + 9 + 9 + 6 + 7);
    expect(report.projects.reduce((sum, p) => sum + p.bytes, 0) + report.sharedGlobalBytes).toBe(
      report.physicalTotalBytes,
    );
    expect(Object.values(report.categories).reduce((sum, n) => sum + n, 0)).toBe(
      report.physicalTotalBytes,
    );
    expect(report.unindexedBytes).toBe(7);
    expect(report.sessions).toContainEqual({ sessionId: s.id, bytes: 9 });
    expect(report.globalAlert).toBe('critical');
    expect(readFileSync(path('orphan'), 'utf8')).toBe('orphan!');
  });

  it('derives task, handoff, session and explicit reasons and protects recent reviews and pinned evidence', async () => {
    const project = catalog.repos.projects.add({ rootPath: path('project') });
    const task = catalog.repos.tasks.create({
      projectId: project.id,
      title: 'Retention QA',
      baseSha: 'UNBORN',
    });
    const session = catalog.repos.sessions.create({
      projectId: project.id,
      provider: 'codex',
      role: 'review',
      requestedModel: 'fixture',
    });
    const id = catalog.register(write('raw/review.ndjson'), 'verification_and_script_logs', {
      projectId: project.id,
      taskId: task.id,
      sessionId: session.id,
      review: true,
    });
    catalog.protect(id, 'pending_handoff_or_queue', 'capsule');
    catalog.protect(id, 'active_architectural_decision', 'adr-fixture');
    catalog.pin(id, true);
    const preview = await engine.preview('archive', [id]);
    expect(preview.items[0]?.reasons).toEqual(
      expect.arrayContaining([
        'open_session',
        'active_task',
        'pending_handoff_or_queue',
        'active_architectural_decision',
        'recent_review_or_report',
        'pinned_by_user',
      ]),
    );
    expect(catalog.journal()).toEqual([]);
    db.db.prepare("UPDATE tasks SET status='completed_verified' WHERE id=?").run(task.id);
    at(30);
    expect(catalog.reasons(catalog.get(id), 'archive')).toContain('active_architectural_decision');
    expect(readFileSync(path('raw/review.ndjson'), 'utf8')).toBe('scoped fixture contents');
  });

  it('skips an item pinned between staging and SQLite commit', async () => {
    const id = catalog.register(write('raw/change.ndjson'), 'raw_ndjson_stream');
    at(16);
    const changed = new RetentionEngine(catalog, () => catalog.pin(id, true));
    const preview = await changed.preview('archive', [id]);
    const [receipt] = await changed.execute('archive', [id], preview.digest, () => undefined);
    expect(receipt?.state).toBe('skipped_now_protected');
    expect(catalog.get(id).state).toBe('active');
    expect(readFileSync(path('raw/change.ndjson'), 'utf8')).toBe('scoped fixture contents');
  });

  it('restores exact bytes and only expires an opted-in archive, preserving its evidence pointer', async () => {
    const file = write('raw/history.ndjson', 'a\r\nb\n');
    const id = catalog.register(file, 'raw_ndjson_stream');
    const sha = catalog.get(id).sha256;
    at(16);
    const apply = async (action: 'archive' | 'restore' | 'expire') => {
      const preview = await engine.preview(action, [id]);
      return (await engine.execute(action, [id], preview.digest, () => undefined))[0];
    };
    expect((await apply('archive'))?.state).toBe('done');
    expect(() => statSync(file)).toThrow();
    expect((await apply('restore'))?.state).toBe('done');
    expect(readFileSync(file)).toEqual(Buffer.from('a\r\nb\n'));
    expect((await apply('archive'))?.state).toBe('done');
    at(91);
    expect((await engine.preview('expire', [id])).items[0]?.reasons).toContain('expiry_disabled');
    catalog.policySet({ ...DEFAULT_STORAGE_POLICY, allowExpiry: true });
    expect((await apply('expire'))?.state).toBe('done');
    expect(() => statSync(path(archivePath(id)))).toThrow();
    expect(catalog.get(id)).toMatchObject({ sha256: sha, state: 'expired_pointer' });
  });

  it('rolls an interrupted archive back at startup, keeping original and journal', async () => {
    const file = write('raw/interrupted.ndjson');
    const id = catalog.register(file, 'raw_ndjson_stream');
    at(16);
    const crash = new RetentionEngine(catalog, () => {
      throw new Error('fixture crash after temporary write');
    });
    const preview = await crash.preview('archive', [id]);
    await expect(crash.execute('archive', [id], preview.digest, () => undefined)).rejects.toThrow(
      'fixture crash',
    );
    const op = catalog.journal()[0];
    expect(op?.state).toBe('pending');
    expect(statSync(path(stagedPath(op?.id ?? ''))).size).toBeGreaterThan(0);
    await engine.recover();
    expect(catalog.journal()[0]?.state).toBe('rolled_back');
    expect(() => statSync(path(stagedPath(op?.id ?? '')))).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('scoped fixture contents');
  });

  it('prunes only managed rebuildable artifacts and blocks full VACUUM without the required space', async () => {
    const cache = write('cache/snapshot.json');
    const id = catalog.register(cache, 'rebuildable_cache');
    const raw = write('raw/history.ndjson');
    const evidence = catalog.register(raw, 'raw_ndjson_stream');
    const preview = await engine.preview('prune', [id, evidence]);
    expect(preview.items.find((item) => item.id === evidence)?.reasons).toContain('wrong_class');
    await expect(
      engine.execute('prune', [evidence], preview.digest, () => undefined),
    ).rejects.toThrow();
    expect((await engine.execute('prune', [id], preview.digest, () => undefined))[0]?.state).toBe(
      'done',
    );
    expect(() => statSync(cache)).toThrow();
    expect(readFileSync(raw, 'utf8')).toBe('scoped fixture contents');
    const blocked = new SqliteMaintenance(catalog, () => 1);
    expect(blocked.preview().incremental).toBe(true);
    expect(blocked.execute('full')).toMatchObject({
      receipt: null,
      preview: { blockers: ['insufficient_space'] },
    });
    expect(db.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    const permitted = new SqliteMaintenance(catalog, () => 10_000_000_000);
    expect(permitted.execute('incremental').receipt?.state).toBe('done');
    expect(permitted.execute('full').receipt?.state).toBe('done');
    expect(db.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  });
});

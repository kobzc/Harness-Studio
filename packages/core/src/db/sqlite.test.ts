import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  CORE_MIGRATIONS,
  getSchemaVersion,
  MIGRATION_001_SQL,
  MIGRATION_002_SQL,
  MIGRATION_003_SQL,
  MIGRATION_004_SQL,
  MIGRATION_005_SQL,
  MIGRATION_006_SQL,
  MIGRATION_007_SQL,
  MIGRATION_008_SQL,
  MIGRATION_009_SQL,
  MIGRATION_010_SQL,
  MIGRATION_011_SQL,
  MIGRATION_012_SQL,
  MIGRATION_013_SQL,
  MIGRATION_014_SQL,
  MIGRATION_015_SQL,
  MIGRATION_016_SQL,
  migrate,
} from './migrate.js';
import { type DatabaseHandle, openDatabase } from './sqlite.js';

const tempDirs: string[] = [];
const openHandles: DatabaseHandle[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-db-'));
  tempDirs.push(dir);
  return dir;
}

function trackDb(handle: DatabaseHandle): DatabaseHandle {
  openHandles.push(handle);
  return handle;
}

afterEach(() => {
  while (openHandles.length > 0) {
    openHandles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('sqlite + migrations (D.2)', () => {
  test('opens and migrates DB in Windows path with spaces and accents in WAL mode', () => {
    const root = createTempDir();
    const dbPath = join(root, 'RelatÃƒÂ³rios de planejamento', 'aÃƒÂ§ÃƒÂ£o', 'harness.db');

    const handle = trackDb(openDatabase(dbPath));
    expect(existsSync(dbPath)).toBe(true);
    expect(handle.journalMode()).toBe('wal');

    const fkRow = handle.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fkRow.foreign_keys).toBe(1);

    const busyRow = handle.db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    expect(busyRow.timeout).toBe(5000);

    expect(getSchemaVersion(handle)).toBe(0);

    const first = migrate(handle);
    expect(first).toEqual({
      currentVersion: 16,
      appliedVersions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    });
    expect(getSchemaVersion(handle)).toBe(16);

    // Reopen existing DB at accented/spaced path and verify state persisted
    handle.close();
    const reopened = trackDb(openDatabase(dbPath));
    expect(reopened.journalMode()).toBe('wal');
    expect(getSchemaVersion(reopened)).toBe(16);
  });

  test('migration is idempotent and keeps 001_init.sql parity with embedded SQL', () => {
    const fileSql = readFileSync(new URL('./migrations/001_init.sql', import.meta.url), 'utf8');
    expect(MIGRATION_001_SQL.trim()).toBe(fileSql.trim());
    const fileSql002 = readFileSync(
      new URL('./migrations/002_projects_recent.sql', import.meta.url),
      'utf8',
    );
    expect(MIGRATION_002_SQL.trim()).toBe(fileSql002.trim());
    const fileSql003 = readFileSync(
      new URL('./migrations/003_provider_contexts.sql', import.meta.url),
      'utf8',
    );
    expect(MIGRATION_003_SQL.trim()).toBe(fileSql003.trim());
    const fileSql004 = readFileSync(
      new URL('./migrations/004_sessions.sql', import.meta.url),
      'utf8',
    );
    expect(MIGRATION_004_SQL.trim()).toBe(fileSql004.trim());
    expect(MIGRATION_005_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/005_fixture_runs.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_006_SQL.trim()).toBe(
      readFileSync(
        new URL('./migrations/006_operational_attempts.sql', import.meta.url),
        'utf8',
      ).trim(),
    );

    expect(MIGRATION_007_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/007_project_context.sql', import.meta.url), 'utf8').trim(),
    );

    expect(MIGRATION_010_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/010_continuity.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_011_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/011_manual_turns.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_012_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/012_storage.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_013_SQL.trim()).toBe(
      readFileSync(
        new URL('./migrations/013_operational_conversations.sql', import.meta.url),
        'utf8',
      ).trim(),
    );
    expect(MIGRATION_015_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/015_direct_chat.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_016_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/016_direct_activity.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_014_SQL.trim()).toBe(
      readFileSync(
        new URL('./migrations/014_durable_operations.sql', import.meta.url),
        'utf8',
      ).trim(),
    );
    expect(MIGRATION_009_SQL.trim()).toBe(
      readFileSync(new URL('./migrations/009_backlog.sql', import.meta.url), 'utf8').trim(),
    );
    expect(MIGRATION_008_SQL.trim()).toBe(
      readFileSync(
        new URL('./migrations/008_governed_automation.sql', import.meta.url),
        'utf8',
      ).trim(),
    );

    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'idempotent.db')));

    const first = migrate(handle);
    expect(first).toEqual({
      currentVersion: 16,
      appliedVersions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    });

    const beforeRows = handle.db
      .prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; applied_at: string }>;
    expect(beforeRows).toHaveLength(16);

    const second = migrate(handle);
    expect(second).toEqual({ currentVersion: 16, appliedVersions: [] });

    const afterRows = handle.db
      .prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; applied_at: string }>;
    expect(afterRows).toEqual(beforeRows);

    const objects = handle.db
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string; type: string }>;

    const tableNames = objects.filter((o) => o.type === 'table').map((o) => o.name);
    expect(tableNames).toEqual([
      'artifact_references',
      'attestations',
      'billing_attestations',
      'capabilities',
      'contextual_attestations',
      'continuation_consent',
      'delegation_requests',
      'direct_activity',
      'direct_billing_attestations',
      'direct_conversations',
      'direct_turns',
      'drafts',
      'events',
      'fixture_runs',
      'handoffs',
      'interactive_sessions',
      'manual_turn_checks',
      'manual_turns',
      'operational_attempts',
      'operational_model_blocks',
      'operational_queue',
      'price_tables',
      'pricing_snapshots',
      'project_context',
      'project_retention',
      'projects',
      'prompt_lab_entries',
      'provider_catalog_snapshots',
      'provider_context_keys',
      'provider_contexts',
      'provider_identity_binding',
      'quota_snapshots',
      'recommendation_feedback',
      'retained_worktrees',
      'retention_operations',
      'routing_policies',
      'runs',
      'schema_migrations',
      'script_runs',
      'sessions',
      'settings',
      'storage_artifacts',
      'task_plan_steps',
      'task_plans',
      'task_transitions',
      'tasks',
      'token_ledger',
      'verification_runs',
      'workspace_drafts',
      'worktree_locks',
      'worktree_rewinds',
    ]);
    expect(objects.some((o) => o.type === 'index' && o.name === 'quota_latest')).toBe(true);
  });

  test('transaction commits on success, rolls back on error, and supports nested savepoints', () => {
    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'tx.db')));
    migrate(handle);

    expect(() =>
      handle.transaction(() => {
        handle.db
          .prepare('INSERT INTO settings (setting_key, value_json, updated_at) VALUES (?, ?, ?)')
          .run('rolled_back', '"no"', '2026-12-04T00:00:00Z');
        throw new Error('boom');
      }),
    ).toThrow('boom');

    const missing = handle.db
      .prepare('SELECT setting_key FROM settings WHERE setting_key = ?')
      .get('rolled_back');
    expect(missing).toBeUndefined();

    handle.transaction(() => {
      handle.db
        .prepare('INSERT INTO settings (setting_key, value_json, updated_at) VALUES (?, ?, ?)')
        .run('outer', '1', '2026-12-04T00:00:00Z');

      expect(() =>
        handle.transaction(() => {
          handle.db
            .prepare('INSERT INTO settings (setting_key, value_json, updated_at) VALUES (?, ?, ?)')
            .run('inner_fail', '2', '2026-12-04T00:00:00Z');
          throw new Error('inner failure');
        }),
      ).toThrow('inner failure');

      handle.transaction(() => {
        handle.db
          .prepare('INSERT INTO settings (setting_key, value_json, updated_at) VALUES (?, ?, ?)')
          .run('inner_ok', '3', '2026-12-04T00:00:00Z');
      });
    });

    const rows = handle.db
      .prepare('SELECT setting_key FROM settings ORDER BY setting_key ASC')
      .all() as Array<{ setting_key: string }>;
    expect(rows.map((r) => r.setting_key)).toEqual(['inner_ok', 'outer']);
  });

  test('enforces quota_snapshots CHECK constraints for unavailable and not_applicable states', () => {
    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'quota-check.db')));
    migrate(handle);

    const insertSql = `
      INSERT INTO quota_snapshots (
        id, provider, plan, bucket, quota_window, state,
        used_pct, remaining_fraction, resets_at, read_at, reason, source, raw_ref
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const stmt = handle.db.prepare(insertSql);

    // unavailable with used_pct = 0 violates CHECK
    expect(() =>
      stmt.run(
        'q1',
        'codex',
        'codex:plus',
        'codex',
        '5h',
        'unavailable',
        0,
        null,
        null,
        '2026-12-04T10:00:00Z',
        'cli_not_found',
        'probe',
        null,
      ),
    ).toThrow(/CHECK/i);

    // unavailable with remaining_fraction != null violates CHECK
    expect(() =>
      stmt.run(
        'q2',
        'codex',
        'codex:plus',
        'codex',
        '5h',
        'unavailable',
        null,
        0.2,
        null,
        '2026-12-04T10:00:00Z',
        'cli_not_found',
        'probe',
        null,
      ),
    ).toThrow(/CHECK/i);

    // unavailable with reason = null violates CHECK
    expect(() =>
      stmt.run(
        'q3',
        'codex',
        'codex:plus',
        'codex',
        '5h',
        'unavailable',
        null,
        null,
        null,
        '2026-12-04T10:00:00Z',
        null,
        'probe',
        null,
      ),
    ).toThrow(/CHECK/i);

    // unavailable with reason = '' or whitespace violates CHECK
    expect(() =>
      stmt.run(
        'q4',
        'codex',
        'codex:plus',
        'codex',
        '5h',
        'unavailable',
        null,
        null,
        null,
        '2026-12-04T10:00:00Z',
        '',
        'probe',
        null,
      ),
    ).toThrow(/CHECK/i);
    expect(() =>
      stmt.run(
        'q5',
        'codex',
        'codex:plus',
        'codex',
        '5h',
        'unavailable',
        null,
        null,
        null,
        '2026-12-04T10:00:00Z',
        '   ',
        'probe',
        null,
      ),
    ).toThrow(/CHECK/i);

    // not_applicable with numeric value violates CHECK
    expect(() =>
      stmt.run(
        'q6',
        'codex',
        'codex:pro',
        'codex',
        '5h',
        'not_applicable',
        0,
        null,
        null,
        '2026-12-04T10:00:00Z',
        null,
        'plan_table',
        null,
      ),
    ).toThrow(/CHECK/i);

    // valid unavailable & observed rows succeed
    stmt.run(
      'q7',
      'codex',
      'codex:plus',
      'codex',
      '5h',
      'unavailable',
      null,
      null,
      null,
      '2026-12-04T10:00:00Z',
      'cli_not_found',
      'probe',
      null,
    );
    stmt.run(
      'q8',
      'codex',
      'codex:plus',
      'codex',
      '5h',
      'observed',
      42,
      0.58,
      '2026-12-04T15:00:00Z',
      '2026-12-04T10:05:00Z',
      null,
      'appserver',
      'raw/1.ndjson#L1',
    );
  });

  test('enforces token_ledger UNIQUE dedup_key and foreign key constraints', () => {
    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'ledger-unique.db')));
    migrate(handle);

    // Foreign key violation when project does not exist
    expect(() =>
      handle.db
        .prepare(
          `INSERT INTO tasks (id, project_id, title, class, status, spec_ref, base_sha, baseline_changes_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          't1',
          'missing-proj',
          'Title',
          'N1',
          'open',
          null,
          'abc123',
          '[]',
          '2026-12-04T10:00:00Z',
          '2026-12-04T10:00:00Z',
        ),
    ).toThrow(/FOREIGN KEY/i);

    handle.db
      .prepare('INSERT INTO projects (id, root_path, name, created_at) VALUES (?, ?, ?, ?)')
      .run('p1', 'C:\\repo', 'repo', '2026-12-04T10:00:00Z');

    handle.db
      .prepare(
        `INSERT INTO runs (id, project_id, task_id, purpose, provider, runtime_id, cli_version, model_ref_json, permission_profile, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'r1',
        'p1',
        null,
        'dispatch',
        'codex',
        'codex-appserver',
        '0.173.0',
        '{}',
        'read-only',
        'completed',
        '2026-12-04T10:00:00Z',
      );

    const insertLedger = handle.db.prepare(
      `INSERT INTO token_ledger (
        id, run_id, turn_id, native_model_id, is_subagent,
        input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        arithmetic, source_event, raw_ref, dedup_key, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insertLedger.run(
      'tl1',
      'r1',
      'turn-1',
      'gpt-6.1-terra',
      0,
      100,
      20,
      0,
      50,
      10,
      'codex:total_delta@0.173.0',
      'thread/tokenUsage/updated',
      'raw/1.ndjson#L4',
      'sha256:dedup-1',
      '2026-12-04T10:01:00Z',
    );

    expect(() =>
      insertLedger.run(
        'tl2',
        'r1',
        'turn-1',
        'gpt-6.1-terra',
        0,
        100,
        20,
        0,
        50,
        10,
        'codex:total_delta@0.173.0',
        'thread/tokenUsage/updated',
        'raw/1.ndjson#L5',
        'sha256:dedup-1',
        '2026-12-04T10:01:01Z',
      ),
    ).toThrow(/UNIQUE/i);
  });

  test('rolls back failed migration atomically and isolates node:sqlite to sqlite.ts', () => {
    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'rollback-mig.db')));
    migrate(handle);

    expect(() =>
      migrate(handle, [
        ...CORE_MIGRATIONS,
        {
          version: 17,
          name: '017_broken',
          sql: 'CREATE TABLE tmp_should_rollback (id TEXT PRIMARY KEY); INVALID SQL SYNTAX;',
        },
      ]),
    ).toThrow();

    expect(getSchemaVersion(handle)).toBe(16);
    expect(() =>
      migrate(
        handle,
        CORE_MIGRATIONS.filter(({ version }) => version < 16),
      ),
    ).toThrow('newer');
    const backup = trackDb(openDatabase(`${handle.path}.before-v17.sqlite`));
    expect(getSchemaVersion(backup)).toBe(16);
    const tmpTable = handle.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tmp_should_rollback'",
      )
      .get();
    expect(tmpTable).toBeUndefined();

    // Verify ADR-009 isolation: only sqlite.ts imports node:sqlite
    const dbDir = new URL('.', import.meta.url);
    const repoDir = new URL('./repos/', import.meta.url);
    const dbFiles = [
      ...readdirSync(dbDir)
        .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'sqlite.ts')
        .map((f) => readFileSync(new URL(f, dbDir), 'utf8')),
      ...readdirSync(repoDir)
        .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
        .map((f) => readFileSync(new URL(f, repoDir), 'utf8')),
    ];
    for (const content of dbFiles) {
      expect(content).not.toMatch(/['"]node:sqlite['"]/);
    }
  });
  test('migration 002 upgrades an existing 001 database additively and idempotently', () => {
    const root = createTempDir();
    const handle = trackDb(openDatabase(join(root, 'upgrade.db')));
    const only001 = CORE_MIGRATIONS.filter((m) => m.version === 1);
    expect(migrate(handle, only001)).toEqual({ currentVersion: 1, appliedVersions: [1] });
    handle.db
      .prepare(
        "INSERT INTO projects (id, root_path, name, allowed_providers_json, created_at) VALUES ('p1', 'C:/x', 'x', '[]', '2026-01-01T00:00:00.000Z')",
      )
      .run();

    expect(migrate(handle)).toEqual({
      currentVersion: 16,
      appliedVersions: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    });
    expect(migrate(handle)).toEqual({ currentVersion: 16, appliedVersions: [] });

    const row = handle.db
      .prepare("SELECT id, last_opened_at FROM projects WHERE id = 'p1'")
      .get() as {
      id: string;
      last_opened_at: string | null;
    };
    expect(row).toEqual({ id: 'p1', last_opened_at: null });
  });
});

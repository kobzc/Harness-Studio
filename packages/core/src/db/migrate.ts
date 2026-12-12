import { randomUUID } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import { MIGRATION_001_SQL } from './migrations/001_init.js';
import { MIGRATION_002_SQL } from './migrations/002_projects_recent.js';
import { MIGRATION_003_SQL } from './migrations/003_provider_contexts.js';
import { MIGRATION_004_SQL } from './migrations/004_sessions.js';
import { MIGRATION_005_SQL } from './migrations/005_fixture_runs.js';
import { MIGRATION_006_SQL } from './migrations/006_operational_attempts.js';
import { MIGRATION_007_SQL } from './migrations/007_project_context.js';
import { MIGRATION_008_SQL } from './migrations/008_governed_automation.js';
import { MIGRATION_009_SQL } from './migrations/009_backlog.js';
import { MIGRATION_010_SQL } from './migrations/010_continuity.js';
import { MIGRATION_011_SQL } from './migrations/011_manual_turns.js';
import { MIGRATION_012_SQL } from './migrations/012_storage.js';
import { MIGRATION_013_SQL } from './migrations/013_operational_conversations.js';
import { MIGRATION_014_SQL } from './migrations/014_durable_operations.js';
import { MIGRATION_015_SQL } from './migrations/015_direct_chat.js';
import { MIGRATION_016_SQL } from './migrations/016_direct_activity.js';
import type { DatabaseHandle } from './sqlite.js';

export {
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
};

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export interface MigrateResult {
  currentVersion: number;
  appliedVersions: number[];
}

export interface MigrateOptions {
  now?: () => string;
}

export const CORE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '001_init',
    sql: MIGRATION_001_SQL,
  },
  {
    version: 2,
    name: '002_projects_recent',
    sql: MIGRATION_002_SQL,
  },
  { version: 3, name: '003_provider_contexts', sql: MIGRATION_003_SQL },
  { version: 4, name: '004_sessions', sql: MIGRATION_004_SQL },
  { version: 5, name: '005_fixture_runs', sql: MIGRATION_005_SQL },
  { version: 6, name: '006_operational_attempts', sql: MIGRATION_006_SQL },
  { version: 7, name: '007_project_context', sql: MIGRATION_007_SQL },
  { version: 8, name: '008_governed_automation', sql: MIGRATION_008_SQL },
  { version: 9, name: '009_backlog', sql: MIGRATION_009_SQL },
  { version: 10, name: '010_continuity', sql: MIGRATION_010_SQL },
  { version: 11, name: '011_manual_turns', sql: MIGRATION_011_SQL },
  { version: 12, name: '012_storage', sql: MIGRATION_012_SQL },
  { version: 13, name: '013_operational_conversations', sql: MIGRATION_013_SQL },
  { version: 14, name: '014_durable_operations', sql: MIGRATION_014_SQL },
  { version: 15, name: '015_direct_chat', sql: MIGRATION_015_SQL },
  { version: 16, name: '016_direct_activity', sql: MIGRATION_016_SQL },
];

function hasSchemaMigrationsTable(handle: DatabaseHandle): boolean {
  const row = handle.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get() as { name?: string } | undefined;
  return row?.name === 'schema_migrations';
}

/** Returns the highest applied schema version, or `0` if uninitialized. */
export function getSchemaVersion(handle: DatabaseHandle): number {
  if (!hasSchemaMigrationsTable(handle)) {
    return 0;
  }
  const row = handle.db
    .prepare('SELECT COALESCE(MAX(version), 0) AS current_version FROM schema_migrations')
    .get() as { current_version: number } | undefined;
  return row?.current_version ?? 0;
}

/**
 * Applies pending migrations idempotently, wrapping each migration in its own transaction
 * and tracking applied versions in `schema_migrations`.
 */
export function migrate(
  handle: DatabaseHandle,
  migrations: readonly Migration[] = CORE_MIGRATIONS,
  options?: MigrateOptions,
): MigrateResult {
  const now = options?.now ?? (() => new Date().toISOString());

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const seenVersions = new Set<number>();
  for (const migration of sorted) {
    if (!Number.isInteger(migration.version) || migration.version <= 0) {
      throw new Error(`Invalid migration version: ${String(migration.version)}`);
    }
    if (seenVersions.has(migration.version)) {
      throw new Error(`Duplicate migration version: ${String(migration.version)}`);
    }
    seenVersions.add(migration.version);
  }

  const existingVersions = new Set<number>();
  if (hasSchemaMigrationsTable(handle)) {
    const rows = handle.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    for (const row of rows) {
      existingVersions.add(row.version);
    }
  }

  const appliedVersions: number[] = [];
  const previous = getSchemaVersion(handle);
  const latest = sorted.at(-1)?.version ?? 0;
  if (previous > latest) {
    throw new Error('Database schema is newer than this Harness Studio version.');
  }
  if (
    previous > 0 &&
    previous < latest &&
    !handle.path.startsWith('file:') &&
    handle.path !== ':memory:'
  ) {
    const backup = `${handle.path}.before-v${latest}.sqlite`;
    if (!existsSync(backup)) {
      const stage = `${backup}.${randomUUID()}.tmp`;
      handle.db.prepare('VACUUM INTO ?').run(stage);
      renameSync(stage, backup);
    }
  }

  for (const migration of sorted) {
    if (existingVersions.has(migration.version)) {
      continue;
    }

    handle.transaction(() => {
      handle.db.exec(migration.sql);
      if (!hasSchemaMigrationsTable(handle)) {
        handle.db.exec(
          'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);',
        );
      }
      handle.db
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(migration.version, now());
    });

    existingVersions.add(migration.version);
    appliedVersions.push(migration.version);
  }

  return {
    currentVersion: getSchemaVersion(handle),
    appliedVersions,
  };
}

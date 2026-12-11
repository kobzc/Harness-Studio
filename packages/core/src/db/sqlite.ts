import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
  type StatementSync,
} from 'node:sqlite';

export type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementSync };

export interface DatabaseHandle {
  readonly db: DatabaseSync;
  readonly path: string;
  close(): void;
  transaction<T>(fn: () => T): T;
  journalMode(): string;
}

const DEFAULT_BUSY_TIMEOUT_MS = 5000;

function isInMemoryPath(dbPath: string): boolean {
  return dbPath === ':memory:' || dbPath.startsWith('file::memory:');
}

/**
 * Opens a SQLite database via `node:sqlite` (`DatabaseSync`), creates parent directories
 * recursively for file-backed databases, and configures WAL mode, foreign keys, and busy timeout.
 */
export function openDatabase(dbPath: string): DatabaseHandle {
  if (dbPath.trim().length === 0) {
    throw new Error('Database path must not be empty');
  }

  if (!isInMemoryPath(dbPath)) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const isNew = isInMemoryPath(dbPath) || !existsSync(dbPath);
  const db = new DatabaseSync(dbPath, {
    enableForeignKeyConstraints: true,
    timeout: DEFAULT_BUSY_TIMEOUT_MS,
  });

  if (isNew) db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA wal_autocheckpoint = 1000; PRAGMA journal_size_limit = 67108864;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);

  let savepointSeq = 0;

  return {
    db,
    path: dbPath,
    close(): void {
      if (db.isOpen) {
        db.close();
      }
    },
    transaction<T>(fn: () => T): T {
      if (!db.isTransaction) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = fn();
          db.exec('COMMIT');
          return result;
        } catch (err) {
          if (db.isTransaction) {
            db.exec('ROLLBACK');
          }
          throw err;
        }
      }

      savepointSeq += 1;
      const savepointName = `hs_sp_${savepointSeq}`;
      db.exec(`SAVEPOINT ${savepointName}`);
      try {
        const result = fn();
        db.exec(`RELEASE SAVEPOINT ${savepointName}`);
        return result;
      } catch (err) {
        if (db.isTransaction) {
          db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          db.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
        throw err;
      }
    },
    journalMode(): string {
      const row = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: unknown } | undefined;
      return typeof row?.journal_mode === 'string' ? row.journal_mode.toLowerCase() : '';
    },
  };
}

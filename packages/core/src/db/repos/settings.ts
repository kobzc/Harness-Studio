import type { DatabaseHandle } from '../sqlite.js';
import { AttestationsRepo } from './attestations.js';
import { asString, type DbRow, parseJsonColumn, resolveTimestamp } from './shared.js';

export { AttestationsRepo };

export interface SettingEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

function mapSettingRow(row: DbRow): SettingEntry {
  return {
    key: asString(row.setting_key, 'setting_key'),
    value: parseJsonColumn<unknown>(row.value_json, 'value_json'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/** Manages JSON-serialized application settings (`settings` table). */
export class SettingsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  getEntry(key: string): SettingEntry | null {
    const row = this.handle.db
      .prepare('SELECT setting_key, value_json, updated_at FROM settings WHERE setting_key = ?')
      .get(key) as DbRow | undefined;

    return row ? mapSettingRow(row) : null;
  }

  get<T = unknown>(key: string): T | undefined {
    const entry = this.getEntry(key);
    return entry ? (entry.value as T) : undefined;
  }

  set(key: string, value: unknown, updatedAt?: string): SettingEntry {
    if (key.trim().length === 0) {
      throw new Error('Setting key must not be empty');
    }
    if (value === undefined) {
      throw new Error(`Setting value for '${key}' cannot be undefined`);
    }

    const timestamp = resolveTimestamp(updatedAt);
    const valueJson = JSON.stringify(value);

    this.handle.db
      .prepare(
        `INSERT INTO settings (setting_key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (setting_key)
         DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run(key, valueJson, timestamp);

    return {
      key,
      value,
      updatedAt: timestamp,
    };
  }

  list(): SettingEntry[] {
    const rows = this.handle.db
      .prepare('SELECT setting_key, value_json, updated_at FROM settings ORDER BY setting_key ASC')
      .all() as DbRow[];

    return rows.map(mapSettingRow);
  }

  delete(key: string): boolean {
    const result = this.handle.db.prepare('DELETE FROM settings WHERE setting_key = ?').run(key);
    return result.changes > 0;
  }
}

import type { SQLOutputValue } from '../sqlite.js';

export type DbRow = Record<string, SQLOutputValue>;

export function resolveTimestamp(explicit?: string): string {
  return explicit ?? new Date().toISOString();
}

export function asString(value: SQLOutputValue | undefined, column: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected string for column ${column}, got ${typeof value}`);
  }
  return value;
}

export function asNullableString(value: SQLOutputValue | undefined, column: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(`Expected string | null for column ${column}, got ${typeof value}`);
  }
  return value;
}

export function asNumber(value: SQLOutputValue | undefined, column: string): number {
  if (typeof value !== 'number') {
    throw new Error(`Expected number for column ${column}, got ${typeof value}`);
  }
  return value;
}

export function asNullableNumber(value: SQLOutputValue | undefined, column: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number') {
    throw new Error(`Expected number | null for column ${column}, got ${typeof value}`);
  }
  return value;
}

export function asBooleanInt(value: SQLOutputValue | undefined, column: string): boolean {
  return asNumber(value, column) !== 0;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function parseJsonColumn<T = unknown>(value: SQLOutputValue | undefined, column: string): T {
  const raw = asString(value, column);
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON for column ${column}: ${reason}`, { cause: err });
  }
}

export function parseJsonObject(
  value: SQLOutputValue | undefined,
  column: string,
): Record<string, unknown> {
  const parsed = parseJsonColumn<unknown>(value, column);
  if (!isPlainObject(parsed)) {
    throw new Error(`Expected JSON object for column ${column}`);
  }
  return parsed;
}

export function parseJsonArray(value: SQLOutputValue | undefined, column: string): unknown[] {
  const parsed = parseJsonColumn<unknown>(value, column);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array for column ${column}`);
  }
  return parsed;
}

export function serializeJsonColumn(value: unknown, column: string): string {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      throw new TypeError(`Value for column ${column} is not JSON-serializable`);
    }
    return serialized;
  } catch (err) {
    if (err instanceof TypeError && err.message.includes(column)) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new TypeError(`Value for column ${column} is not JSON-serializable: ${reason}`, {
      cause: err,
    });
  }
}

export function parseEnumValue<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  label: string,
): T[number] {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`Invalid ${label}: ${String(value)}`);
  }
  return value as T[number];
}

export function assertNonEmptyString(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

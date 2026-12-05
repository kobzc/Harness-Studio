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

export function parseJsonColumn<T>(value: SQLOutputValue | undefined, column: string): T {
  const raw = asString(value, column);
  return JSON.parse(raw) as T;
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

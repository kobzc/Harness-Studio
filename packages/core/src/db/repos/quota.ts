import {
  type PlanId,
  PlanIdSchema,
  type ProviderSlug,
  ProviderSlugSchema,
  type QuotaSnapshotValue,
  type QuotaState,
  QuotaStateSchema,
  type QuotaWindow,
  QuotaWindowSchema,
  quotaAtTime,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { DatabaseHandle } from '../sqlite.js';
import {
  asNullableNumber,
  asNullableString,
  asString,
  type DbRow,
  resolveTimestamp,
} from './shared.js';

export interface QuotaSnapshotRow {
  id: string;
  providerId: ProviderSlug;
  plan: PlanId;
  bucket: string;
  window: string;
  state: QuotaState;
  usedPct: number | null;
  remainingFraction: number | null;
  resetsAt: string | null;
  readAt: string;
  reason: string | null;
  source: string;
  rawRef: string | null;
}

export interface InsertQuotaSnapshotInput {
  id?: string;
  providerId: ProviderSlug;
  plan: PlanId;
  bucket: string;
  window: string;
  state: QuotaState;
  usedPct?: number | null;
  remainingFraction?: number | null;
  resetsAt?: string | null;
  readAt?: string;
  reason?: string | null;
  source: string;
  rawRef?: string | null;
}

function mapSnapshotRow(row: DbRow): QuotaSnapshotRow {
  return {
    id: asString(row.id, 'id'),
    providerId: ProviderSlugSchema.parse(asString(row.provider, 'provider')),
    plan: PlanIdSchema.parse(asString(row.plan, 'plan')),
    bucket: asString(row.bucket, 'bucket'),
    window: asString(row.quota_window, 'quota_window'),
    state: QuotaStateSchema.parse(asString(row.state, 'state')),
    usedPct: asNullableNumber(row.used_pct, 'used_pct'),
    remainingFraction: asNullableNumber(row.remaining_fraction, 'remaining_fraction'),
    resetsAt: asNullableString(row.resets_at, 'resets_at'),
    readAt: asString(row.read_at, 'read_at'),
    reason: asNullableString(row.reason, 'reason'),
    source: asString(row.source, 'source'),
    rawRef: asNullableString(row.raw_ref, 'raw_ref'),
  };
}

function toSnapshotValue(row: QuotaSnapshotRow): QuotaSnapshotValue {
  return {
    usedPct: row.usedPct,
    remainingFraction: row.remainingFraction,
    resetsAt: row.resetsAt,
    readAt: row.readAt,
  };
}

/** Manages three-state quota snapshots (`quota_snapshots`) and `lastValid` fallback resolution. */
export class QuotaRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  insertSnapshot(input: InsertQuotaSnapshotInput): QuotaSnapshotRow {
    const id = input.id ?? ulid();
    const providerId = ProviderSlugSchema.parse(input.providerId);
    const plan = PlanIdSchema.parse(input.plan);
    const state = QuotaStateSchema.parse(input.state);
    if (input.bucket.trim().length === 0) {
      throw new Error('Quota snapshot bucket must not be empty');
    }
    if (input.window.trim().length === 0) {
      throw new Error('Quota snapshot window must not be empty');
    }
    if (input.source.trim().length === 0) {
      throw new Error('Quota snapshot source must not be empty');
    }

    const usedPct = input.usedPct ?? null;
    const remainingFraction = input.remainingFraction ?? null;
    const resetsAt = input.resetsAt ?? null;
    const readAt = resolveTimestamp(input.readAt);
    const reason = input.reason ?? null;
    const rawRef = input.rawRef ?? null;

    if (usedPct !== null && (!Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100)) {
      throw new Error(`Quota usedPct out of range [0, 100]: ${String(usedPct)}`);
    }
    if (
      remainingFraction !== null &&
      (!Number.isFinite(remainingFraction) || remainingFraction < 0 || remainingFraction > 1)
    ) {
      throw new Error(`Quota remainingFraction out of range [0, 1]: ${String(remainingFraction)}`);
    }
    if (state === 'observed' && usedPct === null && remainingFraction === null) {
      throw new Error('Observed quota snapshot requires usedPct or remainingFraction');
    }

    this.handle.db
      .prepare(
        `INSERT INTO quota_snapshots (
           id, provider, plan, bucket, quota_window, state,
           used_pct, remaining_fraction, resets_at, read_at, reason, source, raw_ref
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        providerId,
        plan,
        input.bucket,
        input.window,
        state,
        usedPct,
        remainingFraction,
        resetsAt,
        readAt,
        reason,
        input.source,
        rawRef,
      );

    return {
      id,
      providerId,
      plan,
      bucket: input.bucket,
      window: input.window,
      state,
      usedPct,
      remainingFraction,
      resetsAt,
      readAt,
      reason,
      source: input.source,
      rawRef,
    };
  }

  listLatest(provider?: ProviderSlug): QuotaSnapshotRow[] {
    const filterProvider = provider !== undefined ? ProviderSlugSchema.parse(provider) : null;
    const sql =
      filterProvider !== null
        ? `SELECT id, provider, plan, bucket, quota_window, state,
                  used_pct, remaining_fraction, resets_at, read_at, reason, source, raw_ref
           FROM (
             SELECT *,
               ROW_NUMBER() OVER (
                 PARTITION BY provider, bucket, quota_window
                 ORDER BY read_at DESC, rowid DESC
               ) AS rn
             FROM quota_snapshots
             WHERE provider = ?
           )
           WHERE rn = 1
           ORDER BY provider ASC, bucket ASC, quota_window ASC`
        : `SELECT id, provider, plan, bucket, quota_window, state,
                  used_pct, remaining_fraction, resets_at, read_at, reason, source, raw_ref
           FROM (
             SELECT *,
               ROW_NUMBER() OVER (
                 PARTITION BY provider, bucket, quota_window
                 ORDER BY read_at DESC, rowid DESC
               ) AS rn
             FROM quota_snapshots
           )
           WHERE rn = 1
           ORDER BY provider ASC, bucket ASC, quota_window ASC`;

    const stmt = this.handle.db.prepare(sql);
    const rows = (filterProvider !== null ? stmt.all(filterProvider) : stmt.all()) as DbRow[];
    return rows.map(mapSnapshotRow);
  }

  lastValid(provider: ProviderSlug, bucket: string, window: string): QuotaSnapshotRow | null {
    const parsedProvider = ProviderSlugSchema.parse(provider);
    const row = this.handle.db
      .prepare(
        `SELECT id, provider, plan, bucket, quota_window, state,
                used_pct, remaining_fraction, resets_at, read_at, reason, source, raw_ref
         FROM quota_snapshots
         WHERE provider = ? AND bucket = ? AND quota_window = ? AND state = 'observed'
         ORDER BY read_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(parsedProvider, bucket, window) as DbRow | undefined;

    return row ? mapSnapshotRow(row) : null;
  }

  listLatestWindows(provider?: ProviderSlug, now = Date.now()): QuotaWindow[] {
    const latestRows = this.listLatest(provider);

    return latestRows.map((row) => {
      const priorValid =
        row.state === 'unavailable' ? this.lastValid(row.providerId, row.bucket, row.window) : null;

      const window = QuotaWindowSchema.parse({
        providerId: row.providerId,
        plan: row.plan,
        bucket: row.bucket,
        window: row.window,
        state: row.state,
        usedPct: row.usedPct,
        remainingFraction: row.remainingFraction,
        resetsAt: row.resetsAt,
        readAt: row.readAt,
        reason: row.reason,
        source: row.source,
        lastValid: priorValid ? toSnapshotValue(priorValid) : null,
        rawRef: row.rawRef,
      });
      return quotaAtTime(window, now);
    });
  }
}

import {
  type CapabilityKey,
  CapabilityKeySchema,
  type CapabilityRow,
  CapabilitySchema,
  type CapabilityState,
  CapabilityStateSchema,
  type ProviderId,
  ProviderIdSchema,
  type RuntimeId,
  RuntimeIdSchema,
} from '@hs/protocol';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import { asNullableString, asString, type DbRow } from './shared.js';

export interface CapabilityFilter {
  providerId?: ProviderId;
  runtimeId?: RuntimeId;
  cliVersion?: string;
  name?: CapabilityKey;
  state?: CapabilityState;
}

function mapCapabilityRow(row: DbRow): CapabilityRow {
  const cap = CapabilitySchema.parse({
    state: asString(row.state, 'state'),
    source: asString(row.source, 'source'),
    probedAt: asString(row.probed_at, 'probed_at'),
    cliVersion: asString(row.cli_version, 'cli_version'),
    ...(asNullableString(row.evidence_ref, 'evidence_ref') !== null
      ? { evidenceRef: asString(row.evidence_ref, 'evidence_ref') }
      : {}),
    ...(asNullableString(row.note, 'note') !== null ? { note: asString(row.note, 'note') } : {}),
  });

  return {
    providerId: ProviderIdSchema.parse(asString(row.provider, 'provider')),
    runtimeId: RuntimeIdSchema.parse(asString(row.runtime_id, 'runtime_id')),
    name: CapabilityKeySchema.parse(asString(row.name, 'name')),
    ...cap,
  };
}

/** Manages runtime capability matrix rows (`capabilities` table). */
export class CapabilitiesRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  upsertMany(rows: readonly CapabilityRow[]): number {
    if (rows.length === 0) {
      return 0;
    }

    return this.handle.transaction(() => {
      const stmt = this.handle.db.prepare(
        `INSERT INTO capabilities (
           provider, runtime_id, cli_version, name, state, source, probed_at, evidence_ref, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, runtime_id, cli_version, name)
         DO UPDATE SET
           state = excluded.state,
           source = excluded.source,
           probed_at = excluded.probed_at,
           evidence_ref = excluded.evidence_ref,
           note = excluded.note`,
      );

      for (const row of rows) {
        const providerId = ProviderIdSchema.parse(row.providerId);
        const runtimeId = RuntimeIdSchema.parse(row.runtimeId);
        const name = CapabilityKeySchema.parse(row.name);
        const cap = CapabilitySchema.parse(row);

        stmt.run(
          providerId,
          runtimeId,
          cap.cliVersion,
          name,
          cap.state,
          cap.source,
          cap.probedAt,
          cap.evidenceRef ?? null,
          cap.note ?? null,
        );
      }

      return rows.length;
    });
  }

  list(filter?: CapabilityFilter): CapabilityRow[] {
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter?.providerId !== undefined) {
      conditions.push('provider = ?');
      params.push(ProviderIdSchema.parse(filter.providerId));
    }
    if (filter?.runtimeId !== undefined) {
      conditions.push('runtime_id = ?');
      params.push(RuntimeIdSchema.parse(filter.runtimeId));
    }
    if (filter?.cliVersion !== undefined) {
      conditions.push('cli_version = ?');
      params.push(filter.cliVersion);
    }
    if (filter?.name !== undefined) {
      conditions.push('name = ?');
      params.push(CapabilityKeySchema.parse(filter.name));
    }
    if (filter?.state !== undefined) {
      conditions.push('state = ?');
      params.push(CapabilityStateSchema.parse(filter.state));
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.handle.db
      .prepare(
        `SELECT provider, runtime_id, cli_version, name, state, source, probed_at, evidence_ref, note
         FROM capabilities
         ${whereClause}
         ORDER BY provider ASC, runtime_id ASC, cli_version ASC, name ASC`,
      )
      .all(...params) as DbRow[];

    return rows.map(mapCapabilityRow);
  }
}

import { type AttestationRow, type ProviderId, ProviderIdSchema } from '@hs/protocol';
import type { DatabaseHandle } from '../sqlite.js';
import { asBooleanInt, asString, type DbRow, resolveTimestamp } from './shared.js';

function mapAttestationRow(row: DbRow): AttestationRow {
  return {
    provider: ProviderIdSchema.parse(asString(row.provider, 'provider')),
    name: asString(row.name, 'name'),
    value: asBooleanInt(row.value, 'value'),
    attestedAt: asString(row.attested_at, 'attested_at'),
  };
}

/** Manages manual billing/compliance attestations (`attestations` table). */
export class AttestationsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  get(provider: ProviderId, name: string): AttestationRow | null {
    const parsedProvider = ProviderIdSchema.parse(provider);
    const row = this.handle.db
      .prepare(
        'SELECT provider, name, value, attested_at FROM attestations WHERE provider = ? AND name = ?',
      )
      .get(parsedProvider, name) as DbRow | undefined;

    return row ? mapAttestationRow(row) : null;
  }

  set(provider: ProviderId, name: string, value: boolean, attestedAt?: string): AttestationRow {
    const parsedProvider = ProviderIdSchema.parse(provider);
    if (name.trim().length === 0) {
      throw new Error('Attestation name must not be empty');
    }
    const timestamp = resolveTimestamp(attestedAt);

    this.handle.db
      .prepare(
        `INSERT INTO attestations (provider, name, value, attested_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (provider, name)
         DO UPDATE SET
           value = excluded.value,
           attested_at = excluded.attested_at`,
      )
      .run(parsedProvider, name, value ? 1 : 0, timestamp);

    return {
      provider: parsedProvider,
      name,
      value,
      attestedAt: timestamp,
    };
  }

  list(provider?: ProviderId): AttestationRow[] {
    if (provider !== undefined) {
      const parsedProvider = ProviderIdSchema.parse(provider);
      const rows = this.handle.db
        .prepare(
          'SELECT provider, name, value, attested_at FROM attestations WHERE provider = ? ORDER BY provider ASC, name ASC',
        )
        .all(parsedProvider) as DbRow[];
      return rows.map(mapAttestationRow);
    }

    const rows = this.handle.db
      .prepare(
        'SELECT provider, name, value, attested_at FROM attestations ORDER BY provider ASC, name ASC',
      )
      .all() as DbRow[];
    return rows.map(mapAttestationRow);
  }
}

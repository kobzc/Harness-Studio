import { type ProviderId, ProviderIdSchema } from '@hs/protocol';
import type { DatabaseHandle, SQLInputValue } from '../sqlite.js';
import {
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  assertNonEmptyString,
  type DbRow,
  parseEnumValue,
} from './shared.js';

export const PRICE_CONTEXT_TIERS = ['all', 'le_100k', 'gt_100k', 'le_272k', 'gt_272k'] as const;
export type PriceContextTier = (typeof PRICE_CONTEXT_TIERS)[number];

export const PRICE_OP_TYPES = [
  'input',
  'cache_read',
  'cache_write',
  'cache_write_5m',
  'cache_write_1h',
  'output',
] as const;
export type PriceOpType = (typeof PRICE_OP_TYPES)[number];

export const PRICE_UNITS = ['usd_per_mtok', 'credits_per_mtok'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export interface PriceRateRow {
  provider: ProviderId;
  nativeModelId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  contextTier: PriceContextTier;
  tierMaxTokens: number | null;
  opType: PriceOpType;
  unit: PriceUnit;
  price: number;
  priceTableVersion: string;
  sourceUrl: string;
}

export interface FindPriceRateQuery {
  provider: ProviderId;
  nativeModelId: string;
  opType: PriceOpType;
  contextTier?: PriceContextTier;
  unit?: PriceUnit;
  at?: string;
  version?: string;
}

function validatePriceRate(rate: PriceRateRow): PriceRateRow {
  const provider = ProviderIdSchema.parse(rate.provider);
  const nativeModelId = assertNonEmptyString(rate.nativeModelId, 'nativeModelId');
  const effectiveFrom = assertNonEmptyString(rate.effectiveFrom, 'effectiveFrom');
  if (rate.effectiveTo !== null) {
    assertNonEmptyString(rate.effectiveTo, 'effectiveTo');
  }
  const contextTier = parseEnumValue(rate.contextTier, PRICE_CONTEXT_TIERS, 'contextTier');
  if (
    rate.tierMaxTokens !== null &&
    (!Number.isInteger(rate.tierMaxTokens) || rate.tierMaxTokens <= 0)
  ) {
    throw new Error(`Invalid tierMaxTokens: ${String(rate.tierMaxTokens)}`);
  }
  const opType = parseEnumValue(rate.opType, PRICE_OP_TYPES, 'opType');
  const unit = parseEnumValue(rate.unit, PRICE_UNITS, 'unit');
  if (!Number.isFinite(rate.price) || rate.price < 0) {
    throw new Error(`Invalid price: ${String(rate.price)}`);
  }
  const priceTableVersion = assertNonEmptyString(rate.priceTableVersion, 'priceTableVersion');
  const sourceUrl = assertNonEmptyString(rate.sourceUrl, 'sourceUrl');

  return {
    provider,
    nativeModelId,
    effectiveFrom,
    effectiveTo: rate.effectiveTo,
    contextTier,
    tierMaxTokens: rate.tierMaxTokens,
    opType,
    unit,
    price: rate.price,
    priceTableVersion,
    sourceUrl,
  };
}

function mapPriceRow(row: DbRow): PriceRateRow {
  return {
    provider: ProviderIdSchema.parse(asString(row.provider, 'provider')),
    nativeModelId: asString(row.native_model_id, 'native_model_id'),
    effectiveFrom: asString(row.effective_from, 'effective_from'),
    effectiveTo: asNullableString(row.effective_to, 'effective_to'),
    contextTier: parseEnumValue(
      asString(row.context_tier, 'context_tier'),
      PRICE_CONTEXT_TIERS,
      'context_tier',
    ),
    tierMaxTokens: asNullableNumber(row.tier_max_tokens, 'tier_max_tokens'),
    opType: parseEnumValue(asString(row.op_type, 'op_type'), PRICE_OP_TYPES, 'op_type'),
    unit: parseEnumValue(asString(row.unit, 'unit'), PRICE_UNITS, 'unit'),
    price: asNumber(row.price, 'price'),
    priceTableVersion: asString(row.price_table_version, 'price_table_version'),
    sourceUrl: asString(row.source_url, 'source_url'),
  };
}

/** Manages versioned API/credit price tables (`price_tables`). */
export class PricingRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  upsertRates(rates: readonly PriceRateRow[]): number {
    if (rates.length === 0) {
      return 0;
    }

    return this.handle.transaction(() => {
      const stmt = this.handle.db.prepare(
        `INSERT INTO price_tables (
           provider, native_model_id, effective_from, effective_to,
           context_tier, tier_max_tokens, op_type, unit, price,
           price_table_version, source_url
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, native_model_id, effective_from, context_tier, op_type, unit)
         DO UPDATE SET
           effective_to = excluded.effective_to,
           tier_max_tokens = excluded.tier_max_tokens,
           price = excluded.price,
           price_table_version = excluded.price_table_version,
           source_url = excluded.source_url`,
      );

      for (const rate of rates) {
        const parsed = validatePriceRate(rate);
        stmt.run(
          parsed.provider,
          parsed.nativeModelId,
          parsed.effectiveFrom,
          parsed.effectiveTo,
          parsed.contextTier,
          parsed.tierMaxTokens,
          parsed.opType,
          parsed.unit,
          parsed.price,
          parsed.priceTableVersion,
          parsed.sourceUrl,
        );
      }

      return rates.length;
    });
  }

  findRates(query: FindPriceRateQuery): PriceRateRow[] {
    const provider = ProviderIdSchema.parse(query.provider);
    const opType = parseEnumValue(query.opType, PRICE_OP_TYPES, 'opType');

    const conditions: string[] = ['provider = ?', 'native_model_id = ?', 'op_type = ?'];
    const params: SQLInputValue[] = [provider, query.nativeModelId, opType];

    if (query.contextTier !== undefined) {
      conditions.push('context_tier = ?');
      params.push(parseEnumValue(query.contextTier, PRICE_CONTEXT_TIERS, 'contextTier'));
    }
    if (query.unit !== undefined) {
      conditions.push('unit = ?');
      params.push(parseEnumValue(query.unit, PRICE_UNITS, 'unit'));
    }
    if (query.version !== undefined) {
      conditions.push('price_table_version = ?');
      params.push(query.version);
    }
    if (query.at !== undefined) {
      conditions.push('effective_from <= ?');
      conditions.push('(effective_to IS NULL OR effective_to > ?)');
      params.push(query.at, query.at);
    }

    const sql = `
      SELECT provider, native_model_id, effective_from, effective_to,
             context_tier, tier_max_tokens, op_type, unit, price,
             price_table_version, source_url
      FROM price_tables
      WHERE ${conditions.join(' AND ')}
      ORDER BY effective_from DESC, CASE WHEN context_tier = 'all' THEN 0 ELSE 1 END, context_tier ASC
    `;

    const rows = this.handle.db.prepare(sql).all(...params) as DbRow[];
    return rows.map(mapPriceRow);
  }

  findRate(query: FindPriceRateQuery): PriceRateRow | null {
    const matches = this.findRates(query);
    return matches[0] ?? null;
  }

  listByVersion(version: string): PriceRateRow[] {
    const rows = this.handle.db
      .prepare(
        `SELECT provider, native_model_id, effective_from, effective_to,
                context_tier, tier_max_tokens, op_type, unit, price,
                price_table_version, source_url
         FROM price_tables
         WHERE price_table_version = ?
         ORDER BY provider ASC, native_model_id ASC, effective_from ASC, context_tier ASC, op_type ASC, unit ASC`,
      )
      .all(version) as DbRow[];

    return rows.map(mapPriceRow);
  }
}

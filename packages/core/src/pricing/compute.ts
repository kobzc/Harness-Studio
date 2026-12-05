import {
  type ModelSpeed,
  ModelSpeedSchema,
  type ProviderId,
  ProviderIdSchema,
  type TokenUsage,
  TokenUsageSchema,
  totalIn,
} from '@hs/protocol';
import {
  PRICE_OP_TYPES,
  type PriceContextTier,
  type PriceOpType,
  type PriceRateRow,
  type PriceUnit,
  type PricingRepo,
} from '../db/repos/pricing.js';
import { PRICE_TABLE_2026_12_01 } from './seed-2026-12-01.js';

const TOKENS_PER_MILLION = 1_000_000;
const TIER_100K_THRESHOLD = 100_000;
const TIER_272K_THRESHOLD = 272_000;

export interface SpeedMultiplierRange {
  readonly min: number;
  readonly max: number;
}

/**
 * Codex speed-tier multipliers from frozen spec §2 & §5:
 * - `standard`: 1x
 * - `fast`: 2x-2.5x
 * - `ultrafast`: 6x-8x
 */
export const SPEED_MULTIPLIERS: Readonly<Record<ModelSpeed, SpeedMultiplierRange>> = {
  standard: { min: 1, max: 1 },
  fast: { min: 2, max: 2.5 },
  ultrafast: { min: 6, max: 8 },
};

export type PriceRateSource = PricingRepo | readonly PriceRateRow[];

export interface ResolveRateInput {
  provider: ProviderId;
  nativeModelId: string;
  opType: PriceOpType;
  unit: PriceUnit;
  contextTokens: number;
  at?: string;
  version?: string;
}

export interface CacheWriteBreakdown {
  ttl5m?: number;
  ttl1h?: number;
}

export interface ComputeApiEquivalentInput {
  provider: ProviderId;
  nativeModelId: string;
  usage: TokenUsage;
  /** Explicit context size for tier selection; defaults to `totalIn(usage)`. */
  contextTokens?: number;
  /** Cache write TTL when `usage.cacheWrite > 0` and no breakdown is given. Defaults to `'5m'`. */
  cacheWriteTtl?: '5m' | '1h';
  /** Optional split of `usage.cacheWrite` between 5m and 1h TTL writes. */
  cacheWriteBreakdown?: CacheWriteBreakdown;
  /** Effective date/timestamp filter (ISO string or YYYY-MM-DD). */
  at?: string;
  /** Specific price table version for historical reproducibility. */
  version?: string;
}

export interface ComputeCreditEquivalentInput {
  provider: ProviderId;
  nativeModelId: string;
  usage: TokenUsage;
  /** Speed tier applied as a multiplier range; defaults to `'standard'`. */
  speed?: ModelSpeed;
  /** Explicit context size for tier selection; defaults to `totalIn(usage)`. */
  contextTokens?: number;
  /** Effective date/timestamp filter (ISO string or YYYY-MM-DD). */
  at?: string;
  /** Specific price table version for historical reproducibility. */
  version?: string;
}

export interface MissingPriceInfo {
  provider: ProviderId;
  nativeModelId: string;
  unit: PriceUnit;
  reason: 'model_not_found' | 'rate_missing';
  missingOps: readonly PriceOpType[];
  contextTier: PriceContextTier | null;
  version: string | null;
}

export interface ApiEquivalentBreakdown {
  inputUsd: number;
  cacheReadUsd: number;
  cacheWriteUsd: number;
  outputUsd: number;
}

export interface AppliedUsdRates {
  input: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  cacheWrite5m: number | null;
  cacheWrite1h: number | null;
  output: number | null;
}

export type ApiEquivalentResult =
  | {
      metric: 'api_equivalent_usd';
      estimate: true;
      usd: number;
      missing: null;
      priceTableVersion: string;
      contextTokens: number;
      contextTier: PriceContextTier;
      rates: AppliedUsdRates;
      breakdown: ApiEquivalentBreakdown;
    }
  | {
      metric: 'api_equivalent_usd';
      estimate: true;
      usd: null;
      missing: MissingPriceInfo;
      priceTableVersion: string | null;
      contextTokens: number;
      contextTier: PriceContextTier | null;
      rates: null;
      breakdown: null;
    };

export interface AppliedCreditRates {
  input: number | null;
  cacheRead: number | null;
  output: number | null;
}

export type CreditEquivalentResult =
  | {
      metric: 'credit_equivalent';
      estimate: true;
      /** Exact credits when multiplier is fixed (`standard`), or `null` when it is a range (`fast`/`ultrafast`). */
      credits: number | null;
      /** Inclusive `[min, max]` credit range after applying the speed multiplier. */
      range: readonly [number, number];
      /** Base credits before speed multiplier (`1x`). */
      baseCredits: number;
      speed: ModelSpeed;
      multiplier: SpeedMultiplierRange;
      missing: null;
      priceTableVersion: string;
      contextTokens: number;
      contextTier: PriceContextTier;
      rates: AppliedCreditRates;
    }
  | {
      metric: 'credit_equivalent';
      estimate: true;
      credits: null;
      range: null;
      baseCredits: null;
      speed: ModelSpeed;
      multiplier: SpeedMultiplierRange;
      missing: MissingPriceInfo;
      priceTableVersion: string | null;
      contextTokens: number;
      contextTier: PriceContextTier | null;
      rates: null;
    };

function roundMetric(value: number): number {
  if (value === 0) {
    return 0;
  }
  return Number(value.toPrecision(12));
}

function assertNonNegativeInt(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative integer, received: ${String(value)}`);
  }
  return value;
}

function isRateArray(source: PriceRateSource): source is readonly PriceRateRow[] {
  return Array.isArray(source);
}

function loadModelRates(
  source: PriceRateSource,
  provider: ProviderId,
  nativeModelId: string,
  unit: PriceUnit,
  at?: string,
  version?: string,
): PriceRateRow[] {
  if (isRateArray(source)) {
    return source.filter((row) => {
      if (row.provider !== provider || row.nativeModelId !== nativeModelId || row.unit !== unit) {
        return false;
      }
      if (version !== undefined && row.priceTableVersion !== version) {
        return false;
      }
      if (at !== undefined) {
        if (row.effectiveFrom > at) {
          return false;
        }
        if (row.effectiveTo !== null && row.effectiveTo <= at) {
          return false;
        }
      }
      return true;
    });
  }

  const collected: PriceRateRow[] = [];
  for (const opType of PRICE_OP_TYPES) {
    const rows = source.findRates({
      provider,
      nativeModelId,
      opType,
      unit,
      ...(at !== undefined ? { at } : {}),
      ...(version !== undefined ? { version } : {}),
    });
    for (const row of rows) {
      collected.push(row);
    }
  }
  return collected;
}

function latestRowsByOp(rows: readonly PriceRateRow[]): Map<PriceOpType, PriceRateRow[]> {
  const byOp = new Map<PriceOpType, PriceRateRow[]>();
  for (const row of rows) {
    const existing = byOp.get(row.opType);
    if (existing) {
      existing.push(row);
    } else {
      byOp.set(row.opType, [row]);
    }
  }

  const latest = new Map<PriceOpType, PriceRateRow[]>();
  for (const [opType, opRows] of byOp.entries()) {
    let newestDate = '';
    for (const row of opRows) {
      if (row.effectiveFrom > newestDate) {
        newestDate = row.effectiveFrom;
      }
    }
    latest.set(
      opType,
      opRows.filter((row) => row.effectiveFrom === newestDate),
    );
  }

  return latest;
}

function determineContextTier(
  byOp: ReadonlyMap<PriceOpType, readonly PriceRateRow[]>,
  contextTokens: number,
): PriceContextTier {
  let has100k = false;
  let has272k = false;
  for (const opRows of byOp.values()) {
    for (const row of opRows) {
      if (row.contextTier === 'le_100k' || row.contextTier === 'gt_100k') {
        has100k = true;
      } else if (row.contextTier === 'le_272k' || row.contextTier === 'gt_272k') {
        has272k = true;
      }
    }
  }

  if (has100k) {
    return contextTokens <= TIER_100K_THRESHOLD ? 'le_100k' : 'gt_100k';
  }
  if (has272k) {
    return contextTokens <= TIER_272K_THRESHOLD ? 'le_272k' : 'gt_272k';
  }
  return 'all';
}

function pickOpRate(
  byOp: ReadonlyMap<PriceOpType, readonly PriceRateRow[]>,
  opType: PriceOpType,
  contextTier: PriceContextTier,
): PriceRateRow | null {
  const candidates = byOp.get(opType);
  if (!candidates || candidates.length === 0) {
    return null;
  }
  const exact = candidates.find((row) => row.contextTier === contextTier);
  if (exact) {
    return exact;
  }
  const fallbackAll = candidates.find((row) => row.contextTier === 'all');
  return fallbackAll ?? null;
}

function pickRepresentativeVersion(rows: readonly PriceRateRow[]): string | null {
  let chosen: PriceRateRow | null = null;
  for (const row of rows) {
    if (chosen === null || row.effectiveFrom > chosen.effectiveFrom) {
      chosen = row;
    }
  }
  return chosen?.priceTableVersion ?? null;
}

function requestedOpsForUsage(
  usage: TokenUsage,
  cacheWriteTtl: '5m' | '1h',
  cacheWriteBreakdown?: CacheWriteBreakdown,
): PriceOpType[] {
  const ops: PriceOpType[] = [];
  if (usage.input > 0) {
    ops.push('input');
  }
  if (usage.cacheRead > 0) {
    ops.push('cache_read');
  }
  if (usage.cacheWrite > 0) {
    if (cacheWriteBreakdown) {
      if ((cacheWriteBreakdown.ttl5m ?? 0) > 0) {
        ops.push('cache_write_5m');
      }
      if ((cacheWriteBreakdown.ttl1h ?? 0) > 0) {
        ops.push('cache_write_1h');
      }
    } else {
      ops.push(cacheWriteTtl === '1h' ? 'cache_write_1h' : 'cache_write_5m');
    }
  }
  if (usage.output > 0) {
    ops.push('output');
  }
  return ops;
}

function validateCacheWriteBreakdown(
  usage: TokenUsage,
  breakdown: CacheWriteBreakdown | undefined,
): { ttl5m: number; ttl1h: number } | null {
  if (breakdown === undefined) {
    return null;
  }
  const ttl5m = assertNonNegativeInt(breakdown.ttl5m ?? 0, 'cacheWriteBreakdown.ttl5m');
  const ttl1h = assertNonNegativeInt(breakdown.ttl1h ?? 0, 'cacheWriteBreakdown.ttl1h');
  if (ttl5m + ttl1h !== usage.cacheWrite) {
    throw new Error(
      `cacheWriteBreakdown sum (${ttl5m + ttl1h}) must equal usage.cacheWrite (${usage.cacheWrite})`,
    );
  }
  return { ttl5m, ttl1h };
}

/** Resolves a single effective rate row for a model, opType, unit, and context token count. */
export function resolvePriceRate(
  input: ResolveRateInput,
  source: PriceRateSource = PRICE_TABLE_2026_12_01,
): PriceRateRow | null {
  const provider = ProviderIdSchema.parse(input.provider);
  const contextTokens = assertNonNegativeInt(input.contextTokens, 'contextTokens');
  const rows = loadModelRates(
    source,
    provider,
    input.nativeModelId,
    input.unit,
    input.at,
    input.version,
  );
  if (rows.length === 0) {
    return null;
  }
  const byOp = latestRowsByOp(rows);
  const contextTier = determineContextTier(byOp, contextTokens);
  return pickOpRate(byOp, input.opType, contextTier);
}

/**
 * Computes theoretical `api_equivalent_usd` estimate for a turn's `TokenUsage`.
 * Strictly separated from subscription spend, credits, and quota deltas.
 * Never returns `0` for an unknown model or missing required rate (returns `usd: null` + `missing`).
 */
export function computeApiEquivalentUsd(
  input: ComputeApiEquivalentInput,
  source: PriceRateSource = PRICE_TABLE_2026_12_01,
): ApiEquivalentResult {
  const provider = ProviderIdSchema.parse(input.provider);
  const usage = TokenUsageSchema.parse(input.usage);
  const cacheWriteTtl = input.cacheWriteTtl ?? '5m';
  const breakdownCounts = validateCacheWriteBreakdown(usage, input.cacheWriteBreakdown);
  const contextTokens =
    input.contextTokens !== undefined
      ? assertNonNegativeInt(input.contextTokens, 'contextTokens')
      : totalIn(usage);

  const modelRows = loadModelRates(
    source,
    provider,
    input.nativeModelId,
    'usd_per_mtok',
    input.at,
    input.version,
  );

  if (modelRows.length === 0) {
    return {
      metric: 'api_equivalent_usd',
      estimate: true,
      usd: null,
      missing: {
        provider,
        nativeModelId: input.nativeModelId,
        unit: 'usd_per_mtok',
        reason: 'model_not_found',
        missingOps: requestedOpsForUsage(usage, cacheWriteTtl, input.cacheWriteBreakdown),
        contextTier: null,
        version: input.version ?? null,
      },
      priceTableVersion: null,
      contextTokens,
      contextTier: null,
      rates: null,
      breakdown: null,
    };
  }

  const byOp = latestRowsByOp(modelRows);
  const contextTier = determineContextTier(byOp, contextTokens);
  const missingOps: PriceOpType[] = [];
  const usedRows: PriceRateRow[] = [];

  let inputUsd = 0;
  let cacheReadUsd = 0;
  let cacheWriteUsd = 0;
  let outputUsd = 0;

  let inputRate: number | null = null;
  let cacheReadRate: number | null = null;
  let cacheWriteRate: number | null = null;
  let cacheWrite5mRate: number | null = null;
  let cacheWrite1hRate: number | null = null;
  let outputRate: number | null = null;

  if (usage.input > 0) {
    const row = pickOpRate(byOp, 'input', contextTier);
    if (!row) {
      missingOps.push('input');
    } else {
      usedRows.push(row);
      inputRate = row.price;
      inputUsd = roundMetric((usage.input / TOKENS_PER_MILLION) * row.price);
    }
  }

  if (usage.cacheRead > 0) {
    const row = pickOpRate(byOp, 'cache_read', contextTier);
    if (!row) {
      missingOps.push('cache_read');
    } else {
      usedRows.push(row);
      cacheReadRate = row.price;
      cacheReadUsd = roundMetric((usage.cacheRead / TOKENS_PER_MILLION) * row.price);
    }
  }

  if (usage.cacheWrite > 0) {
    if (breakdownCounts !== null) {
      let write5mUsd = 0;
      let write1hUsd = 0;

      if (breakdownCounts.ttl5m > 0) {
        const row5m =
          pickOpRate(byOp, 'cache_write_5m', contextTier) ??
          pickOpRate(byOp, 'cache_write', contextTier);
        if (!row5m) {
          missingOps.push('cache_write_5m');
        } else {
          usedRows.push(row5m);
          cacheWrite5mRate = row5m.price;
          write5mUsd = (breakdownCounts.ttl5m / TOKENS_PER_MILLION) * row5m.price;
        }
      }

      if (breakdownCounts.ttl1h > 0) {
        const row1h =
          pickOpRate(byOp, 'cache_write_1h', contextTier) ??
          pickOpRate(byOp, 'cache_write', contextTier);
        if (!row1h) {
          missingOps.push('cache_write_1h');
        } else {
          usedRows.push(row1h);
          cacheWrite1hRate = row1h.price;
          write1hUsd = (breakdownCounts.ttl1h / TOKENS_PER_MILLION) * row1h.price;
        }
      }

      cacheWriteUsd = roundMetric(write5mUsd + write1hUsd);
      if (cacheWrite5mRate !== null && cacheWrite1hRate === null) {
        cacheWriteRate = cacheWrite5mRate;
      } else if (cacheWrite1hRate !== null && cacheWrite5mRate === null) {
        cacheWriteRate = cacheWrite1hRate;
      }
    } else {
      const targetOp: PriceOpType = cacheWriteTtl === '1h' ? 'cache_write_1h' : 'cache_write_5m';
      const row =
        pickOpRate(byOp, targetOp, contextTier) ?? pickOpRate(byOp, 'cache_write', contextTier);
      if (!row) {
        missingOps.push(targetOp);
      } else {
        usedRows.push(row);
        cacheWriteRate = row.price;
        if (row.opType === 'cache_write_5m') {
          cacheWrite5mRate = row.price;
        } else if (row.opType === 'cache_write_1h') {
          cacheWrite1hRate = row.price;
        }
        cacheWriteUsd = roundMetric((usage.cacheWrite / TOKENS_PER_MILLION) * row.price);
      }
    }
  }

  // Note: `usage.reasoning` is strictly a subset of `usage.output` (never billed separately).
  if (usage.output > 0) {
    const row = pickOpRate(byOp, 'output', contextTier);
    if (!row) {
      missingOps.push('output');
    } else {
      usedRows.push(row);
      outputRate = row.price;
      outputUsd = roundMetric((usage.output / TOKENS_PER_MILLION) * row.price);
    }
  }

  const resolvedVersion = pickRepresentativeVersion(usedRows.length > 0 ? usedRows : modelRows);

  if (missingOps.length > 0 || resolvedVersion === null) {
    return {
      metric: 'api_equivalent_usd',
      estimate: true,
      usd: null,
      missing: {
        provider,
        nativeModelId: input.nativeModelId,
        unit: 'usd_per_mtok',
        reason: 'rate_missing',
        missingOps,
        contextTier,
        version: resolvedVersion ?? input.version ?? null,
      },
      priceTableVersion: resolvedVersion,
      contextTokens,
      contextTier,
      rates: null,
      breakdown: null,
    };
  }

  const usd = roundMetric(inputUsd + cacheReadUsd + cacheWriteUsd + outputUsd);

  return {
    metric: 'api_equivalent_usd',
    estimate: true,
    usd,
    missing: null,
    priceTableVersion: resolvedVersion,
    contextTokens,
    contextTier,
    rates: {
      input: inputRate,
      cacheRead: cacheReadRate,
      cacheWrite: cacheWriteRate,
      cacheWrite5m: cacheWrite5mRate,
      cacheWrite1h: cacheWrite1hRate,
      output: outputRate,
    },
    breakdown: {
      inputUsd,
      cacheReadUsd,
      cacheWriteUsd,
      outputUsd,
    },
  };
}

/**
 * Computes Codex `credit_equivalent` estimate for a turn's `TokenUsage` and `speed` tier.
 * Strictly separated from `api_equivalent_usd`, `task_tokens`, and `observed_account_quota_delta`.
 * Never returns `0` for an unknown model or missing required rate.
 */
export function computeCreditEquivalent(
  input: ComputeCreditEquivalentInput,
  source: PriceRateSource = PRICE_TABLE_2026_12_01,
): CreditEquivalentResult {
  const provider = ProviderIdSchema.parse(input.provider);
  const usage = TokenUsageSchema.parse(input.usage);
  const speed = ModelSpeedSchema.parse(input.speed ?? 'standard');
  const multiplier = SPEED_MULTIPLIERS[speed];
  const contextTokens =
    input.contextTokens !== undefined
      ? assertNonNegativeInt(input.contextTokens, 'contextTokens')
      : totalIn(usage);

  const modelRows = loadModelRates(
    source,
    provider,
    input.nativeModelId,
    'credits_per_mtok',
    input.at,
    input.version,
  );

  if (modelRows.length === 0) {
    return {
      metric: 'credit_equivalent',
      estimate: true,
      credits: null,
      range: null,
      baseCredits: null,
      speed,
      multiplier,
      missing: {
        provider,
        nativeModelId: input.nativeModelId,
        unit: 'credits_per_mtok',
        reason: 'model_not_found',
        missingOps: requestedOpsForUsage(usage, '5m'),
        contextTier: null,
        version: input.version ?? null,
      },
      priceTableVersion: null,
      contextTokens,
      contextTier: null,
      rates: null,
    };
  }

  const byOp = latestRowsByOp(modelRows);
  const contextTier = determineContextTier(byOp, contextTokens);
  const missingOps: PriceOpType[] = [];
  const usedRows: PriceRateRow[] = [];

  let inputCredits = 0;
  let cacheReadCredits = 0;
  let cacheWriteCredits = 0;
  let outputCredits = 0;

  let inputRate: number | null = null;
  let cacheReadRate: number | null = null;
  let outputRate: number | null = null;

  if (usage.input > 0) {
    const row = pickOpRate(byOp, 'input', contextTier);
    if (!row) {
      missingOps.push('input');
    } else {
      usedRows.push(row);
      inputRate = row.price;
      inputCredits = (usage.input / TOKENS_PER_MILLION) * row.price;
    }
  }

  if (usage.cacheRead > 0) {
    const row = pickOpRate(byOp, 'cache_read', contextTier);
    if (!row) {
      missingOps.push('cache_read');
    } else {
      usedRows.push(row);
      cacheReadRate = row.price;
      cacheReadCredits = (usage.cacheRead / TOKENS_PER_MILLION) * row.price;
    }
  }

  if (usage.cacheWrite > 0) {
    const row =
      pickOpRate(byOp, 'cache_write', contextTier) ??
      pickOpRate(byOp, 'cache_write_5m', contextTier);
    if (!row) {
      missingOps.push('cache_write');
    } else {
      usedRows.push(row);
      cacheWriteCredits = (usage.cacheWrite / TOKENS_PER_MILLION) * row.price;
    }
  }

  // Note: `usage.reasoning` is strictly a subset of `usage.output` (never billed separately).
  if (usage.output > 0) {
    const row = pickOpRate(byOp, 'output', contextTier);
    if (!row) {
      missingOps.push('output');
    } else {
      usedRows.push(row);
      outputRate = row.price;
      outputCredits = (usage.output / TOKENS_PER_MILLION) * row.price;
    }
  }

  const resolvedVersion = pickRepresentativeVersion(usedRows.length > 0 ? usedRows : modelRows);

  if (missingOps.length > 0 || resolvedVersion === null) {
    return {
      metric: 'credit_equivalent',
      estimate: true,
      credits: null,
      range: null,
      baseCredits: null,
      speed,
      multiplier,
      missing: {
        provider,
        nativeModelId: input.nativeModelId,
        unit: 'credits_per_mtok',
        reason: 'rate_missing',
        missingOps,
        contextTier,
        version: resolvedVersion ?? input.version ?? null,
      },
      priceTableVersion: resolvedVersion,
      contextTokens,
      contextTier,
      rates: null,
    };
  }

  const baseCredits = roundMetric(
    inputCredits + cacheReadCredits + cacheWriteCredits + outputCredits,
  );
  const minCredits = roundMetric(baseCredits * multiplier.min);
  const maxCredits = roundMetric(baseCredits * multiplier.max);
  const exactCredits = multiplier.min === multiplier.max ? minCredits : null;

  return {
    metric: 'credit_equivalent',
    estimate: true,
    credits: exactCredits,
    range: [minCredits, maxCredits],
    baseCredits,
    speed,
    multiplier,
    missing: null,
    priceTableVersion: resolvedVersion,
    contextTokens,
    contextTier,
    rates: {
      input: inputRate,
      cacheRead: cacheReadRate,
      output: outputRate,
    },
  };
}

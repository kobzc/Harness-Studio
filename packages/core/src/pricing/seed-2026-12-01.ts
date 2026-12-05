import type { ProviderId } from '@hs/protocol';
import type {
  PriceContextTier,
  PriceOpType,
  PriceRateRow,
  PriceUnit,
  PricingRepo,
} from '../db/repos/pricing.js';

export const PRICE_TABLE_VERSION_2026_12_01 = '2026-12-01' as const;
export const PRICE_TABLE_EFFECTIVE_FROM_2026_12_01 = '2026-12-01' as const;

export const PRICE_TABLE_SOURCES = {
  claude: 'https://platform.claude.com/docs/en/about-claude/pricing',
  antigravity: 'https://antigravity.google/docs/models',
  codex: 'https://learn.chatgpt.com/docs/pricing',
  codexAstra: 'https://developers.openai.com/api/docs/models/gpt-6.2-astra',
} as const;

const TIER_100K_MAX_TOKENS = 100_000;
const TIER_272K_MAX_TOKENS = 272_000;

interface RateSpec {
  readonly contextTier: PriceContextTier;
  readonly tierMaxTokens: number | null;
  readonly opType: PriceOpType;
  readonly unit: PriceUnit;
  readonly price: number;
}

function buildModelRates(
  provider: ProviderId,
  nativeModelId: string,
  sourceUrl: string,
  entries: readonly RateSpec[],
): PriceRateRow[] {
  return entries.map((entry) => ({
    provider,
    nativeModelId,
    effectiveFrom: PRICE_TABLE_EFFECTIVE_FROM_2026_12_01,
    effectiveTo: null,
    contextTier: entry.contextTier,
    tierMaxTokens: entry.tierMaxTokens,
    opType: entry.opType,
    unit: entry.unit,
    price: entry.price,
    priceTableVersion: PRICE_TABLE_VERSION_2026_12_01,
    sourceUrl,
  }));
}

function buildCodexModelRates(
  nativeModelId: string,
  sourceUrl: string,
  shortUsd: { readonly input: number; readonly cacheRead: number; readonly output: number },
  shortCredits: { readonly input: number; readonly cacheRead: number; readonly output: number },
): PriceRateRow[] {
  return buildModelRates('codex', nativeModelId, sourceUrl, [
    // USD per 1M tokens (>272K doubles input and cache_read; output stays constant)
    {
      contextTier: 'le_272k',
      tierMaxTokens: TIER_272K_MAX_TOKENS,
      opType: 'input',
      unit: 'usd_per_mtok',
      price: shortUsd.input,
    },
    {
      contextTier: 'le_272k',
      tierMaxTokens: TIER_272K_MAX_TOKENS,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: shortUsd.cacheRead,
    },
    {
      contextTier: 'gt_272k',
      tierMaxTokens: null,
      opType: 'input',
      unit: 'usd_per_mtok',
      price: shortUsd.input * 2,
    },
    {
      contextTier: 'gt_272k',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: shortUsd.cacheRead * 2,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: shortUsd.output,
    },
    // Credits per 1M tokens (>272K doubles input and cache_read; output stays constant)
    {
      contextTier: 'le_272k',
      tierMaxTokens: TIER_272K_MAX_TOKENS,
      opType: 'input',
      unit: 'credits_per_mtok',
      price: shortCredits.input,
    },
    {
      contextTier: 'le_272k',
      tierMaxTokens: TIER_272K_MAX_TOKENS,
      opType: 'cache_read',
      unit: 'credits_per_mtok',
      price: shortCredits.cacheRead,
    },
    {
      contextTier: 'gt_272k',
      tierMaxTokens: null,
      opType: 'input',
      unit: 'credits_per_mtok',
      price: shortCredits.input * 2,
    },
    {
      contextTier: 'gt_272k',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'credits_per_mtok',
      price: shortCredits.cacheRead * 2,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'credits_per_mtok',
      price: shortCredits.output,
    },
  ]);
}

/**
 * Authoritative versioned price table seed (`price_table_version: "2026-12-01"`)
 * derived verbatim from frozen spec §3.1.
 */
export const PRICE_TABLE_2026_12_01: readonly PriceRateRow[] = [
  // Anthropic Claude Code
  ...buildModelRates('claude', 'claude-haiku-5-5', PRICE_TABLE_SOURCES.claude, [
    // Short context (<= 100K)
    {
      contextTier: 'le_100k',
      tierMaxTokens: TIER_100K_MAX_TOKENS,
      opType: 'input',
      unit: 'usd_per_mtok',
      price: 0.1,
    },
    {
      contextTier: 'le_100k',
      tierMaxTokens: TIER_100K_MAX_TOKENS,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.01,
    },
    {
      contextTier: 'le_100k',
      tierMaxTokens: TIER_100K_MAX_TOKENS,
      opType: 'cache_write_5m',
      unit: 'usd_per_mtok',
      price: 0.125,
    },
    {
      contextTier: 'le_100k',
      tierMaxTokens: TIER_100K_MAX_TOKENS,
      opType: 'cache_write_1h',
      unit: 'usd_per_mtok',
      price: 0.2,
    },
    {
      contextTier: 'le_100k',
      tierMaxTokens: TIER_100K_MAX_TOKENS,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 0.5,
    },
    // Long context (> 100K)
    {
      contextTier: 'gt_100k',
      tierMaxTokens: null,
      opType: 'input',
      unit: 'usd_per_mtok',
      price: 0.5,
    },
    {
      contextTier: 'gt_100k',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.05,
    },
    {
      contextTier: 'gt_100k',
      tierMaxTokens: null,
      opType: 'cache_write_5m',
      unit: 'usd_per_mtok',
      price: 0.625,
    },
    {
      contextTier: 'gt_100k',
      tierMaxTokens: null,
      opType: 'cache_write_1h',
      unit: 'usd_per_mtok',
      price: 1.0,
    },
    {
      contextTier: 'gt_100k',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 2.5,
    },
  ]),
  ...buildModelRates('claude', 'claude-sonnet-5-5', PRICE_TABLE_SOURCES.claude, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 2.0 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.1,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write_5m',
      unit: 'usd_per_mtok',
      price: 2.5,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write_1h',
      unit: 'usd_per_mtok',
      price: 4.0,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 10.0,
    },
  ]),
  ...buildModelRates('claude', 'claude-opus-5-5', PRICE_TABLE_SOURCES.claude, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 4.0 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.2,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write_5m',
      unit: 'usd_per_mtok',
      price: 5.0,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write_1h',
      unit: 'usd_per_mtok',
      price: 8.0,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 20.0,
    },
  ]),
  ...buildModelRates('claude', 'claude-fable-5-2', PRICE_TABLE_SOURCES.claude, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 8.0 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.2,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 40.0,
    },
  ]),

  // Google Antigravity
  ...buildModelRates('antigravity', 'gemini-4-hydrogen', PRICE_TABLE_SOURCES.antigravity, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 1.5 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.075,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write',
      unit: 'usd_per_mtok',
      price: 1.875,
    },
    { contextTier: 'all', tierMaxTokens: null, opType: 'output', unit: 'usd_per_mtok', price: 7.5 },
  ]),
  ...buildModelRates('antigravity', 'gemini-4-neon', PRICE_TABLE_SOURCES.antigravity, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 3.0 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.15,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write',
      unit: 'usd_per_mtok',
      price: 3.75,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 15.0,
    },
  ]),
  ...buildModelRates('antigravity', 'gemini-4-carbon', PRICE_TABLE_SOURCES.antigravity, [
    { contextTier: 'all', tierMaxTokens: null, opType: 'input', unit: 'usd_per_mtok', price: 4.0 },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      price: 0.2,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'cache_write',
      unit: 'usd_per_mtok',
      price: 5.0,
    },
    {
      contextTier: 'all',
      tierMaxTokens: null,
      opType: 'output',
      unit: 'usd_per_mtok',
      price: 20.0,
    },
  ]),

  // OpenAI Codex
  ...buildCodexModelRates(
    'gpt-6-luna',
    PRICE_TABLE_SOURCES.codex,
    { input: 0.1, cacheRead: 0.01, output: 0.5 },
    { input: 2.5, cacheRead: 0.25, output: 12.5 },
  ),
  ...buildCodexModelRates(
    'gpt-6.1-terra',
    PRICE_TABLE_SOURCES.codex,
    { input: 1.0, cacheRead: 0.05, output: 5.0 },
    { input: 25, cacheRead: 1.25, output: 125 },
  ),
  ...buildCodexModelRates(
    'gpt-6.2-sol',
    PRICE_TABLE_SOURCES.codex,
    { input: 2.0, cacheRead: 0.1, output: 10.0 },
    { input: 50, cacheRead: 2.5, output: 250 },
  ),
  ...buildCodexModelRates(
    'gpt-6.2-astra',
    PRICE_TABLE_SOURCES.codexAstra,
    { input: 8.0, cacheRead: 0.4, output: 40.0 },
    { input: 200, cacheRead: 10, output: 1000 },
  ),
];

/** Idempotently upserts the default `2026-12-01` price table into SQLite. */
export function seedDefaultPriceTables(repo: PricingRepo): number {
  return repo.upsertRates(PRICE_TABLE_2026_12_01);
}

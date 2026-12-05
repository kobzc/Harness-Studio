import type { TokenUsage } from '@hs/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { createRepositories, type DatabaseHandle, migrate, openDatabase } from '../db/index.js';
import * as coreIndex from '../index.js';
import {
  computeApiEquivalentUsd,
  computeCreditEquivalent,
  resolvePriceRate,
  SPEED_MULTIPLIERS,
} from './compute.js';
import {
  PRICE_TABLE_2026_12_01,
  PRICE_TABLE_VERSION_2026_12_01,
  seedDefaultPriceTables,
} from './seed-2026-12-01.js';

const openHandles: DatabaseHandle[] = [];

function setupInMemoryDb() {
  const handle = openDatabase(':memory:');
  openHandles.push(handle);
  migrate(handle);
  return { handle, repos: createRepositories(handle) };
}

function makeUsage(partial: Partial<TokenUsage> = {}): TokenUsage {
  return {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: null,
    ...partial,
  };
}

afterEach(() => {
  while (openHandles.length > 0) {
    openHandles.pop()?.close();
  }
});

describe('pricing seed & compute equivalents (spec §3.1)', () => {
  test('re-exports pricing APIs from @hs/core index', () => {
    expect(coreIndex.PRICE_TABLE_VERSION_2026_12_01).toBe(PRICE_TABLE_VERSION_2026_12_01);
    expect(coreIndex.PRICE_TABLE_2026_12_01).toBe(PRICE_TABLE_2026_12_01);
    expect(coreIndex.SPEED_MULTIPLIERS).toBe(SPEED_MULTIPLIERS);
    expect(coreIndex.seedDefaultPriceTables).toBe(seedDefaultPriceTables);
    expect(coreIndex.resolvePriceRate).toBe(resolvePriceRate);
    expect(coreIndex.computeApiEquivalentUsd).toBe(computeApiEquivalentUsd);
    expect(coreIndex.computeCreditEquivalent).toBe(computeCreditEquivalent);
  });

  test('Haiku cacheRead is 0.01 USD/1M (<=100K) and 0.05 USD/1M (>100K)', () => {
    const shortRes = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({ cacheRead: 100_000 }),
    });

    expect(shortRes.metric).toBe('api_equivalent_usd');
    expect(shortRes.estimate).toBe(true);
    expect(shortRes.missing).toBeNull();
    expect(shortRes.priceTableVersion).toBe('2026-12-01');
    expect(shortRes.contextTier).toBe('le_100k');
    expect(shortRes.rates?.cacheRead).toBe(0.01);
    expect(shortRes.usd).toBe(0.001);

    // Explicit contextTokens <= 100K with 1M cacheRead tokens verifies exact 0.01 USD/1M rate
    const shortPerMtok = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({ cacheRead: 1_000_000 }),
      contextTokens: 100_000,
    });
    expect(shortPerMtok.contextTier).toBe('le_100k');
    expect(shortPerMtok.rates?.cacheRead).toBe(0.01);
    expect(shortPerMtok.usd).toBe(0.01);

    // Boundary: 100_001 tokens triggers >100K tier
    const longBoundary = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({ cacheRead: 100_001 }),
    });
    expect(longBoundary.contextTier).toBe('gt_100k');
    expect(longBoundary.rates?.cacheRead).toBe(0.05);

    const longPerMtok = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({ cacheRead: 1_000_000 }),
    });
    expect(longPerMtok.contextTier).toBe('gt_100k');
    expect(longPerMtok.rates?.cacheRead).toBe(0.05);
    expect(longPerMtok.usd).toBe(0.05);
  });

  test('Haiku short vs long context covers input, cache_write 5m/1h, and output', () => {
    const short5m = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({
        input: 20_000,
        cacheRead: 40_000,
        cacheWrite: 40_000,
        output: 10_000,
      }),
      cacheWriteTtl: '5m',
    });
    // totalIn = 100_000 => le_100k
    // 0.02*0.10 + 0.04*0.01 + 0.04*0.125 + 0.01*0.50 = 0.002 + 0.0004 + 0.005 + 0.005 = 0.0124
    expect(short5m.contextTier).toBe('le_100k');
    expect(short5m.usd).toBe(0.0124);
    expect(short5m.rates).toEqual({
      input: 0.1,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      cacheWrite5m: 0.125,
      cacheWrite1h: null,
      output: 0.5,
    });

    const long1h = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      usage: makeUsage({
        input: 100_000,
        cacheRead: 50_000,
        cacheWrite: 50_000,
        output: 20_000,
      }),
      cacheWriteTtl: '1h',
    });
    // totalIn = 200_000 => gt_100k
    // 0.10*0.50 + 0.05*0.05 + 0.05*1.00 + 0.02*2.50 = 0.05 + 0.0025 + 0.05 + 0.05 = 0.1525
    expect(long1h.contextTier).toBe('gt_100k');
    expect(long1h.usd).toBe(0.1525);
    expect(long1h.rates?.cacheWrite1h).toBe(1.0);
  });

  test('Astra input is 16.0 USD/1M (>272K) and cacheRead is 0.40 USD/1M (<=272K)', () => {
    const longInput = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ input: 1_000_000 }),
    });
    expect(longInput.missing).toBeNull();
    expect(longInput.contextTier).toBe('gt_272k');
    expect(longInput.rates?.input).toBe(16.0);
    expect(longInput.usd).toBe(16.0);

    // Exact boundary 272_000 vs 272_001
    const atBoundary = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ input: 272_000 }),
    });
    expect(atBoundary.contextTier).toBe('le_272k');
    expect(atBoundary.rates?.input).toBe(8.0);

    const overBoundary = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ input: 272_001 }),
    });
    expect(overBoundary.contextTier).toBe('gt_272k');
    expect(overBoundary.rates?.input).toBe(16.0);

    const shortCacheRead = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ cacheRead: 272_000 }),
    });
    expect(shortCacheRead.contextTier).toBe('le_272k');
    expect(shortCacheRead.rates?.cacheRead).toBe(0.4);
    expect(shortCacheRead.usd).toBe(0.1088);

    // Explicit contextTokens <= 272K with 1M cacheRead gives exact 0.40
    const shortCacheReadPerMtok = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ cacheRead: 1_000_000 }),
      contextTokens: 272_000,
    });
    expect(shortCacheReadPerMtok.contextTier).toBe('le_272k');
    expect(shortCacheReadPerMtok.rates?.cacheRead).toBe(0.4);
    expect(shortCacheReadPerMtok.usd).toBe(0.4);

    // >272K doubles cacheRead to 0.80, while output remains 40.00
    const longCacheAndOutput = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ cacheRead: 1_000_000, output: 1_000_000 }),
    });
    expect(longCacheAndOutput.contextTier).toBe('gt_272k');
    expect(longCacheAndOutput.rates?.cacheRead).toBe(0.8);
    expect(longCacheAndOutput.rates?.output).toBe(40.0);
    expect(longCacheAndOutput.usd).toBe(40.8);
  });

  test('Sol credit equivalent is 250 (standard), [500, 625] (fast), and [1500, 2000] (ultrafast)', () => {
    const usage = makeUsage({ output: 1_000_000 });

    const std = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage,
      speed: 'standard',
    });
    expect(std.metric).toBe('credit_equivalent');
    expect(std.estimate).toBe(true);
    expect(std.missing).toBeNull();
    expect(std.priceTableVersion).toBe('2026-12-01');
    expect(std.baseCredits).toBe(250);
    expect(std.credits).toBe(250);
    expect(std.range).toEqual([250, 250]);
    expect(std.multiplier).toEqual({ min: 1, max: 1 });

    const fast = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage,
      speed: 'fast',
    });
    expect(fast.missing).toBeNull();
    expect(fast.baseCredits).toBe(250);
    expect(fast.credits).toBeNull();
    expect(fast.range).toEqual([500, 625]);
    expect(fast.multiplier).toEqual({ min: 2, max: 2.5 });

    const ultrafast = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage,
      speed: 'ultrafast',
    });
    expect(ultrafast.missing).toBeNull();
    expect(ultrafast.baseCredits).toBe(250);
    expect(ultrafast.credits).toBeNull();
    expect(ultrafast.range).toEqual([1500, 2000]);
    expect(ultrafast.multiplier).toEqual({ min: 6, max: 8 });
  });

  test('model without price returns usd: null + missing (never 0, never throws)', () => {
    const unknown = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-nonexistent-9',
      usage: makeUsage({ input: 5_000, output: 1_000 }),
    });
    expect(unknown.metric).toBe('api_equivalent_usd');
    expect(unknown.estimate).toBe(true);
    expect(unknown.usd).toBeNull();
    expect(unknown.rates).toBeNull();
    expect(unknown.breakdown).toBeNull();
    expect(unknown.missing).toEqual({
      provider: 'claude',
      nativeModelId: 'claude-nonexistent-9',
      unit: 'usd_per_mtok',
      reason: 'model_not_found',
      missingOps: ['input', 'output'],
      contextTier: null,
      version: null,
    });

    // Even with zero tokens, an unknown model must NOT return usd: 0
    const unknownZero = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-unknown-x',
      usage: makeUsage(),
    });
    expect(unknownZero.usd).toBeNull();
    expect(unknownZero.missing?.reason).toBe('model_not_found');

    // Known model without cache_write rate (Fable) returns missing when cacheWrite > 0
    const fableMissingWrite = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-fable-5-2',
      usage: makeUsage({ input: 1_000, cacheWrite: 500, output: 100 }),
    });
    expect(fableMissingWrite.usd).toBeNull();
    expect(fableMissingWrite.missing?.reason).toBe('rate_missing');
    expect(fableMissingWrite.missing?.missingOps).toEqual(['cache_write_5m']);

    // Credit equivalent for a model without credit table returns credits: null + missing
    const claudeCredits = computeCreditEquivalent({
      provider: 'claude',
      nativeModelId: 'claude-sonnet-5-5',
      usage: makeUsage({ input: 10_000, output: 1_000 }),
    });
    expect(claudeCredits.credits).toBeNull();
    expect(claudeCredits.range).toBeNull();
    expect(claudeCredits.missing?.reason).toBe('model_not_found');
    expect(claudeCredits.missing?.unit).toBe('credits_per_mtok');
  });

  test('all spec §3.1 models compute exact USD and credit rates', () => {
    // Claude Sonnet 5.5 (with 5m + 1h cacheWriteBreakdown)
    const sonnet = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-sonnet-5-5',
      usage: makeUsage({
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 2_000_000,
        output: 1_000_000,
      }),
      cacheWriteBreakdown: { ttl5m: 1_000_000, ttl1h: 1_000_000 },
    });
    // 2.00 + 0.10 + (2.50 + 4.00) + 10.00 = 18.60
    expect(sonnet.usd).toBe(18.6);
    expect(sonnet.breakdown).toEqual({
      inputUsd: 2.0,
      cacheReadUsd: 0.1,
      cacheWriteUsd: 6.5,
      outputUsd: 10.0,
    });

    // Claude Opus 5.5
    const opus = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-opus-5-5',
      usage: makeUsage({
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        output: 1_000_000,
      }),
      cacheWriteTtl: '1h',
    });
    // 4.00 + 0.20 + 8.00 + 20.00 = 32.20
    expect(opus.usd).toBe(32.2);

    // Claude Fable 5.2 (cacheWrite = 0 succeeds)
    const fable = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-fable-5-2',
      usage: makeUsage({ input: 1_000_000, cacheRead: 1_000_000, output: 1_000_000 }),
    });
    // 8.00 + 0.20 + 40.00 = 48.20
    expect(fable.usd).toBe(48.2);

    // Antigravity: Hydrogen, Neon, Carbon
    const hydrogen = computeApiEquivalentUsd({
      provider: 'antigravity',
      nativeModelId: 'gemini-4-hydrogen',
      usage: makeUsage({
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        output: 1_000_000,
      }),
    });
    // 1.50 + 0.075 + 1.875 + 7.50 = 10.95
    expect(hydrogen.usd).toBe(10.95);

    const neon = computeApiEquivalentUsd({
      provider: 'antigravity',
      nativeModelId: 'gemini-4-neon',
      usage: makeUsage({
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        output: 1_000_000,
      }),
    });
    // 3.00 + 0.15 + 3.75 + 15.00 = 21.90
    expect(neon.usd).toBe(21.9);

    const carbon = computeApiEquivalentUsd({
      provider: 'antigravity',
      nativeModelId: 'gemini-4-carbon',
      usage: makeUsage({
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        output: 1_000_000,
      }),
    });
    // 4.00 + 0.20 + 5.00 + 20.00 = 29.20
    expect(carbon.usd).toBe(29.2);

    // Codex Luna & Terra (<=272K and >272K USD + credits)
    const lunaShortUsd = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6-luna',
      usage: makeUsage({ input: 100_000, cacheRead: 100_000, output: 100_000 }),
    });
    // 0.1*0.10 + 0.1*0.01 + 0.1*0.50 = 0.01 + 0.001 + 0.05 = 0.061
    expect(lunaShortUsd.usd).toBe(0.061);

    const lunaLongCredits = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6-luna',
      usage: makeUsage({ input: 1_000_000, cacheRead: 1_000_000, output: 1_000_000 }),
    });
    // >272K: in 5.0 + cacheRead 0.5 + out 12.5 = 18.0
    expect(lunaLongCredits.contextTier).toBe('gt_272k');
    expect(lunaLongCredits.credits).toBe(18);

    const terraShortCredits = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.1-terra',
      usage: makeUsage({ input: 100_000, cacheRead: 100_000, output: 100_000 }),
    });
    // <=272K: 0.1*25 + 0.1*1.25 + 0.1*125 = 2.5 + 0.125 + 12.5 = 15.125
    expect(terraShortCredits.contextTier).toBe('le_272k');
    expect(terraShortCredits.credits).toBe(15.125);

    const terraLongUsd = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.1-terra',
      usage: makeUsage({ input: 300_000, cacheRead: 100_000, output: 100_000 }),
    });
    // >272K: 0.3*2.00 + 0.1*0.10 + 0.1*5.00 = 0.6 + 0.01 + 0.5 = 1.11
    expect(terraLongUsd.contextTier).toBe('gt_272k');
    expect(terraLongUsd.usd).toBe(1.11);

    const astraShortCredits = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      usage: makeUsage({ input: 100_000, cacheRead: 100_000, output: 100_000 }),
    });
    // <=272K: 0.1*200 + 0.1*10 + 0.1*1000 = 20 + 1 + 100 = 121
    expect(astraShortCredits.credits).toBe(121);
  });

  test('reasoning tokens are informational subset of output and never double-counted', () => {
    const withoutReasoning = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage: makeUsage({ input: 10_000, output: 50_000, reasoning: null }),
    });
    const withReasoning = computeApiEquivalentUsd({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage: makeUsage({ input: 10_000, output: 50_000, reasoning: 40_000 }),
    });
    expect(withReasoning.usd).toBe(withoutReasoning.usd);

    const creditsWithout = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage: makeUsage({ input: 10_000, output: 50_000, reasoning: null }),
    });
    const creditsWith = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage: makeUsage({ input: 10_000, output: 50_000, reasoning: 40_000 }),
    });
    expect(creditsWith.credits).toBe(creditsWithout.credits);
  });

  test('rejects invalid usage or mismatched cacheWriteBreakdown', () => {
    expect(() =>
      computeApiEquivalentUsd({
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ output: 10, reasoning: 11 }),
      }),
    ).toThrow();

    expect(() =>
      computeApiEquivalentUsd({
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ cacheWrite: 1_000 }),
        cacheWriteBreakdown: { ttl5m: 400, ttl1h: 400 },
      }),
    ).toThrow(/cacheWriteBreakdown/i);
  });

  test('seeds SQLite PricingRepo idempotently and supports versioned/date-filtered queries', () => {
    const { repos } = setupInMemoryDb();

    const first = seedDefaultPriceTables(repos.pricing);
    const second = seedDefaultPriceTables(repos.pricing);
    expect(first).toBe(PRICE_TABLE_2026_12_01.length);
    expect(second).toBe(PRICE_TABLE_2026_12_01.length);
    expect(repos.pricing.listByVersion(PRICE_TABLE_VERSION_2026_12_01)).toHaveLength(
      PRICE_TABLE_2026_12_01.length,
    );

    // Repo-backed computations match spec values
    const haikuShort = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-haiku-5-5',
        usage: makeUsage({ cacheRead: 100_000 }),
      },
      repos.pricing,
    );
    expect(haikuShort.usd).toBe(0.001);
    expect(haikuShort.rates?.cacheRead).toBe(0.01);

    const solFast = computeCreditEquivalent(
      {
        provider: 'codex',
        nativeModelId: 'gpt-6.2-sol',
        usage: makeUsage({ output: 1_000_000 }),
        speed: 'fast',
      },
      repos.pricing,
    );
    expect(solFast.range).toEqual([500, 625]);

    // Historical reproducibility: add a future 2027-01-01 price revision for Sonnet
    const sonnet2026 = repos.pricing.findRate({
      provider: 'claude',
      nativeModelId: 'claude-sonnet-5-5',
      opType: 'input',
      version: '2026-12-01',
    });
    expect(sonnet2026).not.toBeNull();
    if (sonnet2026) {
      repos.pricing.upsertRates([
        { ...sonnet2026, effectiveTo: '2027-01-01' },
        {
          ...sonnet2026,
          effectiveFrom: '2027-01-01',
          effectiveTo: null,
          price: 1.5,
          priceTableVersion: '2027-01-01',
        },
      ]);
    }

    const oldByVersion = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ input: 1_000_000 }),
        version: '2026-12-01',
      },
      repos.pricing,
    );
    expect(oldByVersion.usd).toBe(2.0);
    expect(oldByVersion.priceTableVersion).toBe('2026-12-01');

    const oldByDate = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ input: 1_000_000 }),
        at: '2026-12-15',
      },
      repos.pricing,
    );
    expect(oldByDate.usd).toBe(2.0);
    expect(oldByDate.priceTableVersion).toBe('2026-12-01');

    const newByDate = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ input: 1_000_000 }),
        at: '2027-01-15',
      },
      repos.pricing,
    );
    expect(newByDate.usd).toBe(1.5);
    expect(newByDate.priceTableVersion).toBe('2027-01-01');

    // Boundary: effectiveTo is exclusive (half-open [effectiveFrom, effectiveTo))
    const exactBoundary = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-sonnet-5-5',
        usage: makeUsage({ input: 1_000_000 }),
        at: '2027-01-01',
      },
      repos.pricing,
    );
    expect(exactBoundary.usd).toBe(1.5);
    expect(exactBoundary.priceTableVersion).toBe('2027-01-01');
  });

  test('resolvePriceRate, zero-usage known model, incomplete tier table, and Codex cacheWrite missing', () => {
    // resolvePriceRate directly checks tier boundaries
    const haikuShort = resolvePriceRate({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      contextTokens: 100_000,
    });
    expect(haikuShort?.price).toBe(0.01);
    expect(haikuShort?.contextTier).toBe('le_100k');

    const haikuLong = resolvePriceRate({
      provider: 'claude',
      nativeModelId: 'claude-haiku-5-5',
      opType: 'cache_read',
      unit: 'usd_per_mtok',
      contextTokens: 100_001,
    });
    expect(haikuLong?.price).toBe(0.05);
    expect(haikuLong?.contextTier).toBe('gt_100k');

    expect(
      resolvePriceRate({
        provider: 'codex',
        nativeModelId: 'gpt-missing',
        opType: 'input',
        unit: 'usd_per_mtok',
        contextTokens: 10_000,
      }),
    ).toBeNull();

    // Known model with all-zero usage yields usd: 0 (distinct from unknown model -> usd: null)
    const zeroKnown = computeApiEquivalentUsd({
      provider: 'claude',
      nativeModelId: 'claude-sonnet-5-5',
      usage: makeUsage(),
    });
    expect(zeroKnown.usd).toBe(0);
    expect(zeroKnown.missing).toBeNull();
    expect(zeroKnown.priceTableVersion).toBe('2026-12-01');

    // Codex model with cacheWrite > 0 reports missing rate instead of silently billing 0
    const codexWriteCredits = computeCreditEquivalent({
      provider: 'codex',
      nativeModelId: 'gpt-6.2-sol',
      usage: makeUsage({ cacheWrite: 10_000, output: 1_000 }),
    });
    expect(codexWriteCredits.credits).toBeNull();
    expect(codexWriteCredits.range).toBeNull();
    expect(codexWriteCredits.missing?.reason).toBe('rate_missing');
    expect(codexWriteCredits.missing?.missingOps).toEqual(['cache_write']);

    // Incomplete custom table missing gt_100k never falls back to le_100k or 0
    const onlyShortHaiku = PRICE_TABLE_2026_12_01.filter(
      (r) => r.nativeModelId === 'claude-haiku-5-5' && r.contextTier === 'le_100k',
    );
    const missingLongTier = computeApiEquivalentUsd(
      {
        provider: 'claude',
        nativeModelId: 'claude-haiku-5-5',
        usage: makeUsage({ cacheRead: 150_000 }),
      },
      onlyShortHaiku,
    );
    expect(missingLongTier.usd).toBeNull();
    expect(missingLongTier.missing?.reason).toBe('rate_missing');
    expect(missingLongTier.missing?.contextTier).toBe('gt_100k');
    expect(missingLongTier.missing?.missingOps).toEqual(['cache_read']);
  });
});

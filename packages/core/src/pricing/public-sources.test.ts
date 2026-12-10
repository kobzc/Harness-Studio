import { describe, expect, test } from 'vitest';
import { resolvePriceRate } from './compute.js';
import {
  mergePublicRates,
  parseAstraPrices,
  parseBenchmarks,
  parseCodexCredits,
} from './public-sources.js';
import { PRICE_TABLE_2026_12_01 } from './seed-2026-12-01.js';

const today = '2026-12-10';
const table = (header: string[], rows: string[][]) =>
  `<table><tr>${header.map((x) => `<th>${x}</th>`).join('')}</tr>${rows
    .map((row) => `<tr>${row.map((x) => `<td>${x}</td>`).join('')}</tr>`)
    .join('')}</table>`;

describe('official public evidence', () => {
  test('keeps credit and USD rates separate and rejects a unit change', () => {
    const header = [
      'Credits per 1M tokens',
      'Input Tokens',
      'Cached input tokens',
      'Output Tokens',
    ];
    const html = table(header, [['GPT-6.2 Astra', '200 credits', '10 credits', '1,000 credits']]);
    expect(parseCodexCredits(html).map(({ price, unit }) => [price, unit])).toEqual([
      [200, 'credits_per_mtok'],
      [10, 'credits_per_mtok'],
      [1000, 'credits_per_mtok'],
    ]);
    expect(() => parseCodexCredits(html.replace('200 credits', '$200'))).toThrow(/unit/);
  });

  test('preserves the two output rates after applying official long-context Astra pricing', () => {
    const result = parseAstraPrices(
      [
        'Model ID: `gpt-6.2-astra`',
        '### Text tokens',
        '| Metric | Price | Unit |',
        '| --- | ---: | --- |',
        '| Input | $8 | 1M tokens |',
        '| Cached input | $0.4 | 1M tokens |',
        '| Output | $40 | 1M tokens |',
        '',
        'For requests with more than 272K input tokens, input and cache rates double and output costs 1.5 times the short-context rate.',
      ].join('\n'),
    );
    const rates = mergePublicRates(PRICE_TABLE_2026_12_01, result, today);
    const query = {
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      unit: 'usd_per_mtok',
      at: today,
      opType: 'output',
    } as const;
    expect(resolvePriceRate({ ...query, contextTokens: 272_000 }, rates)?.price).toBe(40);
    expect(resolvePriceRate({ ...query, contextTokens: 272_001 }, rates)?.price).toBe(60);
  });

  test('maps benchmark scores to exact benchmark harness and effort', () => {
    const header = ['RANK', 'MODEL', 'AGENT', 'RESOLUTION RATE', 'RELEASE DATE', 'TOKENS', 'COST'];
    const html = table(header, [
      ['1', 'GPT-6.2 Astra <span>(max)</span>', 'Another harness', '99% ± 0%', '', '', ''],
      ['2', 'GPT-6.2 Astra <span>(max)</span>', 'Codex', '62.1% ± 2.3%', '', '', ''],
      ['3', 'GPT-6.2 Astra <span>(high)</span>', 'Codex', '51% ± 3%', '', '', ''],
    ]);
    expect(parseBenchmarks(html, today)['codex:gpt-6.2-astra']).toMatchObject({
      max: { percent: 62.1, uncertaintyPct: 2.3, setup: 'Codex', capturedOn: today },
      high: { percent: 51 },
    });
    expect(() => parseBenchmarks(html.replace('62.1%', '101%'), today)).toThrow(/rate/);
  });
});

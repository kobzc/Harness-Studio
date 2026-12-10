import type { DispatchTarget, RecommendedTarget } from '@hs/protocol';
import { type DefaultTreeAdapterTypes, parse } from 'parse5';
import type { Repositories } from '../db/repos/index.js';
import type { PriceRateRow } from '../db/repos/pricing.js';
import { PRICE_TABLE_SOURCES } from './seed-2026-12-01.js';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type Benchmark = NonNullable<RecommendedTarget['benchmark']>;
type RateSlot = Pick<
  PriceRateRow,
  'provider' | 'nativeModelId' | 'unit' | 'contextTier' | 'opType'
>;
type Quote = RateSlot & Pick<PriceRateRow, 'price' | 'sourceUrl'>;
const benchmarkUrl = 'https://www.tbench.ai/?efforts=all&version=4.1';
const benchmarkKey = 'terminal_bench_4_1';
const codexModels = {
  'GPT-6.2 Astra': 'gpt-6.2-astra',
  'GPT-6.2 Sol': 'gpt-6.2-sol',
  'GPT-6.1 Terra': 'gpt-6.1-terra',
  'GPT-6 Luna': 'gpt-6-luna',
};
const claudeModels = {
  'Claude Fable 5.2': 'claude-fable-5-2',
  'Claude Opus 5.5': 'claude-opus-5-5',
  'Claude Sonnet 5.5': 'claude-sonnet-5-5',
  'Claude Haiku 5.5': 'claude-haiku-5-5',
};
const geminiModels = {
  'Gemini 4 Carbon': 'gemini-4-carbon',
  'Gemini 4 Hydrogen': 'gemini-4-hydrogen',
  'Gemini 4 Neon': 'gemini-4-neon',
};
const modelName = (names: Record<string, string>, label: string) =>
  Object.hasOwn(names, label) ? names[label] : undefined;
const key = (row: RateSlot) =>
  [row.provider, row.nativeModelId, row.unit, row.contextTier, row.opType].join(':');

function elements(node: Node, tag: string): Element[] {
  if ('tagName' in node && node.tagName === tag) return [node];
  return 'childNodes' in node ? node.childNodes.flatMap((child) => elements(child, tag)) : [];
}

function cell(node: Node): string {
  if ('value' in node) return node.value;
  return 'childNodes' in node ? node.childNodes.map(cell).join('') : '';
}

function htmlRows(html: string, header: string[]) {
  const tables = elements(parse(html), 'table').map((table) =>
    elements(table, 'tr').map((row) =>
      row.childNodes
        .filter((node) => 'tagName' in node && ['th', 'td'].includes(node.tagName))
        .map((node) => cell(node).replace(/\s+/g, ' ').trim()),
    ),
  );
  const matching = tables.filter(([row]) => row?.join('|') === header.join('|'));
  const [table] = matching;
  if (!table || matching.length !== 1) throw new Error('Expected one matching public table.');
  return table.slice(1).filter((row) => row.length === header.length);
}

function markdownRows(markdown: string, header: string[]) {
  const rows = markdown.split(/\r?\n/).map((line) =>
    line.startsWith('|')
      ? line
          .split('|')
          .slice(1, -1)
          .map((column) => column.trim())
      : [],
  );
  const start = rows.findIndex((row) => row.join('|') === header.join('|'));
  if (start === -1) throw new Error('Expected a matching Markdown table.');
  const end = rows.findIndex((row, i) => i > start && row.length === 0);
  return rows.slice(start + 2, end === -1 ? undefined : end);
}

function amount(value: string | undefined, pattern: RegExp) {
  const digits = pattern.exec(value ?? '')?.[1];
  const rate = digits ? Number(digits.replace(/,/g, '')) : NaN;
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1_000_000)
    throw new Error('Unexpected price unit or value.');
  return rate;
}

export function parseCodexCredits(html: string): Quote[] {
  const rows = htmlRows(html, [
    'Credits per 1M tokens',
    'Input Tokens',
    'Cached input tokens',
    'Output Tokens',
  ]);
  return rows.flatMap(([label, input, cache, output]) => {
    const nativeModelId = modelName(codexModels, label ?? '');
    if (!nativeModelId) return [];
    const base = {
      provider: 'codex',
      nativeModelId,
      unit: 'credits_per_mtok',
      sourceUrl: PRICE_TABLE_SOURCES.codex,
    } as const;
    const credit = (value: string | undefined) => amount(value, /^([\d,]+(?:\.\d+)?) credits$/);
    return [
      { ...base, opType: 'input', contextTier: 'le_272k', price: credit(input) },
      { ...base, opType: 'cache_read', contextTier: 'le_272k', price: credit(cache) },
      { ...base, opType: 'output', contextTier: 'all', price: credit(output) },
    ];
  });
}

export function parseClaudePrices(markdown: string): Quote[] {
  const rows = markdownRows(markdown, [
    'Model',
    'Base input tokens',
    '5m cache writes',
    '1h cache writes',
    'Cache hits and refreshes',
    'Output tokens',
  ]);
  const ops = ['input', 'cache_write_5m', 'cache_write_1h', 'cache_read', 'output'] as const;
  return rows.flatMap(([label = '', ...values]) => {
    const tier = / \(for prompts (up to|over) 100,000 tokens\)$/.exec(label);
    const nativeModelId = modelName(claudeModels, tier ? label.slice(0, tier.index) : label);
    if (!nativeModelId) return [];
    if ((nativeModelId === 'claude-haiku-5-5') !== !!tier || values.length !== ops.length)
      throw new Error('Expected Claude token tiers.');
    return ops.flatMap((opType, index) =>
      nativeModelId === 'claude-fable-5-2' && opType.startsWith('cache_write_')
        ? []
        : [
            {
              provider: 'claude',
              nativeModelId,
              unit: 'usd_per_mtok',
              contextTier: tier ? (tier[1] === 'over' ? 'gt_100k' : 'le_100k') : 'all',
              opType,
              sourceUrl: PRICE_TABLE_SOURCES.claude,
              price: amount(values[index], /^\$([\d,]+(?:\.\d+)?) \/ MTok(?:<sup>\d+<\/sup>)?$/),
            },
          ],
    );
  });
}

export function parseAstraPrices(markdown: string): Quote[] {
  if (
    !markdown.includes('Model ID: `gpt-6.2-astra`') ||
    !markdown.includes(
      'more than 272K input tokens, input and cache rates double and output costs 1.5 times',
    )
  )
    throw new Error('Expected Astra long context pricing.');
  const rows = markdownRows(markdown.split('### Text tokens')[1] ?? '', [
    'Metric',
    'Price',
    'Unit',
  ]);
  const labels = { Input: 'input', 'Cached input': 'cache_read', Output: 'output' } as const;
  return Object.entries(labels).flatMap(([label, opType]) => {
    const matching = rows.filter((row) => row[0] === label && row[2] === '1M tokens');
    if (matching.length !== 1) throw new Error('Expected a single Astra text token rate.');
    const price = amount(matching[0]?.[1], /^\$([\d,]+(?:\.\d+)?)$/);
    const base = {
      provider: 'codex',
      nativeModelId: 'gpt-6.2-astra',
      unit: 'usd_per_mtok',
      opType,
      sourceUrl: PRICE_TABLE_SOURCES.codexAstra,
    } as const;
    return [
      { ...base, contextTier: opType === 'output' ? 'all' : 'le_272k', price },
      { ...base, contextTier: 'gt_272k', price: price * (opType === 'output' ? 1.5 : 2) },
    ];
  });
}

const benchmarkSetups = {
  Codex: { provider: 'codex', models: codexModels },
  'Claude Code': {
    provider: 'claude',
    models: Object.fromEntries(
      Object.entries(claudeModels).map(([name, id]) => [name.slice(7), id]),
    ),
  },
  'Antigravity CLI': { provider: 'antigravity', models: geminiModels },
};

export function parseBenchmarks(html: string, capturedOn: string) {
  const rows = htmlRows(html, [
    'RANK',
    'MODEL',
    'AGENT',
    'RESOLUTION RATE',
    'RELEASE DATE',
    'TOKENS',
    'COST',
  ]);
  const result: Record<string, Record<string, Omit<Benchmark, 'sameEffort'>>> = {};
  for (const [, label = '', setup = '', value = ''] of rows) {
    const config = Object.hasOwn(benchmarkSetups, setup)
      ? benchmarkSetups[setup as keyof typeof benchmarkSetups]
      : null;
    const target = /^(.+?)\s*\((none|minimal|low|medium|high|xhigh|max)\)$/.exec(label);
    if (!config || !target?.[1] || !target[2]) continue;
    const model = modelName(config.models, target[1]);
    if (!model) continue;
    const match = /^(\d+(?:\.\d+)?)%\s*±\s*(\d+(?:\.\d+)?)%$/.exec(value);
    if (!match || Number(match[1]) > 100 || Number(match[2]) > 100)
      throw new Error('Unexpected benchmark rate.');
    const effort = target[2];
    const key = `${config.provider}:${model}`;
    const options = result[key] ?? {};
    result[key] = options;
    // Multiple published runs can share a label. Keep the first ranked row.
    options[effort] ??= {
      percent: Number(match[1]),
      uncertaintyPct: Number(match[2]),
      setup,
      effort,
      capturedOn,
      source: benchmarkUrl,
      metric: 'Terminal-Bench 4.1',
    };
  }
  if (Object.keys(result).length === 0) throw new Error('No recognized benchmark rows.');
  return result;
}

export function benchmarkLookup(repos: Repositories) {
  const rows = repos.settings.get<ReturnType<typeof parseBenchmarks>>(benchmarkKey);
  return ({ provider, model, effort }: DispatchTarget): Benchmark | undefined => {
    const options = rows?.[`${provider}:${model}`];
    const row = options && (options[effort ?? ''] ?? Object.values(options)[0]);
    return row && { ...row, sameEffort: row.effort === effort };
  };
}

async function read(url: string, fetcher: typeof fetch) {
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
  if (!response.ok || !response.body) throw new Error('Public source unavailable.');
  const reader = response.body.getReader();
  const blocks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(blocks).toString('utf8');
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) throw new Error('Public source too large.');
      blocks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function loadPublicEvidence(repos: Repositories, today: string, fetcher = fetch) {
  const checks = await Promise.all(
    [
      [PRICE_TABLE_SOURCES.codex, parseCodexCredits, 12] as const,
      [PRICE_TABLE_SOURCES.claude, parseClaudePrices, 23] as const,
      [PRICE_TABLE_SOURCES.codexAstra, parseAstraPrices, 6] as const,
    ].map(async ([url, parser, count]) => {
      try {
        const quotes = parser(await read(`${url}.md`, fetcher));
        if (quotes.length !== count || new Set(quotes.map(key)).size !== count)
          throw new Error('Unexpected number of published rates.');
        return { url, status: 'verified' as const, quotes };
      } catch {
        return { url, status: 'unavailable' as const, quotes: [] };
      }
    }),
  );
  let benchmark: 'verified' | 'unavailable' = 'unavailable';
  try {
    repos.settings.set(benchmarkKey, parseBenchmarks(await read(benchmarkUrl, fetcher), today));
    benchmark = 'verified';
  } catch {
    // Keep the last verified leaderboard on a format or network failure.
  }
  repos.settings.set('public_evidence_check', {
    at: today,
    sources: [
      ...checks.map(({ url, status }) => ({ url, status })),
      { url: benchmarkUrl, status: benchmark },
    ],
  });
  return checks.flatMap(({ quotes }) => quotes);
}

export function mergePublicRates(
  current: readonly PriceRateRow[],
  quotes: readonly Quote[],
  today: string,
) {
  const resolved = new Map(current.map((row) => [key(row), row]));
  const revised = new Set<string>();
  const operation = ({ provider, nativeModelId, unit, opType }: RateSlot) =>
    [provider, nativeModelId, unit, opType].join(':');
  for (const quote of quotes) {
    const existing = resolved.get(key(quote));
    const base = existing ?? resolved.get(key({ ...quote, contextTier: 'all' }));
    if (
      !base ||
      (existing && existing.price === quote.price && existing.sourceUrl === quote.sourceUrl)
    )
      continue;
    resolved.set(key(quote), { ...base, ...quote, effectiveFrom: today });
    revised.add(operation(quote));
  }
  // The resolver selects the newest effective date per operation across all tiers.
  return [...resolved.values()].map((row) =>
    revised.has(operation(row)) ? { ...row, effectiveFrom: today } : row,
  );
}

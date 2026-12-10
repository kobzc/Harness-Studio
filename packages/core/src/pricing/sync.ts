import { createHash } from 'node:crypto';
import { ProviderIdSchema } from '@hs/protocol';
import { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';
import {
  PRICE_CONTEXT_TIERS,
  PRICE_OP_TYPES,
  PRICE_UNITS,
  type PriceRateRow,
} from '../db/repos/pricing.js';
import { loadPublicEvidence, mergePublicRates } from './public-sources.js';
import { PRICE_TABLE_SOURCES, PRICE_TABLE_VERSION_2026_12_01 } from './seed-2026-12-01.js';

const endpoint =
  'https://api.github.com/repos/kobzc/Harness-Studio/contents/catalog/prices.json?ref=v0.1-r%2Fstabilize';
const maxBytes = 1024 * 1024;
const date = z.iso.date();
const identifiers = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/i);
const sources = {
  codex: new Set<string>([PRICE_TABLE_SOURCES.codex, PRICE_TABLE_SOURCES.codexAstra]),
  claude: new Set<string>([PRICE_TABLE_SOURCES.claude]),
  antigravity: new Set<string>([PRICE_TABLE_SOURCES.antigravity]),
};
const rate = z.strictObject({
  provider: ProviderIdSchema,
  nativeModelId: identifiers,
  effectiveFrom: date,
  effectiveTo: date.nullable(),
  contextTier: z.enum(PRICE_CONTEXT_TIERS),
  tierMaxTokens: z.int().positive().nullable(),
  opType: z.enum(PRICE_OP_TYPES),
  unit: z.enum(PRICE_UNITS),
  price: z.number().finite().nonnegative(),
  priceTableVersion: identifiers,
  sourceUrl: z.url(),
});
const manifest = z.strictObject({
  schema: z.literal(1),
  version: identifiers,
  checkedOn: date,
  retired: z
    .array(z.strictObject({ provider: ProviderIdSchema, model: identifiers, at: date }))
    .max(100),
  rates: z.array(rate).min(1).max(1500),
  contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const selected = 'price_snapshot_selected';
export const seedPriceVersion = PRICE_TABLE_VERSION_2026_12_01;
const tierMax: Partial<Record<PriceRateRow['contextTier'], number>> = {
  le_100k: 100000,
  le_272k: 272000,
};
const group = (r: PriceRateRow) => `${r.provider}:${r.nativeModelId}:${r.unit}:${r.contextTier}`;
const identity = (r: PriceRateRow) => `${r.provider}:${r.nativeModelId}`;
export const activePriceVersion = (repos: Repositories) =>
  repos.settings.get<string>(selected) ?? seedPriceVersion;

export function verifyPriceManifest(
  raw: unknown,
  previous: readonly PriceRateRow[],
  today: string,
) {
  const data = manifest.parse(raw);
  const { contentSha256, ...payload } = data;
  if (contentSha256 !== sha256(JSON.stringify(payload)) || data.checkedOn > today)
    throw new Error('Invalid price manifest digest or date.');
  const entries = new Set<string>();
  for (const row of data.rates) {
    const key = `${group(row)}:${row.opType}`;
    if (
      entries.has(key) ||
      !sources[row.provider].has(row.sourceUrl) ||
      row.effectiveTo !== null ||
      row.effectiveFrom > data.checkedOn ||
      row.priceTableVersion !== data.version ||
      row.tierMaxTokens !== (tierMax[row.contextTier] ?? null)
    )
      throw new Error('Unapproved or duplicated price rate.');
    entries.add(key);
  }
  const models = new Set(data.rates.map(identity));
  const retired = new Set(
    data.retired.map((model) => {
      if (model.at > today) throw new Error('Price retirement is not effective.');
      return `${model.provider}:${model.model}`;
    }),
  );
  for (const row of previous) {
    if (
      !models.has(identity(row))
        ? !retired.has(identity(row))
        : !entries.has(`${group(row)}:${row.opType}`)
    )
      throw new Error('A model or required operation was removed without coverage.');
  }
  for (const row of data.rates) {
    const has = (op: string) =>
      entries.has(`${group(row)}:${op}`) ||
      entries.has(`${group({ ...row, contextTier: 'all' })}:${op}`);
    if (
      !has('input') &&
      !data.rates.some(
        (value) =>
          identity(value) === identity(row) && value.unit === row.unit && value.opType === 'input',
      )
    )
      throw new Error('Missing input price.');
    if (
      !data.rates.some(
        (value) =>
          identity(value) === identity(row) && value.unit === row.unit && value.opType === 'output',
      )
    )
      throw new Error('Missing output price.');
  }
  return data;
}

async function readJson(response: Response) {
  if (!response.ok || !response.body) throw new Error('Price publisher unavailable.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error('Price publisher response too large.');
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
}

const blob = z.object({
  type: z.literal('file'),
  path: z.literal('catalog/prices.json'),
  encoding: z.literal('base64'),
  content: z.string().max(maxBytes),
  sha: z.string().regex(/^[a-f0-9]{40}$/),
});

export async function loadPriceManifest(fetcher = fetch) {
  const response = await fetcher(endpoint, {
    redirect: 'error',
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10_000),
  });
  const body = blob.parse(await readJson(response));
  const content = Buffer.from(body.content, 'base64');
  // GitHub authenticates the fixed publisher via TLS and the repository path. The Git
  // blob ID and manifest SHA-256 bind the returned bytes and the normalized data.
  const hash = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
  if (hash !== body.sha) throw new Error('Price blob failed integrity checks.');
  return JSON.parse(content.toString('utf8')) as unknown;
}

export function pricingRates(
  repos: Repositories,
  version = activePriceVersion(repos),
): readonly PriceRateRow[] {
  if (version === seedPriceVersion) return repos.pricing.listByVersion(version);
  const row = repos.productRecords.handle.db
    .prepare('SELECT manifest_json FROM pricing_snapshots WHERE version=?')
    .get(version);
  return row ? manifest.parse(JSON.parse(String(row.manifest_json))).rates : [];
}

export class PriceCatalog {
  private running?: Promise<void>;
  private readonly repos: Repositories;
  private readonly load: typeof loadPriceManifest;

  constructor(repos: Repositories, load = loadPriceManifest) {
    this.repos = repos;
    this.load = load;
  }

  status() {
    return {
      activeVersion: activePriceVersion(this.repos),
      versions: [
        seedPriceVersion,
        ...this.repos.productRecords.handle.db
          .prepare(
            'SELECT version FROM pricing_snapshots WHERE version != ? ORDER BY checked_at DESC',
          )
          .all(seedPriceVersion)
          .map((row) => String(row.version)),
      ],
      lastCheck: this.repos.settings.get<{
        at: string;
        status: 'updated' | 'no_change' | 'failed_network' | 'failed_validation' | 'offline';
      }>('price_snapshot_check'),
      publicCheck: this.repos.settings.get<{
        at: string;
        sources: { url: string; status: 'verified' | 'unavailable' }[];
      }>('public_evidence_check'),
    };
  }

  refresh() {
    if (this.running) return this.running;
    const work = this.refreshOnce()
      .then(async () => {
        if (
          this.load !== loadPriceManifest ||
          process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1'
        )
          return;
        await this.refreshPublic();
      })
      .finally(() => {
        this.running = undefined;
      });
    this.running = work;
    return work;
  }

  private async refreshOnce() {
    const at = new Date().toISOString();
    const mark = (status: NonNullable<ReturnType<PriceCatalog['status']>['lastCheck']>['status']) =>
      this.repos.settings.set('price_snapshot_check', { at, status });
    if (process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1') {
      mark('offline');
      return;
    }
    let raw: unknown;
    try {
      raw = await this.load();
    } catch {
      mark('failed_network');
      return;
    }
    const handle = this.repos.productRecords.handle;
    try {
      const db = handle.db;
      const current = this.repos.settings.get<string>('price_publisher_latest') ?? seedPriceVersion;
      const data = verifyPriceManifest(raw, pricingRates(this.repos, current), at.slice(0, 10));
      handle.transaction(() => {
        const known = db
          .prepare('SELECT content_hash FROM pricing_snapshots WHERE version=?')
          .get(data.version);
        if (known && known.content_hash !== data.contentSha256)
          throw new Error('Attempt to replace an immutable price version.');
        if (data.version === seedPriceVersion) {
          const seed = this.repos.pricing.listByVersion(seedPriceVersion);
          const keys = (rates: readonly PriceRateRow[]) =>
            rates.map((row) => JSON.stringify(row)).sort();
          if (JSON.stringify(keys(seed)) !== JSON.stringify(keys(data.rates)))
            throw new Error('Attempt to replace the bundled rate table.');
        }
        const newest = current;
        if (newest !== seedPriceVersion) {
          const prior = db
            .prepare(
              "SELECT json_extract(manifest_json,'$.checkedOn') AS date FROM pricing_snapshots WHERE version=?",
            )
            .get(newest);
          if (prior && String(prior.date) > data.checkedOn)
            throw new Error('Price snapshot replay.');
        }
        if (!known && data.version !== seedPriceVersion) {
          db.prepare('INSERT INTO pricing_snapshots VALUES (?,?,?,?)').run(
            data.version,
            data.contentSha256,
            at,
            JSON.stringify(data),
          );
          this.repos.settings.set('price_publisher_latest', data.version);
          this.repos.settings.set('price_snapshot_latest', data.version);
          if (!this.repos.settings.get<boolean>('price_snapshot_pinned')) {
            this.repos.settings.set(selected, data.version);
          }
          mark('updated');
        } else {
          mark('no_change');
        }
      });
    } catch {
      mark('failed_validation');
    }
  }

  private async refreshPublic() {
    const at = new Date().toISOString();
    const today = at.slice(0, 10);
    const quotes = await loadPublicEvidence(this.repos, today);
    const handle = this.repos.productRecords.handle;
    handle.transaction(() => {
      const latest = this.repos.settings.get<string>('price_snapshot_latest') ?? seedPriceVersion;
      const current = pricingRates(this.repos, latest);
      const rates = mergePublicRates(current, quotes, today);
      if (rates.length === current.length && rates.every((row, index) => row === current[index]))
        return;
      const version = `public-${today}-${sha256(JSON.stringify(rates)).slice(0, 12)}`;
      const payload = {
        schema: 1,
        version,
        checkedOn: today,
        retired: [],
        rates: rates.map((row) => ({ ...row, priceTableVersion: version })),
      };
      const data = verifyPriceManifest(
        { ...payload, contentSha256: sha256(JSON.stringify(payload)) },
        current,
        today,
      );
      handle.db
        .prepare('INSERT OR IGNORE INTO pricing_snapshots VALUES (?,?,?,?)')
        .run(version, data.contentSha256, at, JSON.stringify(data));
      this.repos.settings.set('price_snapshot_latest', version);
      if (!this.repos.settings.get<boolean>('price_snapshot_pinned'))
        this.repos.settings.set(selected, version);
    });
  }

  use(version: string) {
    if (!this.status().versions.includes(version)) throw new Error('Unknown price snapshot.');
    this.repos.productRecords.handle.transaction(() => {
      this.repos.settings.set(selected, version);
      const latest = this.repos.settings.get<string>('price_snapshot_latest') ?? seedPriceVersion;
      this.repos.settings.set('price_snapshot_pinned', version !== latest);
    });
    return this.status();
  }
}

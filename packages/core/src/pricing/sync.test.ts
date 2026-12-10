import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { openDatabase } from '../db/sqlite.js';
import { PRICE_TABLE_2026_12_01, seedDefaultPriceTables } from './seed-2026-12-01.js';
import { loadPriceManifest, PriceCatalog, pricingRates, verifyPriceManifest } from './sync.js';

const bundled = JSON.parse(
  readFileSync(new URL('../../../../catalog/prices.json', import.meta.url), 'utf8'),
);
const revised = (price: number) => {
  const data = {
    schema: 1,
    version: '2026-12-02',
    checkedOn: '2026-12-02',
    retired: [],
    rates: PRICE_TABLE_2026_12_01.map((rate, index) => ({
      ...rate,
      price: index === 0 ? price : rate.price,
      priceTableVersion: '2026-12-02',
    })),
  };
  return {
    ...data,
    contentSha256: createHash('sha256').update(JSON.stringify(data)).digest('hex'),
  };
};

describe('price publication contract', () => {
  it('validates the bundled publisher file and fixed-repository transport with no redirects', async () => {
    expect(verifyPriceManifest(bundled, PRICE_TABLE_2026_12_01, '2026-12-10').version).toBe(
      '2026-12-01',
    );
    const content = Buffer.from(JSON.stringify(bundled));
    const sha = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
    const reply = {
      type: 'file',
      path: 'catalog/prices.json',
      encoding: 'base64',
      content: content.toString('base64'),
      sha,
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(reply))
      .mockResolvedValueOnce(Response.json({ ...reply, sha: '0'.repeat(40) }));
    await expect(loadPriceManifest(fetcher)).resolves.toMatchObject({ version: '2026-12-01' });
    expect(fetcher.mock.calls[0]?.[0]).toMatch(
      /^https:\/\/api\.github\.com\/repos\/kobzc\/Harness-Studio\/contents\//,
    );
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
    await expect(loadPriceManifest(fetcher)).rejects.toThrow('integrity');
  });

  it('keeps immutable versions, handles rollback and rejects altered data', async () => {
    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const repos = createRepositories(db);
      seedDefaultPriceTables(repos.pricing);
      let source: unknown = revised(4);
      const pricing = new PriceCatalog(repos, async () => source);
      await pricing.refresh();
      expect(pricing.status().activeVersion).toBe('2026-12-02');
      expect(pricingRates(repos)[0]?.price).toBe(4);
      pricing.use('2026-12-01');
      await pricing.refresh();
      expect(pricing.status().activeVersion).toBe('2026-12-01');
      expect(pricing.status().lastCheck?.status).toBe('no_change');
      source = revised(8);
      await pricing.refresh();
      expect(pricing.status().lastCheck?.status).toBe('failed_validation');
      expect(pricingRates(repos, '2026-12-02')[0]?.price).toBe(4);
    } finally {
      db.close();
    }
  });
});

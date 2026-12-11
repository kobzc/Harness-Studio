import type { ProviderId } from '@hs/protocol';
import {
  OFFICIAL_PROVIDER_MANIFESTS,
  type ProviderAdapterManifest,
  ProviderAdapterManifestSchema,
  ProviderIdSchema,
  type ProviderSlug,
} from '@hs/protocol';
import type { OperationalAdapter } from '../adapters/operational/contracts.js';
import type { QuotaReader } from '../telemetry/quota/reader.js';

interface Registration {
  manifest: ProviderAdapterManifest;
  quota?: QuotaReader;
  adapter?: OperationalAdapter;
}

export class ProviderRegistry {
  private readonly entries = new Map<ProviderSlug, Registration>();

  constructor(readers: Partial<Record<ProviderSlug, QuotaReader>> = {}) {
    for (const manifest of OFFICIAL_PROVIDER_MANIFESTS)
      this.register(manifest, readers[manifest.id]);
    for (const [id, label] of [
      ['openbot', 'Openbot'],
      ['grok', 'Grok'],
      ['cursor', 'Cursor'],
    ] as const)
      this.register({
        id,
        label,
        maturity: 'research',
        runtime: null,
        quota: false,
        execution: 'unregistered',
      });
  }

  register(input: ProviderAdapterManifest, quota?: QuotaReader) {
    const manifest = ProviderAdapterManifestSchema.parse(input);
    if (
      this.entries.has(manifest.id) ||
      (quota && (!manifest.quota || quota.providerId !== manifest.id)) ||
      (manifest.maturity === 'official' && !ProviderIdSchema.safeParse(manifest.id).success)
    )
      throw new Error('Invalid or duplicate provider registration.');
    this.entries.set(manifest.id, { manifest: Object.freeze(manifest), quota });
  }

  get(id: ProviderSlug) {
    return this.entries.get(id)?.manifest;
  }

  list() {
    return [...this.entries.values()].map((entry) => entry.manifest);
  }

  readers() {
    return [...this.entries.values()].flatMap(({ manifest, quota }) =>
      quota ? [[manifest.id, quota] as const] : [],
    );
  }

  installExisting(adapter: OperationalAdapter) {
    const entry = this.entries.get(adapter.provider);
    if (
      entry?.manifest.execution !== 'existing_cli' ||
      entry.manifest.runtime !== adapter.runtime ||
      entry.adapter
    )
      throw new Error('Operational adapter does not match the registered native integration.');
    entry.adapter = adapter;
  }

  existingAdapters(): Record<ProviderId, OperationalAdapter> {
    return Object.fromEntries(
      OFFICIAL_PROVIDER_MANIFESTS.map(({ id }) => {
        const adapter = this.entries.get(id)?.adapter;
        if (!adapter) throw new Error('Missing existing provider adapter.');
        return [id, adapter];
      }),
    ) as Record<ProviderId, OperationalAdapter>;
  }
}

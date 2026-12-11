import type { ProviderAdapterManifest, QuotaWindow } from '@hs/protocol';
import { expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { openDatabase } from '../db/sqlite.js';
import { buildSummary } from '../insights/metrics.js';
import { decideRoute } from '../routing/decision.js';
import { RoutingService } from '../routing/service.js';
import { QuotaScheduler } from '../telemetry/quota/scheduler.js';
import { ProviderRegistry } from './registry.js';

const fixture: ProviderAdapterManifest = {
  id: 'test-provider',
  label: 'Fixture provider',
  maturity: 'validated',
  runtime: 'fixture-runtime',
  quota: true,
  execution: 'unregistered',
};
const reading: QuotaWindow = {
  providerId: fixture.id,
  plan: 'unknown',
  bucket: 'fixture',
  window: '5h',
  state: 'observed',
  usedPct: 25,
  remainingFraction: 0.75,
  resetsAt: null,
  readAt: '2026-12-11T12:00:00.000Z',
  reason: null,
  source: 'quota-fixture',
  lastValid: null,
  rawRef: null,
};

it('registers a quota reader and previews a new slug while research and unverified execution stay blocked', async () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const repos = createRepositories(db);
    const registry = new ProviderRegistry();
    registry.register(fixture, {
      providerId: fixture.id,
      read: async () => ({
        providerId: fixture.id,
        plan: 'unknown',
        windows: [reading],
        fromCache: false,
        rawRef: null,
      }),
    });
    expect(() =>
      registry.register({ ...fixture, id: 'future-provider', maturity: 'research' }),
    ).toThrow();
    const scheduler = new QuotaScheduler({ quotaRepo: repos.quota, readers: {}, registry });
    await expect(scheduler.refresh(fixture.id)).resolves.toEqual([reading]);
    expect(buildSummary(repos, registry).quota[fixture.id]).toMatchObject({
      state: 'available',
      value: { remainingFraction: 0.75 },
    });
    expect(buildSummary(repos, registry).quota.grok).toBeUndefined();

    const project = repos.projects.add({ rootPath: process.cwd() });
    const routing = new RoutingService({
      projectsRepo: repos.projects,
      settingsRepo: repos.settings,
      routingPoliciesRepo: repos.routingPolicies,
    });
    const context = {
      project,
      policy: routing.readPolicy(project.id),
      capabilities: [],
      quota: [reading],
      providerRegistry: registry,
      registeredTargets: { [fixture.id]: ['fixture-model'], grok: ['fixture-model'] },
    };
    const request = {
      taskClass: 'N1',
      role: 'implementation',
      scope: 'localized',
      access: 'read_only',
    } as const;
    const target = {
      provider: fixture.id,
      model: 'fixture-model',
      effort: null,
      speed: 'standard',
      serviceTier: null,
    } as const;
    expect(decideRoute(context, { ...request, target })).toMatchObject({
      accepted: false,
      target: { availability: 'unverified' },
      reason: 'coverage_unverified',
    });
    expect(
      decideRoute(context, { ...request, target: { ...target, provider: 'grok' } }),
    ).toMatchObject({
      accepted: false,
      target: { availability: 'blocked' },
      reason: 'target_not_allowed',
    });
  } finally {
    db.close();
  }
});

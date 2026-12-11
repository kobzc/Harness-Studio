import type { PlanId, ProviderConnection, ProviderId } from '@hs/protocol';
import type { AuthorizationScope } from '../adapters/operational/contracts.js';
import { normalizeModelId, PLAN_COVERAGE } from './plans.js';
import type { ContextEvidence, ProviderIdentity } from './provider-context.js';

export const COVERAGE_CATALOG_VERSION = 'adr-0006/2026-12-11';

export function composeCoverage(
  connection: ProviderConnection,
  identity: ProviderIdentity,
  scope: AuthorizationScope | undefined,
  safety: { allowed: boolean; source: string; value: string },
): ContextEvidence {
  const provider: ProviderId = connection.provider;
  const plan: PlanId = identity.plan;
  const rows = connection.quota.filter((window) => window.plan === plan);
  const observedAt = Date.parse(connection.observedAt ?? '');
  const evidence: ContextEvidence = {
    capabilities: [],
    coverage: [],
    quota: rows,
    attestations: [],
    composition: {
      catalogVersion: COVERAGE_CATALOG_VERSION,
      identity: identity.identityKind ?? 'observed',
      observations: [
        { source: identity.source, value: plan, observedAt },
        { source: safety.source, value: safety.value, observedAt },
      ],
    },
  };
  const target = scope?.target;
  if (
    !scope ||
    !target ||
    provider !== target.provider ||
    !target.effort ||
    target.speed !== 'standard' ||
    target.serviceTier !== 'standard' ||
    plan === 'unknown' ||
    identity.mode !== 'subscription'
  )
    return evidence;
  const entry = PLAN_COVERAGE[plan];
  const model = connection.models.find(({ id }) => id === target.model);
  if (
    !model?.efforts.includes(target.effort) ||
    normalizeModelId(provider, target.model) !== target.model ||
    !entry.includedModels.includes(target.model) ||
    (provider === 'antigravity' && !/^gemini-4-(hydrogen|neon|carbon)$/.test(target.model))
  )
    return evidence;
  const action = scope.action ?? 'read_only_session';
  const stamp = { observedAt, expiresAt: observedAt + 300_000 };
  const exact = { ...target, effort: target.effort, serviceTier: 'standard' as const };
  evidence.capabilities.push({
    ...stamp,
    action,
    target: exact,
    effectiveTarget: exact,
    source: connection.runtime,
  });
  evidence.composition?.observations.push({
    source: connection.runtime,
    value: `${target.model}/${target.effort}/standard`,
    observedAt,
  });
  evidence.coverage.push({
    ...stamp,
    action,
    target: exact,
    projectId: scope.projectId,
    projectRoot: scope.projectRoot,
    source: COVERAGE_CATALOG_VERSION,
    verdict: safety.allowed ? 'included' : 'excluded',
    quotaWindows: (['5h', '7d'] as const)
      .filter((window) => !entry.notApplicableWindows.includes(window))
      .map((window) => ({ bucket: provider === 'antigravity' ? 'gemini' : provider, window })),
  });
  return evidence;
}

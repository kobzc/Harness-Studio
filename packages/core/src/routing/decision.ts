import type {
  CapabilityRow,
  DispatchOption,
  DispatchPreview,
  DispatchTarget,
  Project,
  ProviderId,
  QuotaWindow,
  RouteTarget,
  RoutingPolicy,
  TaskClass,
} from '@hs/protocol';
import { checkCoverage } from '../billing/guard.js';

export interface RouteContext {
  project: Project;
  policy: RoutingPolicy;
  capabilities: readonly CapabilityRow[];
  quota: readonly QuotaWindow[];
}

interface Candidate extends RouteTarget {
  provider: ProviderId;
}

function candidatesForClass(
  policy: RoutingPolicy,
  taskClass: TaskClass,
  scope: 'localized' | 'cross_module',
): Candidate[] {
  if (taskClass === 'N0') return [];
  const row = policy.classes[taskClass] ?? policy.classes.N1;
  const order = new Set([...policy.preference, ...policy.allowed_providers]);
  return Array.from(order).flatMap((provider) => {
    const cell = row[provider];
    if (cell === undefined) return [];
    const target = 'localized' in cell ? cell[scope] : cell;
    return [{ provider, ...target }];
  });
}

function asTarget(candidate: Candidate): DispatchTarget {
  return {
    provider: candidate.provider,
    model: candidate.model,
    effort: candidate.effort,
    speed: candidate.speed ?? 'standard',
    serviceTier: null,
  };
}

function isSameChoice(a: DispatchTarget, b: DispatchTarget): boolean {
  return (
    a.provider === b.provider && a.model === b.model && a.effort === b.effort && a.speed === b.speed
  );
}

function projectAllows(context: RouteContext, provider: ProviderId): boolean {
  return (
    context.project.allowedProviders.includes(provider) &&
    context.policy.allowed_providers.includes(provider)
  );
}

function inspectTarget(
  context: RouteContext,
  target: DispatchTarget,
  candidate: Candidate | undefined,
  access: 'read_only' | 'write',
): DispatchOption {
  const { provider, model, speed, serviceTier } = target;
  const isRelevant = (row: CapabilityRow) =>
    row.providerId === provider &&
    (row.name === 'modelSelection' || (row.name === 'reasoningEffort' && target.effort !== null));
  const rows = context.capabilities.filter(isRelevant);
  if (
    rows.length > 0 &&
    rows.every((row) => row.state === 'temporarily_unavailable' || row.state === 'unsupported')
  ) {
    return { target, availability: 'blocked', reason: 'runtime_unavailable' };
  }
  if (!candidate || !projectAllows(context, provider)) {
    return { target, availability: 'blocked', reason: 'target_not_allowed' };
  }
  if (access === 'write') {
    return { target, availability: 'blocked', reason: 'write_requires_isolation' };
  }
  // Policy plans can exclude a target in a simulation. They cannot prove current coverage.
  const plan = context.policy.plans[provider] ?? 'unknown';
  const guard = checkCoverage({
    provider,
    plan,
    model,
    speed,
    serviceTier,
    allowAdditionalBilling: false,
  });
  const confirmation = guard.violations.some(
    (item) =>
      item.reason === 'speed_requires_confirmation' ||
      item.reason === 'service_tier_requires_confirmation',
  );
  const exclusion = guard.violations.some(
    (item) =>
      item.reason !== 'speed_requires_confirmation' &&
      item.reason !== 'service_tier_requires_confirmation' &&
      item.reason !== 'coverage_unknown',
  );
  if (exclusion) return { target, availability: 'blocked', reason: 'billing_blocked' };
  if (
    context.quota.some(
      (window) =>
        window.providerId === provider &&
        window.state === 'observed' &&
        window.bucket === 'general' &&
        (window.remainingFraction === 0 || window.usedPct === 100),
    )
  ) {
    return { target, availability: 'warn', reason: 'quota_exhausted' };
  }
  if (
    confirmation ||
    guard.warnings.some((warning) => warning.code === 'codex_default_priority_model')
  ) {
    return { target, availability: 'confirm', reason: 'tier_requires_confirmation' };
  }
  if (candidate.requires_confirmation)
    return { target, availability: 'confirm', reason: 'route_requires_confirmation' };
  if (candidate.requires_justification)
    return { target, availability: 'confirm', reason: 'route_requires_justification' };
  return { target, availability: 'unverified', reason: 'coverage_unverified' };
}

function allCandidates(context: RouteContext): Candidate[] {
  const classes = ['N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;
  const unique = new Map<string, Candidate>();
  for (const taskClass of classes) {
    for (const scope of ['localized', 'cross_module'] as const) {
      for (const candidate of candidatesForClass(context.policy, taskClass, scope)) {
        const key = JSON.stringify(asTarget(candidate));
        if (!unique.has(key)) unique.set(key, candidate);
      }
    }
  }
  return Array.from(unique.values());
}

export function listDispatchOptions(context: RouteContext): DispatchOption[] {
  return allCandidates(context)
    .filter((candidate) => projectAllows(context, candidate.provider))
    .map((candidate) => inspectTarget(context, asTarget(candidate), candidate, 'read_only'));
}

/** Pure local decision. Availability remains provisional until authenticated evidence exists. */
export function decideRoute(
  context: RouteContext,
  request: {
    taskClass: TaskClass;
    target?: DispatchTarget;
    access: 'read_only' | 'write';
    scope: 'localized' | 'cross_module';
  },
): DispatchPreview {
  const candidates = candidatesForClass(context.policy, request.taskClass, request.scope).filter(
    (candidate) => projectAllows(context, candidate.provider),
  );
  const options = candidates.map((candidate) =>
    inspectTarget(context, asTarget(candidate), candidate, request.access),
  );
  const requested = request.target;
  const target =
    requested === undefined
      ? (options[0] ?? null)
      : inspectTarget(
          context,
          requested,
          candidates.find((candidate) => isSameChoice(asTarget(candidate), requested)) ??
            (request.taskClass === 'N0'
              ? undefined
              : allCandidates(context).find((candidate) =>
                  isSameChoice(asTarget(candidate), requested),
                )),
          request.access,
        );
  return {
    accepted: false,
    target,
    reason: target?.reason ?? 'no_route',
    alternatives: options.filter(
      (option) => target === null || !isSameChoice(option.target, target.target),
    ),
  };
}

import {
  type CapabilityRow,
  type DispatchOption,
  type DispatchPreview,
  type DispatchTarget,
  type Project,
  type ProviderId,
  ProviderIdSchema,
  type QuotaWindow,
  ROUTING_CLASSES,
  ROUTING_ROLES,
  type RouteTarget,
  type RoutingPolicyV2,
  type RoutingRole,
  type RoutingScenario,
  type TaskClass,
} from '@hs/protocol';
import { checkCoverage } from '../billing/guard.js';
import { evaluateReadOnlyAdmission, type ProviderContext } from '../billing/provider-context.js';
import type { ProviderRegistry } from '../providers/registry.js';

export interface RouteContext {
  project: Project;
  policy: RoutingPolicyV2;
  capabilities: readonly CapabilityRow[];
  quota: readonly QuotaWindow[];
  providerContexts?: Partial<Record<ProviderId, ProviderContext | null>>;
  providerRegistry?: ProviderRegistry;
  registeredTargets?: Readonly<Record<string, readonly string[]>>;
  now?: number;
}

interface Candidate extends RouteTarget {
  provider: ProviderId;
}

function candidatesForClass(
  policy: RoutingPolicyV2,
  role: RoutingRole,
  taskClass: TaskClass,
  scope: 'localized' | 'cross_module',
): Candidate[] {
  if (taskClass === 'N0') return [];
  const row =
    policy.roles[role][taskClass] ?? (taskClass === 'N1+' ? policy.roles[role].N1 : undefined);
  if (!row) return [];
  return [row.prefer, ...row.alternatives].flatMap((choice) => {
    if (!choice) return [];
    const { provider } = choice;
    const target = 'localized' in choice.target ? choice.target[scope] : choice.target;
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

function observedTargets(context: RouteContext, candidate: Candidate): DispatchTarget[] {
  const declared = asTarget(candidate);
  const targets =
    context.providerContexts?.[candidate.provider]?.evidence.capabilities
      .map((proof) => proof.target)
      .filter((target) => isSameChoice(declared, target)) ?? [];
  return targets.length === 0
    ? [declared]
    : [...new Map(targets.map((target) => [target.serviceTier, target])).values()];
}

function projectAllows(
  context: RouteContext,
  { provider, model }: Pick<DispatchTarget, 'provider' | 'model'>,
): boolean {
  return (
    context.project.allowedProviders.includes(provider) &&
    context.policy.allowed[provider]?.includes(model) === true
  );
}

function inspectTarget(
  context: RouteContext,
  target: DispatchTarget,
  candidate: Candidate | undefined,
  access: 'read_only' | 'write',
): DispatchOption {
  const { provider, model, speed, serviceTier } = target;
  if (!candidate || !projectAllows(context, target)) {
    return { target, availability: 'blocked', reason: 'target_not_allowed' };
  }
  if (access === 'write') {
    return { target, availability: 'blocked', reason: 'write_requires_isolation' };
  }
  const authenticated = context.providerContexts?.[provider];
  if (authenticated && context.now !== undefined) {
    const verdict = evaluateReadOnlyAdmission(
      authenticated,
      context.project,
      target,
      context.policy.budget.quota_floor_pct,
      context.now,
    );
    if (verdict.allowed) {
      if (candidate.requires_confirmation)
        return { target, availability: 'confirm', reason: 'route_requires_confirmation' };
      if (candidate.requires_justification)
        return { target, availability: 'confirm', reason: 'route_requires_justification' };
      return { target, availability: 'ok', reason: 'target_verified' };
    }
    const { reason } = verdict;
    if (reason === 'tier_requires_confirmation') return { target, availability: 'confirm', reason };
    if (reason === 'billing_blocked' || reason === 'attestation_required')
      return { target, availability: 'blocked', reason };
    if (reason === 'quota_exhausted' || reason === 'quota_floor')
      return { target, availability: 'warn', reason };
    return { target, availability: 'unverified', reason };
  }
  const keys = target.effort === null ? ['modelSelection'] : ['modelSelection', 'reasoningEffort'];
  const unavailable = keys.some((key) => {
    const rows = context.capabilities.filter(
      (row) => row.providerId === provider && row.name === key,
    );
    return (
      rows.length > 0 &&
      rows.every((row) => row.state === 'temporarily_unavailable' || row.state === 'unsupported')
    );
  });
  if (unavailable) return { target, availability: 'blocked', reason: 'runtime_unavailable' };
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
    confirmation ||
    guard.warnings.some((warning) => warning.code === 'codex_default_priority_model')
  ) {
    return { target, availability: 'confirm', reason: 'tier_requires_confirmation' };
  }
  if (candidate.requires_confirmation)
    return { target, availability: 'confirm', reason: 'route_requires_confirmation' };
  if (candidate.requires_justification)
    return { target, availability: 'confirm', reason: 'route_requires_justification' };
  const observed = context.quota.filter(
    (window) =>
      window.providerId === provider &&
      window.state === 'observed' &&
      window.bucket === (provider === 'antigravity' ? 'gemini' : provider),
  );
  const remaining = Math.min(
    ...observed.map((window) =>
      window.remainingFraction !== null
        ? window.remainingFraction * 100
        : 100 - (window.usedPct ?? 0),
    ),
  );
  if (remaining === 0) return { target, availability: 'warn', reason: 'quota_exhausted' };
  if (remaining < context.policy.budget.quota_floor_pct)
    return { target, availability: 'warn', reason: 'quota_floor' };
  return { target, availability: 'unverified', reason: 'coverage_unverified' };
}

function allCandidates(context: RouteContext): Candidate[] {
  const unique = new Map<string, Candidate>();
  for (const role of ROUTING_ROLES) {
    for (const taskClass of ROUTING_CLASSES) {
      for (const scope of ['localized', 'cross_module'] as const) {
        for (const candidate of candidatesForClass(context.policy, role, taskClass, scope)) {
          const key = JSON.stringify(asTarget(candidate));
          const previous = unique.get(key);
          unique.set(key, {
            ...candidate,
            requires_confirmation: Boolean(
              candidate.requires_confirmation || previous?.requires_confirmation,
            ),
            requires_justification: Boolean(
              candidate.requires_justification || previous?.requires_justification,
            ),
          });
        }
      }
    }
  }
  return Array.from(unique.values());
}

export function listDispatchOptions(context: RouteContext): DispatchOption[] {
  return allCandidates(context)
    .filter((candidate) => projectAllows(context, candidate))
    .flatMap((candidate) =>
      observedTargets(context, candidate).map((target) =>
        inspectTarget(context, target, candidate, 'read_only'),
      ),
    );
}

type RouteRequest = {
  taskClass: TaskClass;
  role: RoutingRole;
  target?: DispatchTarget;
  access: 'read_only' | 'write';
  scope: 'localized' | 'cross_module';
  scenario?: RoutingScenario;
};
type RegisteredTarget = Omit<DispatchTarget, 'provider'> & { provider: string };
type RegisteredRequest = Omit<RouteRequest, 'target'> & { target: RegisteredTarget };
type RegisteredOption = Omit<DispatchOption, 'target'> & { target: RegisteredTarget };
type RegisteredPreview = Omit<DispatchPreview, 'target' | 'alternatives'> & {
  target: RegisteredOption | null;
  alternatives: RegisteredOption[];
};

/** Pure local decision. Registered metadata is insufficient for native execution admission. */
export function decideRoute(context: RouteContext, request: RouteRequest): DispatchPreview;
export function decideRoute(context: RouteContext, request: RegisteredRequest): RegisteredPreview;
export function decideRoute(
  context: RouteContext,
  request: RouteRequest | RegisteredRequest,
): RegisteredPreview {
  const { scenario } = request;
  const { budget, review } = context.policy;
  if (
    scenario &&
    (scenario.concurrentSessions >= budget.max_concurrent_sessions ||
      scenario.depth > budget.max_depth ||
      scenario.delegations >= budget.max_delegations_per_task)
  ) {
    return { accepted: false, target: null, reason: 'budget_exceeded', alternatives: [] };
  }
  if (request.role === 'review' && scenario?.independentReview === false) {
    return {
      accepted: false,
      target: null,
      reason: 'review_requires_independence',
      alternatives: [],
    };
  }
  let candidates = candidatesForClass(
    context.policy,
    request.role,
    request.taskClass,
    request.scope,
  ).filter((candidate) => projectAllows(context, candidate));
  if (request.role === 'review' && scenario?.implementationProvider && candidates.length > 0) {
    const primary = scenario.implementationProvider;
    const independentProviders = candidates.filter((candidate) => candidate.provider !== primary);
    if (review.different_provider === 'required' && independentProviders.length === 0) {
      return {
        accepted: false,
        target: null,
        reason: 'review_requires_different_provider',
        alternatives: [],
      };
    }
    candidates =
      review.different_provider === 'required'
        ? independentProviders
        : [
            ...independentProviders,
            ...candidates.filter((candidate) => candidate.provider === primary),
          ];
  }
  const options = candidates.flatMap((candidate) =>
    observedTargets(context, candidate).map((target) =>
      inspectTarget(context, target, candidate, request.access),
    ),
  );
  if (request.target && !ProviderIdSchema.safeParse(request.target.provider).success) {
    const manifest = context.providerRegistry?.get(request.target.provider);
    const eligible =
      manifest?.maturity === 'validated' &&
      context.registeredTargets?.[manifest.id]?.includes(request.target.model) === true &&
      request.access === 'read_only';
    const reason = eligible ? 'coverage_unverified' : 'target_not_allowed';
    return {
      accepted: false,
      target: { target: request.target, availability: eligible ? 'unverified' : 'blocked', reason },
      reason,
      alternatives: [],
    };
  }
  const requested = request.target as DispatchTarget | undefined;
  const target =
    requested === undefined
      ? (options.find((option) => option.availability === 'ok') ?? options[0] ?? null)
      : inspectTarget(
          context,
          requested,
          candidates.find((candidate) => isSameChoice(asTarget(candidate), requested)),
          request.access,
        );
  return {
    accepted: target?.availability === 'ok',
    target,
    reason: target?.reason ?? 'no_route',
    alternatives: options.filter(
      (option) =>
        target === null ||
        !isSameChoice(option.target, target.target) ||
        option.target.serviceTier !== target.target.serviceTier,
    ),
  };
}

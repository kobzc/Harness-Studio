import {
  type DispatchSetupProfile,
  type DispatchTarget,
  type ProviderId,
  ROUTING_ROLES,
  type RoutingChoice,
  type RoutingPolicyV2,
} from '@hs/protocol';
import { approvedReadOnlyTargets } from '../adapters/operational/profiles.js';
import type { RouteContext } from './decision.js';

export const readOnlySetupTargets = approvedReadOnlyTargets;

export function configuredForChat({ project, policy }: RouteContext, target: DispatchTarget) {
  const row = policy.roles.implementation.N1;
  return (
    project.allowedProviders.includes(target.provider) &&
    policy.allowed[target.provider]?.includes(target.model) === true &&
    [row?.prefer, ...(row?.alternatives ?? [])].some((choice) => matchesChoice(choice, target))
  );
}

const matchesChoice = (choice: RoutingChoice | null | undefined, target: DispatchTarget) =>
  choice &&
  choice.provider === target.provider &&
  !('localized' in choice.target) &&
  choice.target.model === target.model &&
  choice.target.effort === target.effort &&
  (choice.target.speed ?? 'standard') === target.speed;

export function addChatProfiles(
  policy: RoutingPolicyV2,
  profiles: readonly Pick<DispatchSetupProfile, 'target' | 'plan'>[],
  initial: boolean,
  priorProviders: readonly ProviderId[] = [],
): RoutingPolicyV2 {
  const [first] = profiles;
  if (!first) return policy;
  const next = structuredClone(policy);
  if (initial) {
    next.allowed = Object.fromEntries(
      priorProviders.map((provider) => [provider, policy.allowed[provider] ?? []]),
    );
    next.plans = {};
    for (const role of ROUTING_ROLES) next.roles[role] = {};
    const { provider, model, effort } = first.target;
    next.orchestrator = { provider, model, effort, mode: 'copilot' };
  }
  const row = next.roles.implementation.N1 ?? { prefer: null, alternatives: [] };
  next.roles.implementation.N1 = row;
  for (const { target, plan } of profiles) {
    const { provider, model, effort } = target;
    if (!next.allowed[provider]?.includes(model)) {
      next.allowed[provider] = [...(next.allowed[provider] ?? []), model];
    }
    if (plan && (!next.plans[provider] || next.plans[provider] === 'unknown')) {
      next.plans[provider] = plan;
    }
    const exists = [row.prefer, ...row.alternatives].some((choice) =>
      matchesChoice(choice, target),
    );
    if (exists) continue;
    const choice = { provider, target: { model, effort, speed: 'standard' as const } };
    if (row.prefer) row.alternatives.push(choice);
    else row.prefer = choice;
  }
  return next;
}

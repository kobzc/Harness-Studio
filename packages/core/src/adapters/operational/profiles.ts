import { type DispatchTarget, PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { AGY_DECLARED_CREDITS_VERSION } from './antigravity-observation.js';

// Exact CLI profiles accepted under ADR-0024. Routing preferences never widen admission.
export const APPROVED_READ_ONLY = {
  codex: { version: '0.173.0', model: 'gpt-6-luna', effort: 'low' },
  claude: { version: '2.1.334', model: 'claude-sonnet-5-5', effort: 'low' },
  antigravity: { version: AGY_DECLARED_CREDITS_VERSION, model: 'gemini-4-hydrogen', effort: 'low' },
} as const;

export const approvedReadOnlyTargets: readonly DispatchTarget[] = PROVIDER_IDS.map((provider) => {
  const { model, effort } = APPROVED_READ_ONLY[provider];
  return { provider, model, effort, speed: 'standard', serviceTier: 'standard' };
});

export function supportsApprovedReadOnly(
  provider: ProviderId,
  version: string,
  target?: DispatchTarget,
) {
  const approved = APPROVED_READ_ONLY[provider];
  return (
    version === approved.version &&
    (!target ||
      (target.provider === provider &&
        target.model === approved.model &&
        target.effort === approved.effort &&
        target.speed === 'standard' &&
        target.serviceTier === 'standard'))
  );
}

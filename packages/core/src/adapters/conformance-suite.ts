import {
  type ProviderAdapterManifest,
  ProviderAdapterManifestSchema,
  type QuotaWindow,
  QuotaWindowSchema,
} from '@hs/protocol';

export type StopProof = {
  requested: boolean;
  acknowledged: boolean;
  processExited: boolean;
  effects: 'none' | 'unknown';
};
export type CountedTurn = {
  session: string;
  turn: string;
  sequence: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  attributed: boolean;
};
export interface ConformanceEvidence {
  manifest: ProviderAdapterManifest;
  proof: {
    readOnlyEnforced: boolean;
    beforeTreeHash: string;
    afterTreeHash: string;
    additionalBilling: boolean;
    origin: 'fixture' | 'observed';
  };
  stop: StopProof;
  usage: readonly CountedTurn[];
  quota: readonly QuotaWindow[];
  custody: Readonly<{
    loginOwner: 'native_cli' | 'app';
    capturedCredentials: number;
    forwardedSecrets: number;
  }>;
}

/** Pure mini-gate checker. A fixture outcome has no effect on registry maturity or admission. */
export function evaluateProviderConformance(evidence: ConformanceEvidence) {
  const failures: string[] = [];
  const { proof, stop, custody } = evidence;
  const manifest = ProviderAdapterManifestSchema.safeParse(evidence.manifest);
  if (!manifest.success) failures.push('manifest');
  if (
    !proof.readOnlyEnforced ||
    !/^[a-f0-9]{64}$/.test(proof.beforeTreeHash) ||
    proof.beforeTreeHash !== proof.afterTreeHash
  )
    failures.push('read_only');
  if (proof.additionalBilling !== false) failures.push('additional_billing');
  if (!stop.requested || !stop.acknowledged || !stop.processExited || stop.effects !== 'none')
    failures.push('termination_proof');
  if (
    custody.loginOwner !== 'native_cli' ||
    custody.capturedCredentials !== 0 ||
    custody.forwardedSecrets !== 0
  )
    failures.push('credential_custody');
  const usageKeys = new Set<string>();
  const lastSequence = new Map<string, number>();
  for (const event of evidence.usage) {
    const key = JSON.stringify([event.session, event.turn]);
    const numbers = [event.input, event.output, event.cacheRead, event.cacheWrite, event.sequence];
    if (
      !event.session ||
      !event.turn ||
      !event.attributed ||
      usageKeys.has(key) ||
      numbers.some((n) => !Number.isSafeInteger(n) || n < 0) ||
      event.sequence <= (lastSequence.get(event.session) ?? -1)
    ) {
      failures.push('token_attribution');
      break;
    }
    usageKeys.add(key);
    lastSequence.set(event.session, event.sequence);
  }
  if (!evidence.usage.length) failures.push('missing_usage');
  const states = new Set(evidence.quota.map(({ state }) => state));
  if (
    states.size !== 3 ||
    evidence.quota.some(
      (window) =>
        window.providerId !== evidence.manifest.id || !QuotaWindowSchema.safeParse(window).success,
    )
  )
    failures.push('quota_three_state');
  return { origin: proof.origin, passed: failures.length === 0, failures };
}

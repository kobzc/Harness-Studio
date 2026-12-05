import { type AttestationRow, type PlanId, type ProviderId, ProviderIdSchema } from '@hs/protocol';
import type { AttestationsRepo } from '../db/repos/attestations.js';

export const ATTESTATION_TTL_DAYS = 30 as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const ATTESTATION_TTL_MS = ATTESTATION_TTL_DAYS * MS_PER_DAY;

/** Canonical manual billing-safety attestation names stored in the `attestations` table. */
export const ATTESTATION_NAMES = {
  ANTIGRAVITY_OVERAGES_NEVER: 'ai_credit_overages_never',
  CLAUDE_USAGE_CREDITS_OFF: 'usage_credits_off',
} as const;

export type AttestationName = (typeof ATTESTATION_NAMES)[keyof typeof ATTESTATION_NAMES];

export interface RequiredAttestationSpec {
  readonly provider: ProviderId;
  readonly name: AttestationName;
  readonly label: string;
  readonly description: string;
}

/**
 * Required manual billing attestations per provider under `allow_additional_billing=false`
 * (ADR-0006 §Decisão item 3).
 */
export const REQUIRED_ATTESTATIONS: Readonly<
  Record<ProviderId, readonly RequiredAttestationSpec[]>
> = {
  codex: [],
  antigravity: [
    {
      provider: 'antigravity',
      name: ATTESTATION_NAMES.ANTIGRAVITY_OVERAGES_NEVER,
      label: 'AI Credit Overages = Never',
      description:
        'Confirms Google AI Credit Overages is set to Never in account settings (renewed every 30 days).',
    },
  ],
  claude: [
    {
      provider: 'claude',
      name: ATTESTATION_NAMES.CLAUDE_USAGE_CREDITS_OFF,
      label: 'Extra Usage / usage credits off',
      description:
        'Confirms Anthropic Extra Usage / usage credits are disabled for this subscription (renewed every 30 days).',
    },
  ],
};

export type AttestationSource = AttestationsRepo | readonly AttestationRow[];

export type AttestationStatus = 'valid' | 'missing' | 'denied' | 'expired' | 'invalid_timestamp';

export interface AttestationEvaluation {
  readonly provider: ProviderId;
  readonly name: string;
  readonly valid: boolean;
  readonly status: AttestationStatus;
  readonly attestedAt: string | null;
  readonly expiresAt: string | null;
  readonly ageDays: number | null;
  readonly remainingDays: number | null;
}

export interface ProviderAttestationsResult {
  readonly ok: boolean;
  readonly reason: 'overages_not_attested' | null;
  readonly checked: readonly AttestationEvaluation[];
  readonly missingOrExpired: readonly AttestationEvaluation[];
}

function isAttestationsRepo(source: AttestationSource): source is AttestationsRepo {
  return !Array.isArray(source) && typeof (source as AttestationsRepo).get === 'function';
}

function resolveNowMs(now?: Date | string): number {
  if (now === undefined) {
    return Date.now();
  }
  const ms = now instanceof Date ? now.getTime() : Date.parse(now);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid clock timestamp for attestation check: ${String(now)}`);
  }
  return ms;
}

function lookupAttestation(
  source: AttestationSource | undefined,
  provider: ProviderId,
  name: string,
): AttestationRow | null {
  if (source === undefined) {
    return null;
  }
  if (isAttestationsRepo(source)) {
    return source.get(provider, name);
  }
  const matching = source.filter((row) => row.provider === provider && row.name === name);
  if (matching.length === 0) {
    return null;
  }
  // If multiple snapshots exist in an array, pick the most recent timestamp.
  let latest = matching[0] as AttestationRow;
  let latestMs = Date.parse(latest.attestedAt);
  for (let i = 1; i < matching.length; i += 1) {
    const candidate = matching[i] as AttestationRow;
    const candidateMs = Date.parse(candidate.attestedAt);
    if (Number.isNaN(latestMs) || (!Number.isNaN(candidateMs) && candidateMs > latestMs)) {
      latest = candidate;
      latestMs = candidateMs;
    }
  }
  return latest;
}

/** Returns the required manual billing attestations for a provider/plan. */
export function getRequiredAttestations(
  provider: ProviderId,
  _plan?: PlanId,
): readonly RequiredAttestationSpec[] {
  const parsed = ProviderIdSchema.parse(provider);
  return REQUIRED_ATTESTATIONS[parsed];
}

/** Evaluates a single attestation record against the 30-day TTL window. */
export function evaluateAttestation(
  provider: ProviderId,
  name: string,
  row: AttestationRow | null,
  now?: Date | string,
): AttestationEvaluation {
  if (row === null) {
    return {
      provider,
      name,
      valid: false,
      status: 'missing',
      attestedAt: null,
      expiresAt: null,
      ageDays: null,
      remainingDays: null,
    };
  }

  const attestedMs = Date.parse(row.attestedAt);
  if (Number.isNaN(attestedMs)) {
    return {
      provider,
      name,
      valid: false,
      status: 'invalid_timestamp',
      attestedAt: row.attestedAt,
      expiresAt: null,
      ageDays: null,
      remainingDays: null,
    };
  }

  const nowMs = resolveNowMs(now);
  const ageMs = nowMs - attestedMs;
  const expiresAt = new Date(attestedMs + ATTESTATION_TTL_MS).toISOString();
  const ageDays = ageMs / MS_PER_DAY;
  const remainingDays = (ATTESTATION_TTL_MS - ageMs) / MS_PER_DAY;

  if (!row.value) {
    return {
      provider,
      name,
      valid: false,
      status: 'denied',
      attestedAt: row.attestedAt,
      expiresAt,
      ageDays,
      remainingDays,
    };
  }

  if (ageMs < 0) {
    return {
      provider,
      name,
      valid: false,
      status: 'invalid_timestamp',
      attestedAt: row.attestedAt,
      expiresAt,
      ageDays,
      remainingDays,
    };
  }

  if (ageMs > ATTESTATION_TTL_MS) {
    return {
      provider,
      name,
      valid: false,
      status: 'expired',
      attestedAt: row.attestedAt,
      expiresAt,
      ageDays,
      remainingDays,
    };
  }

  return {
    provider,
    name,
    valid: true,
    status: 'valid',
    attestedAt: row.attestedAt,
    expiresAt,
    ageDays,
    remainingDays,
  };
}

/**
 * Validates all required 30-day billing attestations for `provider` using either
 * a live `AttestationsRepo` or an array of `AttestationRow` snapshots.
 */
export function checkProviderAttestations(
  provider: ProviderId,
  source: AttestationSource | undefined,
  options?: { readonly plan?: PlanId; readonly now?: Date | string },
): ProviderAttestationsResult {
  const required = getRequiredAttestations(provider, options?.plan);
  if (required.length === 0) {
    return {
      ok: true,
      reason: null,
      checked: [],
      missingOrExpired: [],
    };
  }

  const checked = required.map((spec) => {
    const row = lookupAttestation(source, spec.provider, spec.name);
    return evaluateAttestation(spec.provider, spec.name, row, options?.now);
  });

  const missingOrExpired = checked.filter((entry) => !entry.valid);
  return {
    ok: missingOrExpired.length === 0,
    reason: missingOrExpired.length === 0 ? null : 'overages_not_attested',
    checked,
    missingOrExpired,
  };
}

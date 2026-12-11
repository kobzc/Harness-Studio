import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  type ProviderId,
  ProviderIdSchema,
  type QuotaSnapshotValue,
  type QuotaWindow,
} from '@hs/protocol';
import { ATTESTATION_TTL_MS } from '../../billing/attestations.js';
import {
  type ContextEvidence,
  ContextEvidenceSchema,
  type ProviderContext,
  ProviderContextSchema,
  type ProviderIdentity,
  ProviderIdentitySchema,
  quotaEvidenceTimes,
} from '../../billing/provider-context.js';
import type { DatabaseHandle } from '../sqlite.js';
import { asString, type DbRow } from './shared.js';

const DISCOVERY_TTL_MS = 5 * 60_000;
const DISCOVERY_DEADLINE_MS = 30_000;
const NO_EVIDENCE: ContextEvidence = {
  capabilities: [],
  coverage: [],
  quota: [],
  attestations: [],
};

interface Discovery {
  provider: ProviderId;
  revision: string;
}

type ContextRevision = Pick<ProviderContext, 'provider' | 'generation' | 'revision'>;

function snapshot(window: QuotaWindow): QuotaSnapshotValue {
  return {
    readAt: window.readAt,
    resetsAt: window.resetsAt,
    remainingFraction: window.remainingFraction,
    usedPct: window.usedPct,
  };
}

function quotaKey(window: QuotaWindow): string {
  return JSON.stringify([window.bucket, window.window]);
}

/** Trusted adapter boundary. Legacy telemetry and unauthenticated RPC input never enter this store. */
export class ProviderContextsRepo {
  private readonly pending = new Map<ProviderId, { revision: string; startedAt: number }>();
  private readonly verifiedHere = new Map<ProviderId, string>();
  private readonly handle: DatabaseHandle;
  private readonly now: () => number;

  constructor(handle: DatabaseHandle, now = Date.now) {
    this.handle = handle;
    this.now = now;
  }

  beginDiscovery(provider: ProviderId): Discovery {
    const key = ProviderIdSchema.parse(provider);
    const revision = randomUUID();
    this.pending.set(key, { revision, startedAt: this.now() });
    return { provider: key, revision };
  }

  finishDiscovery(discovery: Discovery, raw: ProviderIdentity): ProviderContext | null {
    const { provider, revision } = discovery;
    const pending = this.pending.get(provider);
    const elapsed = pending ? this.now() - pending.startedAt : -1;
    if (pending?.revision !== revision || elapsed < 0 || elapsed > DISCOVERY_DEADLINE_MS)
      return null;
    const observation = ProviderIdentitySchema.parse(raw);
    const context = this.handle.transaction(() => {
      const current = this.latest(provider);
      const secret = this.identityKey();
      const ref = (kind: string, value: string | null) =>
        value === null
          ? null
          : createHmac('sha256', secret)
              .update(JSON.stringify([provider, kind, value]))
              .digest('hex');
      const accountRef = ref('account', observation.nativeAccountId);
      const accountScope =
        observation.identityKind === 'observed_pair'
          ? ref('account-scope', observation.nativeAccountId)
          : null;
      const personalScope =
        observation.accountKind === 'personal'
          ? ref('personal-scope', observation.nativeAccountId)
          : null;
      const workspaceRef =
        ref('workspace', observation.nativeWorkspaceId) ?? accountScope ?? personalScope;
      const observedAt = this.now();
      const authenticated =
        accountRef &&
        workspaceRef &&
        observation.mode === 'subscription' &&
        observation.plan !== 'unknown';
      const observedLoss =
        observation.mode === 'api_key' || observation.source.endsWith(':signed_out');
      const identityEpoch = authenticated
        ? this.bindIdentity(
            provider,
            JSON.stringify([
              accountRef,
              workspaceRef,
              observation.plan,
              observation.mode,
              observation.cliVersion ?? null,
            ]),
          )
        : null;
      if (observedLoss) this.clearIdentity(provider);
      if (observation.mode !== 'unknown' || observation.source.endsWith(':signed_out'))
        this.handle.db
          .prepare(`DELETE FROM billing_attestations WHERE provider=?
          AND NOT (account_ref IS ? AND workspace_ref IS ? AND plan=? AND auth_mode=? AND cli_version IS ?)`)
          .run(
            provider,
            accountRef,
            workspaceRef,
            observation.plan,
            observation.mode,
            observation.cliVersion ?? null,
          );
      const same =
        current !== null &&
        accountRef !== null &&
        workspaceRef !== null &&
        current.accountRef === accountRef &&
        current.workspaceRef === workspaceRef &&
        current.mode === observation.mode &&
        current.plan === observation.plan &&
        current.planRaw === observation.planRaw &&
        current.expiresAt > observedAt &&
        this.verifiedHere.get(provider) === current.revision;
      const next = ProviderContextSchema.parse({
        provider,
        revision,
        accountRef,
        identityEpoch,
        workspaceRef,
        generation: same ? current.generation : (current?.generation ?? 0) + 1,
        generationStartedAt: same ? current.generationStartedAt : pending.startedAt,
        observedAt,
        expiresAt: observedAt + DISCOVERY_TTL_MS,
        mode: observation.mode,
        plan: observation.plan,
        planRaw: observation.planRaw,
        source: observation.source,
        cliVersion: observation.cliVersion,
        evidence: same ? current.evidence : NO_EVIDENCE,
        evidenceRevision: same ? current.evidenceRevision : null,
        revokedAttestations: same ? current.revokedAttestations : {},
      });
      this.persist(next);
      return next;
    });
    this.verifiedHere.set(provider, revision);
    this.pending.delete(provider);
    return context;
  }

  current(provider: ProviderId): ProviderContext | null {
    if (this.pending.has(provider)) return null;
    const latest = this.latest(provider);
    if (
      !(
        latest &&
        latest.expiresAt > this.now() &&
        latest.revision === this.verifiedHere.get(provider) &&
        latest.accountRef &&
        latest.workspaceRef
      )
    )
      return null;
    const rows = this.handle.db
      .prepare(`SELECT a.project_id, p.root_path, a.name, a.value, a.attested_at
      FROM billing_attestations a JOIN projects p ON p.id = a.project_id
      WHERE a.provider=? AND a.account_ref=? AND a.workspace_ref=? AND a.plan=? AND a.auth_mode=?
      AND a.expires_at>? AND a.cli_version IS ?`)
      .all(
        provider,
        latest.accountRef,
        latest.workspaceRef,
        latest.plan,
        latest.mode,
        new Date(this.now()).toISOString(),
        latest.cliVersion ?? null,
      );
    const overlays = rows.flatMap((row) =>
      (['read_only_session', 'isolated_write_session'] as const).map((action) => ({
        projectId: String(row.project_id),
        projectRoot: String(row.root_path),
        action,
        name: String(row.name),
        value: row.value === 1,
        attestedAt: String(row.attested_at),
        source: 'native_user_confirmation' as const,
      })),
    );
    return {
      ...latest,
      evidence: {
        ...latest.evidence,
        attestations: [...latest.evidence.attestations, ...overlays],
      },
    };
  }

  attest(projectId: string, provider: ProviderId, name: string, value: boolean): boolean {
    const current = this.current(provider);
    if (!current?.accountRef || !current.workspaceRef || current.mode !== 'subscription')
      return false;
    this.handle.db
      .prepare(`INSERT INTO billing_attestations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id,provider,account_ref,workspace_ref,plan,auth_mode,name) DO UPDATE SET
      value=excluded.value, cli_version=excluded.cli_version,
      attested_at=excluded.attested_at, expires_at=excluded.expires_at`)
      .run(
        projectId,
        provider,
        current.accountRef,
        current.workspaceRef,
        current.plan,
        current.mode,
        current.cliVersion ?? null,
        name,
        Number(value),
        new Date(this.now()).toISOString(),
        new Date(this.now() + ATTESTATION_TTL_MS).toISOString(),
      );
    return true;
  }

  revokeAttestation(provider: ProviderId, name: string): void {
    this.handle.transaction(() => {
      this.revokeFutureTurns(provider);
      this.handle.db
        .prepare('DELETE FROM billing_attestations WHERE provider=? AND name=?')
        .run(provider, name);
      this.handle.db
        .prepare('DELETE FROM direct_billing_attestations WHERE provider=?')
        .run(provider);
      const latest = this.latest(provider);
      if (!latest) return;
      this.persist({
        ...latest,
        revokedAttestations: {
          ...latest.revokedAttestations,
          [name]: Math.max(latest.revokedAttestations[name] ?? 0, this.now()),
        },
      });
    });
  }

  invalidate(provider: ProviderId) {
    this.handle.transaction(() => {
      this.clearIdentity(provider);
      this.handle.db.prepare('DELETE FROM billing_attestations WHERE provider=?').run(provider);
      this.handle.db
        .prepare('DELETE FROM direct_billing_attestations WHERE provider=?')
        .run(provider);
    });
    this.verifiedHere.delete(provider);
    this.beginDiscovery(provider);
  }

  private revokeFutureTurns(provider: ProviderId) {
    this.handle.db
      .prepare(`UPDATE continuation_consent SET state='revoked'
      WHERE state='granted' AND json_extract(target_json,'$.provider')=?`)
      .run(provider);
  }

  private clearIdentity(provider: ProviderId) {
    this.handle.db.prepare('DELETE FROM provider_identity_binding WHERE provider=?').run(provider);
    this.revokeFutureTurns(provider);
  }

  private bindIdentity(provider: ProviderId, signature: string) {
    const old = this.handle.db
      .prepare('SELECT signature,epoch FROM provider_identity_binding WHERE provider=?')
      .get(provider);
    if (old?.signature === signature && typeof old.epoch === 'string') return old.epoch;
    this.revokeFutureTurns(provider);
    const epoch = randomUUID();
    this.handle.db
      .prepare('INSERT OR REPLACE INTO provider_identity_binding VALUES (?,?,?)')
      .run(provider, signature, epoch);
    return epoch;
  }

  /** Accepts a full snapshot produced under this discovery. lastValid only comes from this generation. */
  recordEvidence(ref: ContextRevision, raw: ContextEvidence): boolean {
    return this.handle.transaction(() => {
      const current = this.current(ref.provider);
      if (
        !current ||
        current.generation !== ref.generation ||
        current.revision !== ref.revision ||
        current.evidenceRevision === current.revision
      )
        return false;
      const incoming = ContextEvidenceSchema.parse(raw);
      const now = this.now();
      const previousByKey = new Map(current.evidence.quota.map((item) => [quotaKey(item), item]));
      const keys = new Set<string>();
      const quota = incoming.quota.map((window) => {
        if (window.providerId !== current.provider || window.plan !== current.plan) {
          throw new Error('Quota identity does not match the active subscription');
        }
        const key = quotaKey(window);
        if (keys.has(key)) throw new Error('Duplicate quota window in the active subscription');
        keys.add(key);
        const previous = previousByKey.get(key);
        if (window.state === 'observed') {
          const { readAt, resetsAt } = quotaEvidenceTimes(window);
          if (!(readAt >= current.generationStartedAt && readAt <= now && resetsAt > readAt)) {
            throw new Error('Invalid observation time for the active subscription');
          }
          if (previous?.lastValid && readAt < quotaEvidenceTimes(previous.lastValid).readAt) {
            throw new Error('Quota observation is older than the last valid reading');
          }
          return { ...window, lastValid: snapshot(window) };
        }
        return { ...window, lastValid: previous?.lastValid ?? null };
      });
      for (const [key, previous] of previousByKey) {
        if (keys.has(key) || !previous.lastValid) continue;
        quota.push({
          ...previous,
          state: 'unavailable',
          reason: 'not_observed_in_revision',
          usedPct: null,
          remainingFraction: null,
          readAt: null,
          resetsAt: null,
          rawRef: null,
        });
      }
      this.persist({
        ...current,
        evidenceRevision: ref.revision,
        evidence: { ...incoming, quota },
      });
      return true;
    });
  }

  private latest(provider: ProviderId): ProviderContext | null {
    const row = this.handle.db
      .prepare(
        'SELECT context_json FROM provider_contexts WHERE provider = ? ORDER BY generation DESC LIMIT 1',
      )
      .get(provider) as DbRow | undefined;
    return row
      ? ProviderContextSchema.parse(JSON.parse(asString(row.context_json, 'context_json')))
      : null;
  }

  private identityKey(): string {
    const row = this.handle.db
      .prepare('SELECT secret FROM provider_context_keys WHERE id = 1')
      .get() as DbRow | undefined;
    if (row) return asString(row.secret, 'secret');
    const key = randomBytes(32).toString('hex');
    this.handle.db.prepare('INSERT INTO provider_context_keys (id, secret) VALUES (1, ?)').run(key);
    return key;
  }

  private persist(context: ProviderContext): void {
    this.handle.db
      .prepare(
        `INSERT INTO provider_contexts (provider, generation, context_json) VALUES (?, ?, ?)
      ON CONFLICT (provider, generation) DO UPDATE SET context_json = excluded.context_json`,
      )
      .run(context.provider, context.generation, JSON.stringify(context));
  }
}

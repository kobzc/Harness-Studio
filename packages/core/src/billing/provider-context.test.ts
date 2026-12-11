import type { DispatchTarget, Project, QuotaWindow } from '@hs/protocol';
import { describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { ProviderContextsRepo } from '../db/repos/provider-contexts.js';
import { openDatabase } from '../db/sqlite.js';
import {
  authorizeReadOnlyTarget,
  type ContextEvidence,
  evaluateReadOnlyAdmission,
  type ProviderIdentity,
} from './provider-context.js';

const now = Date.parse('2026-12-08T23:20:00Z');
it('keeps a native attestation across restart and expires or revokes it in its own scope', () => {
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const project = createRepositories(db).projects.add({ rootPath: process.cwd() });
    const name = 'usage_credits_off';
    const observed = { ...identity, cliVersion: '2.1.334' };
    let clock = now;
    const first = new ProviderContextsRepo(db, () => clock);
    first.finishDiscovery(first.beginDiscovery('claude'), observed);
    expect(first.attest(project.id, 'claude', name, true)).toBe(true);
    clock += 86_400_000;
    const restarted = new ProviderContextsRepo(db, () => clock);
    expect(restarted.current('claude')).toBeNull();
    restarted.finishDiscovery(restarted.beginDiscovery('claude'), observed);
    expect(restarted.current('claude')?.evidence.attestations[0]).toMatchObject({
      name,
      projectId: project.id,
      source: 'native_user_confirmation',
    });
    restarted.revokeAttestation('claude', name);
    expect(restarted.current('claude')?.evidence.attestations).toEqual([]);
    clock += 1;
    expect(restarted.attest(project.id, 'claude', name, true)).toBe(true);
    clock += 31 * 86_400_000;
    restarted.finishDiscovery(restarted.beginDiscovery('claude'), observed);
    expect(restarted.current('claude')?.evidence.attestations).toEqual([]);
  } finally {
    db.close();
  }
});
const identity: ProviderIdentity = {
  nativeAccountId: 'native-account-one',
  nativeWorkspaceId: 'native-workspace-one',
  mode: 'subscription',
  plan: 'claude:pro',
  planRaw: 'Pro',
  source: 'fixture',
};
const target = {
  provider: 'claude',
  model: 'claude-sonnet-5-5',
  effort: 'high',
  speed: 'standard',
  serviceTier: 'standard',
} as const satisfies DispatchTarget;
const project: Pick<Project, 'id' | 'rootPath' | 'allowedProviders'> = {
  id: 'p1',
  rootPath: 'C:/Projeto Árvore',
  allowedProviders: ['claude'],
};
const action = 'read_only_session' as const;
const scope = { projectId: project.id, projectRoot: project.rootPath, action };
const window: QuotaWindow = {
  providerId: 'claude',
  plan: 'claude:pro',
  bucket: 'general',
  window: '5h',
  state: 'observed',
  usedPct: 35,
  remainingFraction: 0.65,
  readAt: new Date(now).toISOString(),
  resetsAt: new Date(now + 30 * 60_000).toISOString(),
  source: 'fixture',
  reason: null,
  rawRef: null,
  lastValid: null,
};
function evidence(): ContextEvidence {
  const stamp = { observedAt: now, expiresAt: now + 120_000, source: 'fixture' };
  return {
    capabilities: [{ ...stamp, target, effectiveTarget: target, action }],
    coverage: [
      {
        ...stamp,
        ...scope,
        target,
        verdict: 'included',
        quotaWindows: [{ bucket: 'general', window: '5h' }],
      },
    ],
    quota: [window],
    attestations: [
      { ...scope, name: 'usage_credits_off', value: true, attestedAt: new Date(now).toISOString() },
    ],
  };
}

describe('authenticated provider evidence', () => {
  it('invalidates each account, workspace, auth mode and plan change, and ignores late discovery', () => {
    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const contexts = new ProviderContextsRepo(db, () => now);
      const first = contexts.finishDiscovery(contexts.beginDiscovery('claude'), identity);
      if (!first) throw new Error('Missing first context');
      for (const invalid of [{ effort: null }, { serviceTier: ' DEFAULT ' }]) {
        const snapshot = evidence();
        const untrusted = {
          ...snapshot,
          capabilities: snapshot.capabilities.map((item) => ({
            ...item,
            effectiveTarget: { ...item.effectiveTarget, ...invalid },
          })),
        };
        expect(() => contexts.recordEvidence(first, untrusted as ContextEvidence)).toThrow();
      }
      expect(contexts.recordEvidence(first, evidence())).toBe(true);
      expect(contexts.recordEvidence(first, evidence())).toBe(false);
      expect(contexts.current('claude')?.evidence.quota).toHaveLength(1);
      expect(first.accountRef).not.toContain(identity.nativeAccountId);
      expect(new ProviderContextsRepo(db, () => now).current('claude')).toBeNull();

      const delayed = contexts.beginDiscovery('claude');
      const latest = contexts.beginDiscovery('claude');
      expect(contexts.current('claude')).toBeNull();
      expect(contexts.finishDiscovery(delayed, identity)).toBeNull();
      const changed = { ...identity, nativeAccountId: 'account-next' };
      let generation = 2;
      const transitions: ProviderIdentity[] = [
        changed,
        { ...changed, nativeWorkspaceId: 'workspace-next' },
        { ...changed, nativeWorkspaceId: 'workspace-next', plan: 'claude:max', planRaw: 'Max' },
        {
          ...changed,
          nativeWorkspaceId: 'workspace-next',
          plan: 'claude:max',
          planRaw: 'Max',
          mode: 'api_key',
        },
      ];
      for (const observation of transitions) {
        const context = contexts.finishDiscovery(
          generation === 2 ? latest : contexts.beginDiscovery('claude'),
          observation,
        );
        expect(context).toMatchObject({
          generation,
          evidence: { coverage: [], attestations: [], quota: [] },
        });
        expect(contexts.recordEvidence(first, evidence())).toBe(false);
        generation += 1;
      }
      expect(db.db.prepare('SELECT COUNT(*) AS count FROM provider_contexts').get()).toMatchObject({
        count: 5,
      });
      const persisted = JSON.stringify(
        db.db.prepare('SELECT context_json FROM provider_contexts').all(),
      );
      expect(persisted).not.toContain('native-account-one');
      expect(persisted).not.toContain('native-workspace-one');
    } finally {
      db.close();
    }
  });

  it('permits only the exact effective target with valid coverage, attestation and current quota', () => {
    const db = openDatabase(':memory:');
    try {
      migrate(db);
      let clock = now;
      const contexts = new ProviderContextsRepo(db, () => clock);
      const first = contexts.finishDiscovery(contexts.beginDiscovery('claude'), identity);
      if (!first) throw new Error('Missing first context');
      clock += 5;
      const firstReading = { ...window, readAt: new Date(clock).toISOString() };
      expect(contexts.recordEvidence(first, { ...evidence(), quota: [firstReading] })).toBe(true);
      const context = contexts.current('claude');
      if (!context) throw new Error('Missing verified context');
      const decide = (
        copy = context,
        exact: DispatchTarget = target,
        selected = project,
        time = clock,
      ) => authorizeReadOnlyTarget(copy, selected, exact, 15, time);

      expect(decide()).toEqual({ allowed: true });
      const admission = evaluateReadOnlyAdmission(context, project, target, 15, clock);
      if (!admission.allowed) throw new Error('Missing exact admission binding');
      expect(
        evaluateReadOnlyAdmission(context, project, target, 15, clock, admission.binding).allowed,
      ).toBe(true);
      for (const changed of [
        { ...context, accountRef: 'different-account' },
        { ...context, workspaceRef: 'different-workspace' },
        { ...context, generation: context.generation + 1 },
        { ...context, revision: 'different-revision' },
      ]) {
        expect(
          evaluateReadOnlyAdmission(changed, project, target, 15, clock, admission.binding),
        ).toEqual({
          allowed: false,
          reason: 'coverage_unverified',
        });
      }
      expect(
        evaluateReadOnlyAdmission(context, project, target, 15, clock + 120_001, admission.binding)
          .allowed,
      ).toBe(false);
      expect(decide(context, { ...target, effort: 'max' })).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });
      expect(decide(context, { ...target, serviceTier: 'priority' })).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });
      expect(decide(context, { ...target, serviceTier: ' DEFAULT ' })).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });
      expect(decide(context, { ...target, effort: null })).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });
      expect(decide(context, target, { ...project, rootPath: 'C:/Outro projeto' })).toMatchObject({
        allowed: false,
        reason: 'coverage_unverified',
      });
      expect(decide({ ...context, workspaceRef: null })).toMatchObject({ allowed: false });
      for (const verdict of ['excluded', 'unknown'] as const) {
        const copy = evidence();
        copy.coverage = copy.coverage.map((proof) => ({ ...proof, verdict }));
        expect(decide({ ...context, evidence: copy })).toMatchObject({
          allowed: false,
          reason: verdict === 'excluded' ? 'billing_blocked' : 'coverage_unverified',
        });
      }
      expect(decide({ ...context, evidence: { ...evidence(), attestations: [] } })).toMatchObject({
        allowed: false,
        reason: 'attestation_required',
      });
      const otherModel = {
        ...evidence(),
        capabilities: evidence().capabilities.map((item) => ({
          ...item,
          effectiveTarget: { ...item.effectiveTarget, model: 'another-model' },
        })),
      };
      expect(decide({ ...context, evidence: otherModel })).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });
      const depleted = {
        ...evidence(),
        quota: [{ ...window, usedPct: 92, remainingFraction: 0.08 }],
      };
      expect(decide({ ...context, evidence: depleted })).toMatchObject({
        allowed: false,
        reason: 'quota_floor',
      });
      const missingWeekly = evidence();
      for (const proof of missingWeekly.coverage)
        proof.quotaWindows.push({ bucket: 'general', window: '7d' });
      expect(decide({ ...context, evidence: missingWeekly })).toMatchObject({
        allowed: false,
        reason: 'quota_unverified',
      });
      expect(decide(context, target, project, now + 121_000)).toMatchObject({
        allowed: false,
        reason: 'capability_unverified',
      });

      clock += 10;
      const refresh = contexts.finishDiscovery(contexts.beginDiscovery('claude'), identity);
      if (!refresh) throw new Error('Missing refreshed context');
      expect(refresh.generation).toBe(first.generation);
      expect(decide(refresh)).toMatchObject({ allowed: false, reason: 'coverage_unverified' });
      const older = {
        ...window,
        usedPct: 1,
        remainingFraction: 0.99,
      };
      expect(() => contexts.recordEvidence(refresh, { ...evidence(), quota: [older] })).toThrow(
        'older than the last valid reading',
      );
      for (const invalid of [
        { readAt: null },
        { readAt: 'malformed' },
        { readAt: '2026-12-08T23:20:00.005' },
        { readAt: new Date(clock + 1).toISOString() },
        { resetsAt: 'malformed' },
        { resetsAt: '' },
        { resetsAt: firstReading.readAt },
      ]) {
        expect(() =>
          contexts.recordEvidence(refresh, {
            ...evidence(),
            quota: [{ ...firstReading, ...invalid }],
          }),
        ).toThrow('Invalid observation time');
      }
      expect(contexts.current('claude')?.evidence.quota[0]?.lastValid).toMatchObject({
        usedPct: 35,
        readAt: firstReading.readAt,
      });
      clock = now + 1;
      expect(() => contexts.recordEvidence(refresh, { ...evidence(), quota: [older] })).toThrow(
        'older than the last valid reading',
      );
      clock = now + 15;
      const unavailable: QuotaWindow = {
        ...window,
        usedPct: null,
        remainingFraction: null,
        state: 'unavailable',
        reason: 'unavailable',
        lastValid: { ...window, usedPct: 98 },
      };
      expect(contexts.recordEvidence(first, evidence())).toBe(false);
      expect(contexts.recordEvidence(refresh, { ...evidence(), quota: [unavailable] })).toBe(true);
      const updated = contexts.current('claude');
      if (!updated) throw new Error('Missing current context');
      expect(updated.evidence.quota[0]?.lastValid?.usedPct).toBe(35);
      expect(decide(updated)).toMatchObject({ allowed: false, reason: 'quota_unverified' });

      contexts.revokeAttestation('claude', 'usage_credits_off');
      const revokedAt = clock;
      clock -= 2;
      contexts.revokeAttestation('claude', 'usage_credits_off');
      const revoked = contexts.current('claude');
      if (!revoked) throw new Error('Missing context after revocation');
      expect(revoked.revokedAttestations.usage_credits_off).toBe(revokedAt);
      clock = revokedAt;
      expect(decide(revoked)).toMatchObject({ allowed: false, reason: 'attestation_required' });

      const expiredRead = contexts.beginDiscovery('claude');
      clock += 31_000;
      expect(contexts.finishDiscovery(expiredRead, identity)).toBeNull();
      expect(contexts.current('claude')).toBeNull();

      clock += 301_000;
      expect(contexts.current('claude')).toBeNull();
    } finally {
      db.close();
    }
  });

  it('preserves only history for omitted quota windows and rejects duplicate keys', () => {
    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const contexts = new ProviderContextsRepo(db, () => now);
      const first = contexts.finishDiscovery(contexts.beginDiscovery('claude'), identity);
      if (!first) throw new Error('Missing first context');
      expect(contexts.recordEvidence(first, evidence())).toBe(true);

      const second = contexts.finishDiscovery(contexts.beginDiscovery('claude'), identity);
      if (!second) throw new Error('Missing refreshed context');
      expect(() =>
        contexts.recordEvidence(second, { ...evidence(), quota: [window, window] }),
      ).toThrow('Duplicate quota window');
      expect(contexts.recordEvidence(second, { ...evidence(), quota: [] })).toBe(true);
      const updated = contexts.current('claude');
      if (!updated) throw new Error('Missing current context');
      expect(updated.evidence.quota).toMatchObject([
        { state: 'unavailable', usedPct: null, readAt: null, lastValid: { usedPct: 35 } },
      ]);
      expect(authorizeReadOnlyTarget(updated, project, target, 15, now)).toMatchObject({
        allowed: false,
        reason: 'quota_unverified',
      });
    } finally {
      db.close();
    }
  });

  it('keeps historical providers ineligible when native workspace identity is unavailable', () => {
    const db = openDatabase(':memory:');
    try {
      migrate(db);
      const contexts = new ProviderContextsRepo(db, () => now);
      const unknown = contexts.finishDiscovery(contexts.beginDiscovery('claude'), {
        ...identity,
        nativeWorkspaceId: null,
      });
      if (!unknown) throw new Error('Missing observation');
      expect(contexts.current('claude')).toBeNull();
      expect(contexts.recordEvidence(unknown, evidence())).toBe(false);
      expect(authorizeReadOnlyTarget(unknown, project, target, 15, now)).toMatchObject({
        allowed: false,
        reason: 'coverage_unverified',
      });
    } finally {
      db.close();
    }
  });
});

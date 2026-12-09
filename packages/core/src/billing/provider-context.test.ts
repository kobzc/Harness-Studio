import type { DispatchTarget, Project, QuotaWindow } from '@hs/protocol';
import { describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { ProviderContextsRepo } from '../db/repos/provider-contexts.js';
import { openDatabase } from '../db/sqlite.js';
import {
  authorizeReadOnlyTarget,
  type ContextEvidence,
  type ProviderIdentity,
} from './provider-context.js';

const now = Date.parse('2026-12-08T23:20:00Z');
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
      expect(contexts.recordEvidence(first, evidence())).toBe(true);
      const context = contexts.current('claude');
      if (!context) throw new Error('Missing verified context');
      const decide = (
        copy = context,
        exact: DispatchTarget = target,
        selected = project,
        time = clock,
      ) => authorizeReadOnlyTarget(copy, selected, exact, 15, time);

      expect(decide()).toEqual({ allowed: true });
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
      const revoked = contexts.current('claude');
      if (!revoked) throw new Error('Missing context after revocation');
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

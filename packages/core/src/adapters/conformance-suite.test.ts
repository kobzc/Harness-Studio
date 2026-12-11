import { OFFICIAL_PROVIDER_MANIFESTS, type QuotaWindow } from '@hs/protocol';
import { expect, it } from 'vitest';
import { type ConformanceEvidence, evaluateProviderConformance } from './conformance-suite.js';

it.each(OFFICIAL_PROVIDER_MANIFESTS)(
  'assesses the $id contract fixture and detects billing and accounting violations',
  (manifest) => {
    const quota = (state: QuotaWindow['state']): QuotaWindow => ({
      providerId: manifest.id,
      state,
      plan: 'unknown',
      bucket: 'fixture',
      window: state,
      usedPct: state === 'observed' ? 40 : null,
      remainingFraction: null,
      source: 'fixture',
      readAt: '2026-12-11T00:00:00Z',
      resetsAt: null,
      lastValid: null,
      rawRef: null,
      reason: state === 'unavailable' ? 'fixture unavailable' : null,
    });
    const evidence: ConformanceEvidence = {
      manifest,
      proof: {
        readOnlyEnforced: true,
        beforeTreeHash: 'a'.repeat(64),
        afterTreeHash: 'a'.repeat(64),
        additionalBilling: false,
        origin: 'fixture',
      },
      stop: { requested: true, acknowledged: true, processExited: true, effects: 'none' },
      usage: [
        {
          session: 'fixture',
          turn: 'turn',
          sequence: 1,
          input: 12,
          output: 4,
          cacheRead: 2,
          cacheWrite: 0,
          attributed: true,
        },
      ],
      quota: [quota('observed'), quota('unavailable'), quota('not_applicable')],
      custody: { loginOwner: 'native_cli', capturedCredentials: 0, forwardedSecrets: 0 },
    };
    expect(evaluateProviderConformance(evidence)).toEqual({
      passed: true,
      origin: 'fixture',
      failures: [],
    });
    expect(
      evaluateProviderConformance({
        ...evidence,
        proof: { ...evidence.proof, additionalBilling: true },
        usage: [...evidence.usage, ...evidence.usage],
      }).failures,
    ).toEqual(['additional_billing', 'token_attribution']);
    expect(
      evaluateProviderConformance({ ...evidence, stop: { ...evidence.stop, processExited: false } })
        .failures,
    ).toEqual(['termination_proof']);
  },
);

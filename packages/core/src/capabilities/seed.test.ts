import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAPABILITY_KEYS,
  CapabilityKeySchema,
  type CapabilityRow,
  CapabilitySchema,
  ProviderIdSchema,
  RUNTIME_IDS,
  type RuntimeId,
  RuntimeIdSchema,
} from '@hs/protocol';
import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  CAPABILITY_SEED as INDEX_CAPABILITY_SEED,
  getCapabilitySeed as indexGetCapabilitySeed,
} from '../index.js';
import { CAPABILITY_SEED, type CapabilitySeedRow, getCapabilitySeed } from './seed.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));

const EXPECTED_RUNTIME_META: Record<
  RuntimeId,
  { providerId: 'codex' | 'antigravity' | 'claude'; cliVersion: string }
> = {
  'codex-appserver': { providerId: 'codex', cliVersion: '0.173.0' },
  'agy-headless': { providerId: 'antigravity', cliVersion: '1.5.23' },
  'agy-acp': { providerId: 'antigravity', cliVersion: '1.5.23' },
  'claude-streamjson': { providerId: 'claude', cliVersion: '2.1.334' },
};

function findEntry(
  runtimeId: RuntimeId,
  name: (typeof CAPABILITY_KEYS)[number],
): CapabilitySeedRow {
  const found = CAPABILITY_SEED.find((row) => row.runtimeId === runtimeId && row.name === name);
  if (!found) {
    throw new Error(`Missing capability seed entry for ${runtimeId}:${name}`);
  }
  return found;
}

describe('CAPABILITY_SEED (M0.8 verified capability matrix)', () => {
  test('validates every row against CapabilitySchema and @hs/protocol CapabilityRow contracts', () => {
    expectTypeOf(CAPABILITY_SEED).toEqualTypeOf<readonly CapabilityRow[]>();
    expect(CAPABILITY_SEED).toHaveLength(RUNTIME_IDS.length * CAPABILITY_KEYS.length);

    for (const row of CAPABILITY_SEED) {
      CapabilitySchema.parse(row);
      ProviderIdSchema.parse(row.providerId);
      RuntimeIdSchema.parse(row.runtimeId);
      CapabilityKeySchema.parse(row.name);

      const expectedMeta = EXPECTED_RUNTIME_META[row.runtimeId];
      expect(row.providerId).toBe(expectedMeta.providerId);
      expect(row.cliVersion).toBe(expectedMeta.cliVersion);
      expect(row.probedAt).toBe('2026-12-04T22:00:00Z');
      expect(row.evidenceRef?.trim().length).toBeGreaterThan(0);
      expect(row.note?.trim().length).toBeGreaterThan(0);
    }
  });

  test('covers all 4 runtimes x all 18 CapabilityKeys (72 rows) with zero duplicates', () => {
    const keys = new Set<string>();
    for (const row of CAPABILITY_SEED) {
      keys.add(`${row.runtimeId}:${row.name}`);
    }
    expect(keys.size).toBe(72);

    for (const runtimeId of RUNTIME_IDS) {
      for (const capabilityKey of CAPABILITY_KEYS) {
        expect(keys.has(`${runtimeId}:${capabilityKey}`), `${runtimeId}:${capabilityKey}`).toBe(
          true,
        );
      }
    }
  });

  test('encodes exact officialChatSharesQuota requirements', () => {
    const claudeShare = findEntry('claude-streamjson', 'officialChatSharesQuota');
    expect(claudeShare.state).toBe('supported');
    expect(claudeShare.source).toBe('docs');

    const codexShare = findEntry('codex-appserver', 'officialChatSharesQuota');
    expect(codexShare.state).toBe('supported');
    expect(codexShare.source).toBe('docs');
    expect(codexShare.note).toContain('12/2026');

    for (const agyRuntime of ['agy-headless', 'agy-acp'] as const) {
      const agyShare = findEntry(agyRuntime, 'officialChatSharesQuota');
      expect(agyShare.state).toBe('unknown');
      expect(agyShare.source).toBe('manual');
      expect(agyShare.note).toContain('gemini.google.com');
    }
  });

  test('encodes verified M0.3 codex-appserver probed capabilities', () => {
    expect(findEntry('codex-appserver', 'quotaPush').state).toBe('supported');
    expect(findEntry('codex-appserver', 'quotaRead').state).toBe('supported');
    expect(findEntry('codex-appserver', 'creditBalanceRead').state).toBe('supported');
    expect(findEntry('codex-appserver', 'diffEvents').state).toBe('supported');
    expect(findEntry('codex-appserver', 'interrupt').state).toBe('supported');
    expect(findEntry('codex-appserver', 'interactiveApprovals').state).toBe('supported');
    expect(findEntry('codex-appserver', 'turnTokenUsage').state).toBe('supported');
    expect(findEntry('codex-appserver', 'sessionResume').state).toBe('supported');
    expect(findEntry('codex-appserver', 'nativeHooks').state).toBe('supported');
    expect(findEntry('codex-appserver', 'restrictedFlag').state).toBe('unsupported');
  });

  test('encodes verified M0.4 antigravity headless vs ACP differences', () => {
    expect(findEntry('agy-acp', 'turnTokenUsage').state).toBe('supported');
    expect(findEntry('agy-acp', 'interactiveApprovals').state).toBe('supported');
    expect(findEntry('agy-acp', 'mcpAttach').state).toBe('supported');
    expect(findEntry('agy-acp', 'thirdPartyModels').state).toBe('supported');
    expect(findEntry('agy-acp', 'diffEvents').state).toBe('supported');
    expect(findEntry('agy-acp', 'interrupt').state).toBe('supported');
    expect(findEntry('agy-acp', 'quotaRead').state).toBe('unsupported');

    expect(findEntry('agy-headless', 'interactiveApprovals').state).toBe('unsupported');
    expect(findEntry('agy-headless', 'mcpAttach').state).toBe('unsupported');
    expect(findEntry('agy-headless', 'readOnlyMode').state).toBe('supported');
    expect(findEntry('agy-headless', 'readOnlyMode').note).toContain('--mode plan');
    expect(findEntry('agy-headless', 'quotaRead').state).toBe('supported');
    expect(findEntry('agy-headless', 'creditBalanceRead').state).toBe('supported');
    expect(findEntry('agy-headless', 'turnTokenUsage').state).toBe('supported');
  });

  test('encodes verified M0.5 claude-streamjson probed capabilities', () => {
    expect(findEntry('claude-streamjson', 'restrictedFlag').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'readOnlyMode').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'interactiveApprovals').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'mcpAttach').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'quotaRead').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'quotaPush').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'turnTokenUsage').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'sessionResume').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'interrupt').state).toBe('supported');
    expect(findEntry('claude-streamjson', 'creditBalanceRead').state).toBe('unsupported');
  });

  test('getCapabilitySeed returns all rows or filters cleanly by runtimeId', () => {
    expect(getCapabilitySeed()).toHaveLength(72);
    expect(INDEX_CAPABILITY_SEED).toBe(CAPABILITY_SEED);
    expect(indexGetCapabilitySeed()).toBe(CAPABILITY_SEED);

    for (const runtimeId of RUNTIME_IDS) {
      const subset = getCapabilitySeed(runtimeId);
      expect(subset).toHaveLength(CAPABILITY_KEYS.length);
      expect(subset.every((row) => row.runtimeId === runtimeId)).toBe(true);
    }
  });

  test('every evidenceRef resolves to an existing repository file', () => {
    for (const row of CAPABILITY_SEED) {
      expect(row.evidenceRef).toBeDefined();
      const [relPath] = (row.evidenceRef ?? '').split('#');
      expect(relPath).toBeTruthy();
      expect(existsSync(join(REPO_ROOT, relPath ?? '')), row.evidenceRef).toBe(true);
    }
  });
});

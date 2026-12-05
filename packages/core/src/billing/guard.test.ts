import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AttestationRow } from '@hs/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { migrate } from '../db/migrate.js';
import { AttestationsRepo } from '../db/repos/attestations.js';
import { openDatabase } from '../db/sqlite.js';
import * as coreIndex from '../index.js';
import {
  ATTESTATION_NAMES,
  ATTESTATION_TTL_DAYS,
  checkProviderAttestations,
} from './attestations.js';
import { scanClaudeAgentModels } from './claude-agents-scan.js';
import { checkCoverage, checkDispatch } from './guard.js';
import { isFableModel, isWindowApplicable, normalizeModelId, PLAN_COVERAGE } from './plans.js';

const NOW = '2026-12-05T12:00:00Z';
const DAYS_AGO_10 = '2026-11-25T12:00:00Z';
const DAYS_AGO_30_EXACT = '2026-11-05T12:00:00Z';
const DAYS_AGO_30_PLUS_1S = '2026-11-05T11:59:59Z';
const DAYS_AGO_31 = '2026-11-04T12:00:00Z';

const VALID_AGY_ATTESTATION: AttestationRow = {
  provider: 'antigravity',
  name: ATTESTATION_NAMES.ANTIGRAVITY_OVERAGES_NEVER,
  value: true,
  attestedAt: DAYS_AGO_10,
};

const VALID_CLAUDE_ATTESTATION: AttestationRow = {
  provider: 'claude',
  name: ATTESTATION_NAMES.CLAUDE_USAGE_CREDITS_OFF,
  value: true,
  attestedAt: DAYS_AGO_10,
};

const tempDirs: string[] = [];

function createTempProjectWithAgent(fileName: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-guard-'));
  tempDirs.push(dir);
  const agentsDir = join(dir, '.claude', 'agents');
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, fileName), content, 'utf8');
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('billing/plans (PLAN_COVERAGE)', () => {
  test('encodes exact notApplicableWindows including codex:team (Ledger Ruling)', () => {
    expect(PLAN_COVERAGE['codex:pro'].notApplicableWindows).toEqual(['5h']);
    expect(PLAN_COVERAGE['antigravity:free'].notApplicableWindows).toEqual(['5h']);
    expect(PLAN_COVERAGE['antigravity:plus'].notApplicableWindows).toEqual(['5h']);
    expect(PLAN_COVERAGE['claude:ultra'].notApplicableWindows).toEqual(['5h']);

    // Both 5h and 7d windows applicable (M0.3 P8 confirmed codex:team has both)
    expect(PLAN_COVERAGE['codex:plus'].notApplicableWindows).toEqual([]);
    expect(PLAN_COVERAGE['codex:team'].notApplicableWindows).toEqual([]);
    expect(PLAN_COVERAGE['antigravity:pro'].notApplicableWindows).toEqual([]);
    expect(PLAN_COVERAGE['antigravity:ultra'].notApplicableWindows).toEqual([]);
    expect(PLAN_COVERAGE['claude:pro'].notApplicableWindows).toEqual([]);
    expect(PLAN_COVERAGE['claude:max'].notApplicableWindows).toEqual([]);

    expect(isWindowApplicable('codex:pro', '5h')).toBe(false);
    expect(isWindowApplicable('codex:pro', '7d')).toBe(true);
    expect(isWindowApplicable('codex:team', '5h')).toBe(true);
    expect(isWindowApplicable('codex:team', '7d')).toBe(true);
    expect(isWindowApplicable('antigravity:free', '5h')).toBe(false);
    expect(isWindowApplicable('antigravity:plus', '5h')).toBe(false);
    expect(isWindowApplicable('claude:ultra', '5h')).toBe(false);
  });

  test('covers all Codex models on codex:team', () => {
    for (const model of ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra']) {
      const result = checkCoverage({
        provider: 'codex',
        plan: 'codex:team',
        model,
        serviceTier: 'standard',
      });
      expect(result.ok).toBe(true);
      expect(result.reason).toBeNull();
      expect(result.notApplicableWindows).toEqual([]);
    }
  });
});

describe('billing/guard (Step 1 plan matrix)', () => {
  test('blocks fable and claude-fable-* on claude:pro with fable_on_pro', () => {
    for (const model of ['fable', 'claude-fable-5-2', 'claude-fable-6-0', 'FABLE']) {
      const cov = checkCoverage({
        provider: 'claude',
        plan: 'claude:pro',
        model,
      });
      expect(cov.ok).toBe(false);
      expect(cov.reason).toBe('fable_on_pro');
    }
  });

  test('blocks subagent fable and scanned .claude/agents/*.md fable on claude:pro with fable_on_pro', () => {
    const viaSubagentParam = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      subagentModels: ['haiku', 'fable'],
    });
    expect(viaSubagentParam.ok).toBe(false);
    expect(viaSubagentParam.reason).toBe('fable_on_pro');

    const viaFallbackParam = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      fallbackModels: ['claude-fable-5-2'],
    });
    expect(viaFallbackParam.ok).toBe(false);
    expect(viaFallbackParam.reason).toBe('fable_on_pro');

    const projectRoot = createTempProjectWithAgent(
      'architect.md',
      ['---', 'name: architect', 'model: fable', '---', '# Architect'].join('\n'),
    );
    const viaProjectScan = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(viaProjectScan.ok).toBe(false);
    expect(viaProjectScan.reason).toBe('fable_on_pro');
    expect(viaProjectScan.scannedClaudeAgents?.fableAgents).toHaveLength(1);
  });

  test('allows fable on claude:max (coverage and attested dispatch)', () => {
    const cov = checkCoverage({
      provider: 'claude',
      plan: 'claude:max',
      model: 'fable',
    });
    expect(cov.ok).toBe(true);
    expect(cov.reason).toBeNull();
    expect(cov.normalizedModel).toBe('claude-fable-5-2');

    const dispatch = checkDispatch({
      provider: 'claude',
      plan: 'claude:max',
      model: 'fable',
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(dispatch.ok).toBe(true);
    expect(dispatch.reason).toBeNull();
  });

  test('blocks speed fast and ultrafast without confirmation with speed_requires_confirmation', () => {
    const fastBlocked = checkDispatch({
      provider: 'codex',
      plan: 'codex:plus',
      model: 'gpt-6.2-sol',
      speed: 'fast',
      now: NOW,
    });
    expect(fastBlocked.ok).toBe(false);
    expect(fastBlocked.reason).toBe('speed_requires_confirmation');

    const ultrafastBlocked = checkDispatch({
      provider: 'codex',
      plan: 'codex:plus',
      model: 'gpt-6.2-sol',
      speed: 'ultrafast',
      now: NOW,
    });
    expect(ultrafastBlocked.ok).toBe(false);
    expect(ultrafastBlocked.reason).toBe('speed_requires_confirmation');

    const fastConfirmed = checkDispatch({
      provider: 'codex',
      plan: 'codex:plus',
      model: 'gpt-6.2-sol',
      speed: 'fast',
      confirmedSpeed: true,
      now: NOW,
    });
    expect(fastConfirmed.ok).toBe(true);
    expect(fastConfirmed.reason).toBeNull();
  });

  test('blocks unknown model, unknown plan, and provider-plan mismatch with coverage_unknown', () => {
    const unknownModel = checkCoverage({
      provider: 'codex',
      plan: 'codex:plus',
      model: 'gpt-99-nonexistent',
    });
    expect(unknownModel.ok).toBe(false);
    expect(unknownModel.reason).toBe('coverage_unknown');

    const unknownPlan = checkCoverage({
      provider: 'claude',
      plan: 'unknown',
      model: 'claude-sonnet-5-5',
    });
    expect(unknownPlan.ok).toBe(false);
    expect(unknownPlan.reason).toBe('coverage_unknown');

    const mismatchedPlan = checkCoverage({
      provider: 'claude',
      plan: 'codex:plus',
      model: 'claude-sonnet-5-5',
    });
    expect(mismatchedPlan.ok).toBe(false);
    expect(mismatchedPlan.reason).toBe('coverage_unknown');
  });

  test('allows checkCoverage without attestation on covered models', () => {
    const agyCov = checkCoverage({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
    });
    expect(agyCov.ok).toBe(true);
    expect(agyCov.reason).toBeNull();

    const claudeCov = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
    });
    expect(claudeCov.ok).toBe(true);
    expect(claudeCov.reason).toBeNull();
  });

  test('blocks Antigravity and Claude dispatch without attestation or expired (31 days) with overages_not_attested', () => {
    expect(ATTESTATION_TTL_DAYS).toBe(30);

    // Antigravity missing
    const agyMissing = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      now: NOW,
    });
    expect(agyMissing.ok).toBe(false);
    expect(agyMissing.reason).toBe('overages_not_attested');

    // Antigravity expired (31 days)
    const agyExpired31 = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          attestedAt: DAYS_AGO_31,
        },
      ],
      now: NOW,
    });
    expect(agyExpired31.ok).toBe(false);
    expect(agyExpired31.reason).toBe('overages_not_attested');

    // Antigravity exact 30-day boundary -> valid
    const agyBoundary30 = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          attestedAt: DAYS_AGO_30_EXACT,
        },
      ],
      now: NOW,
    });
    expect(agyBoundary30.ok).toBe(true);
    expect(agyBoundary30.reason).toBeNull();

    // Antigravity 30 days + 1 second -> expired
    const agyExpiredBoundary = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          attestedAt: DAYS_AGO_30_PLUS_1S,
        },
      ],
      now: NOW,
    });
    expect(agyExpiredBoundary.ok).toBe(false);
    expect(agyExpiredBoundary.reason).toBe('overages_not_attested');

    // Antigravity explicitly false
    const agyDenied = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          value: false,
        },
      ],
      now: NOW,
    });
    expect(agyDenied.ok).toBe(false);
    expect(agyDenied.reason).toBe('overages_not_attested');

    // Claude Extra Usage missing & expired (31 days)
    const claudeMissing = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      now: NOW,
    });
    expect(claudeMissing.ok).toBe(false);
    expect(claudeMissing.reason).toBe('overages_not_attested');

    const claudeExpired = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      attestations: [
        {
          ...VALID_CLAUDE_ATTESTATION,
          attestedAt: DAYS_AGO_31,
        },
      ],
      now: NOW,
    });
    expect(claudeExpired.ok).toBe(false);
    expect(claudeExpired.reason).toBe('overages_not_attested');
  });

  test('integrates directly with SQLite AttestationsRepo', () => {
    const handle = openDatabase(':memory:');
    try {
      migrate(handle);
      const repo = new AttestationsRepo(handle);

      expect(checkProviderAttestations('antigravity', repo, { now: NOW }).ok).toBe(false);

      repo.set('antigravity', ATTESTATION_NAMES.ANTIGRAVITY_OVERAGES_NEVER, true, DAYS_AGO_10);

      const dispatch = checkDispatch({
        provider: 'antigravity',
        plan: 'antigravity:pro',
        model: 'gemini-4-neon',
        attestations: repo,
        now: NOW,
      });
      expect(dispatch.ok).toBe(true);
      expect(dispatch.reason).toBeNull();
    } finally {
      handle.close();
    }
  });
});

describe('billing/guard (Gate M0 Condition #2 — effectiveModel & serviceTier)', () => {
  test('blocks silent model fallback when effectiveModel diverges from requested model (Claude plan mode haiku -> sonnet)', () => {
    const cov = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'haiku',
      effectiveModel: 'claude-sonnet-5-5',
    });
    expect(cov.ok).toBe(false);
    expect(cov.reason).toBe('silent_model_fallback');
    expect(cov.normalizedModel).toBe('claude-haiku-5-5');
    expect(cov.normalizedEffectiveModel).toBe('claude-sonnet-5-5');
    expect(cov.violations[0]?.details).toMatchObject({
      requestedModel: 'haiku',
      normalizedRequestedModel: 'claude-haiku-5-5',
      effectiveModel: 'claude-sonnet-5-5',
      normalizedEffectiveModel: 'claude-sonnet-5-5',
    });

    // Matching alias and canonical ID must NOT trigger silent_model_fallback
    const sameCanonical = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'haiku',
      effectiveModel: 'claude-haiku-5-5',
    });
    expect(sameCanonical.ok).toBe(true);
    expect(sameCanonical.reason).toBeNull();

    // Explicitly allowing fallback permits covered effectiveModel
    const explicitlyAllowed = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'haiku',
      effectiveModel: 'claude-sonnet-5-5',
      allowModelFallback: true,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(explicitlyAllowed.ok).toBe(true);
  });

  test('always evaluates coverage of effectiveModel even when allowModelFallback is true', () => {
    const effectiveFableOnPro = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'sonnet',
      effectiveModel: 'claude-fable-5-2',
      allowModelFallback: true,
    });
    expect(effectiveFableOnPro.ok).toBe(false);
    expect(effectiveFableOnPro.reason).toBe('fable_on_pro');

    const effectiveUnknown = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'sonnet',
      effectiveModel: 'claude-mystery-9-0',
      allowModelFallback: true,
    });
    expect(effectiveUnknown.ok).toBe(false);
    expect(effectiveUnknown.reason).toBe('coverage_unknown');
  });

  test('blocks Codex defaultServiceTier: "priority" on gpt-6.1-terra and gpt-6.2-astra unless confirmed', () => {
    for (const model of ['gpt-6.1-terra', 'gpt-6.2-astra']) {
      const covBlocked = checkCoverage({
        provider: 'codex',
        plan: 'codex:team',
        model,
        serviceTier: 'priority',
      });
      expect(covBlocked.ok).toBe(false);
      expect(covBlocked.reason).toBe('service_tier_requires_confirmation');

      const dispatchBlocked = checkDispatch({
        provider: 'codex',
        plan: 'codex:team',
        model,
        serviceTier: 'priority',
        now: NOW,
      });
      expect(dispatchBlocked.ok).toBe(false);
      expect(dispatchBlocked.reason).toBe('service_tier_requires_confirmation');

      const confirmed = checkDispatch({
        provider: 'codex',
        plan: 'codex:team',
        model,
        serviceTier: 'priority',
        confirmedServiceTier: true,
        now: NOW,
      });
      expect(confirmed.ok).toBe(true);
      expect(confirmed.reason).toBeNull();

      // Standard service tier passes cleanly
      const standardTier = checkDispatch({
        provider: 'codex',
        plan: 'codex:team',
        model,
        serviceTier: 'standard',
        now: NOW,
      });
      expect(standardTier.ok).toBe(true);
      expect(standardTier.reason).toBeNull();
    }

    // Omitting serviceTier on default-priority Codex models allows routing check (checkCoverage)
    // with advisory warning, but fails closed in checkDispatch unless explicitly confirmed or overridden
    for (const model of ['gpt-6.1-terra', 'gpt-6.2-astra']) {
      const covOmitted = checkCoverage({
        provider: 'codex',
        plan: 'codex:team',
        model,
      });
      expect(covOmitted.ok).toBe(true);
      expect(covOmitted.warnings.some((w) => w.code === 'codex_default_priority_model')).toBe(true);

      const dispatchOmitted = checkDispatch({
        provider: 'codex',
        plan: 'codex:team',
        model,
        now: NOW,
      });
      expect(dispatchOmitted.ok).toBe(false);
      expect(dispatchOmitted.reason).toBe('service_tier_requires_confirmation');
      expect(dispatchOmitted.violations[0]?.details).toMatchObject({ model });

      const dispatchConfirmed = checkDispatch({
        provider: 'codex',
        plan: 'codex:team',
        model,
        confirmedServiceTier: true,
        now: NOW,
      });
      expect(dispatchConfirmed.ok).toBe(true);
      expect(dispatchConfirmed.reason).toBeNull();
    }

    // Effective model triggering default-priority reports the actual effective model in warning & violation details
    const covEffectivePriority = checkCoverage({
      provider: 'codex',
      plan: 'codex:team',
      model: 'gpt-6.2-sol',
      effectiveModel: 'gpt-6.1-terra',
      allowModelFallback: true,
    });
    expect(covEffectivePriority.ok).toBe(true);
    expect(covEffectivePriority.warnings).toContainEqual(
      expect.objectContaining({
        code: 'codex_default_priority_model',
        details: expect.objectContaining({ model: 'gpt-6.1-terra' }),
      }),
    );

    const dispatchEffectivePriority = checkDispatch({
      provider: 'codex',
      plan: 'codex:team',
      model: 'gpt-6.2-sol',
      effectiveModel: 'gpt-6.1-terra',
      allowModelFallback: true,
      now: NOW,
    });
    expect(dispatchEffectivePriority.ok).toBe(false);
    expect(dispatchEffectivePriority.reason).toBe('service_tier_requires_confirmation');
    expect(dispatchEffectivePriority.violations[0]?.details).toMatchObject({
      model: 'gpt-6.1-terra',
    });
  });

  test('blocks fast/ultrafast and unknown/indeterminate serviceTier values', () => {
    const fastTier = checkCoverage({
      provider: 'codex',
      plan: 'codex:team',
      model: 'gpt-6.2-sol',
      serviceTier: 'fast',
    });
    expect(fastTier.ok).toBe(false);
    expect(fastTier.reason).toBe('speed_requires_confirmation');

    const unknownTier = checkCoverage({
      provider: 'codex',
      plan: 'codex:team',
      model: 'gpt-6.2-sol',
      serviceTier: 'unknown',
    });
    expect(unknownTier.ok).toBe(false);
    expect(unknownTier.reason).toBe('service_tier_unknown');

    const unrecognizedTier = checkDispatch({
      provider: 'codex',
      plan: 'codex:team',
      model: 'gpt-6.2-sol',
      serviceTier: 'mystery-tier',
      now: NOW,
    });
    expect(unrecognizedTier.ok).toBe(false);
    expect(unrecognizedTier.reason).toBe('service_tier_unknown');
  });

  test('enforces requiresConfirmation on checkDispatch and model exclusion on antigravity:free', () => {
    const needsConfirm = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-opus-5-5',
      requiresConfirmation: true,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(needsConfirm.ok).toBe(false);
    expect(needsConfirm.reason).toBe('dispatch_requires_confirmation');

    const confirmed = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-opus-5-5',
      requiresConfirmation: true,
      confirmedDispatch: true,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(confirmed.ok).toBe(true);

    const paidModelOnFree = checkCoverage({
      provider: 'antigravity',
      plan: 'antigravity:free',
      model: 'gemini-4-neon',
    });
    expect(paidModelOnFree.ok).toBe(false);
    expect(paidModelOnFree.reason).toBe('model_not_in_plan');
  });

  test('handles scanned Claude agent inherit/covered/unknown/max cases and invalid attestation timestamps', () => {
    const safeProject = createTempProjectWithAgent(
      'helper.md',
      ['---', 'name: helper', 'model: inherit', '---'].join('\n'),
    );
    expect(
      checkCoverage({
        provider: 'claude',
        plan: 'claude:pro',
        model: 'claude-sonnet-5-5',
        projectRoot: safeProject,
      }).ok,
    ).toBe(true);

    const fableProject = createTempProjectWithAgent(
      'architect.md',
      ['---', 'name: architect', 'model: fable', '---'].join('\n'),
    );
    expect(
      checkCoverage({
        provider: 'claude',
        plan: 'claude:max',
        model: 'claude-sonnet-5-5',
        projectRoot: fableProject,
      }).ok,
    ).toBe(true);

    const unknownAgentProject = createTempProjectWithAgent(
      'mystery.md',
      ['---', 'name: mystery', 'model: claude-quantum-9', '---'].join('\n'),
    );
    const unknownAgentRes = checkCoverage({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot: unknownAgentProject,
    });
    expect(unknownAgentRes.ok).toBe(false);
    expect(unknownAgentRes.reason).toBe('coverage_unknown');

    // Invalid and future attestation timestamps fail closed
    const badDate = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          attestedAt: 'not-a-valid-date',
        },
      ],
      now: NOW,
    });
    expect(badDate.ok).toBe(false);
    expect(badDate.reason).toBe('overages_not_attested');

    const futureDate = checkDispatch({
      provider: 'antigravity',
      plan: 'antigravity:pro',
      model: 'gemini-4-hydrogen',
      attestations: [
        {
          ...VALID_AGY_ATTESTATION,
          attestedAt: '2026-12-06T12:00:00Z',
        },
      ],
      now: NOW,
    });
    expect(futureDate.ok).toBe(false);
    expect(futureDate.reason).toBe('overages_not_attested');
  });

  test('fails closed in checkDispatch when .claude/agents scan emits warnings (malformed frontmatter, unclosed quote, unreadable dir)', () => {
    // Plain markdown without frontmatter emits zero warnings and remains allowed
    const plainProject = createTempProjectWithAgent(
      'README.md',
      '# Agent notes without YAML frontmatter\n',
    );
    const plainRes = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot: plainProject,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(plainRes.ok).toBe(true);
    expect(plainRes.reason).toBeNull();

    // Unclosed frontmatter -> blocks checkDispatch with coverage_unknown
    const unclosedFrontmatterProject = createTempProjectWithAgent(
      'broken.md',
      ['---', 'name: broken', 'model: fable', '# missing closing delimiter'].join('\n'),
    );
    const unclosedRes = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot: unclosedFrontmatterProject,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(unclosedRes.ok).toBe(false);
    expect(unclosedRes.reason).toBe('coverage_unknown');

    // Unclosed quote in model scalar -> blocks checkDispatch with coverage_unknown
    const unclosedQuoteProject = createTempProjectWithAgent(
      'quoted.md',
      ['---', 'name: quoted', 'model: "fable', '---'].join('\n'),
    );
    const quotedRes = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot: unclosedQuoteProject,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(quotedRes.ok).toBe(false);
    expect(quotedRes.reason).toBe('coverage_unknown');

    // Unreadable `.claude/agents` path (regular file instead of directory -> ENOTDIR warning)
    const unreadableRoot = mkdtempSync(join(tmpdir(), 'hs-guard-enotdir-'));
    tempDirs.push(unreadableRoot);
    mkdirSync(join(unreadableRoot, '.claude'), { recursive: true });
    writeFileSync(join(unreadableRoot, '.claude', 'agents'), 'not a directory', 'utf8');
    const unreadableRes = checkDispatch({
      provider: 'claude',
      plan: 'claude:pro',
      model: 'claude-sonnet-5-5',
      projectRoot: unreadableRoot,
      attestations: [VALID_CLAUDE_ATTESTATION],
      now: NOW,
    });
    expect(unreadableRes.ok).toBe(false);
    expect(unreadableRes.reason).toBe('coverage_unknown');
  });

  test('normalizes unknown model IDs to trimmed lowercase consistently across all providers', () => {
    expect(normalizeModelId('codex', '  GPT-99-Custom  ')).toBe('gpt-99-custom');
    expect(normalizeModelId('claude', '  Claude-Custom-9  ')).toBe('claude-custom-9');
    expect(normalizeModelId('antigravity', '  Gemini-99-Unknown  ')).toBe('gemini-99-unknown');
    expect(normalizeModelId('antigravity', 'orchestrator')).toBe('Orchestrator');
  });

  test('re-exports billing guard public API from @hs/core index', () => {
    expect(coreIndex.PLAN_COVERAGE).toBe(PLAN_COVERAGE);
    expect(coreIndex.isWindowApplicable).toBe(isWindowApplicable);
    expect(coreIndex.normalizeModelId).toBe(normalizeModelId);
    expect(coreIndex.isFableModel).toBe(isFableModel);
    expect(coreIndex.ATTESTATION_NAMES).toBe(ATTESTATION_NAMES);
    expect(coreIndex.ATTESTATION_TTL_DAYS).toBe(ATTESTATION_TTL_DAYS);
    expect(coreIndex.checkProviderAttestations).toBe(checkProviderAttestations);
    expect(coreIndex.scanClaudeAgentModels).toBe(scanClaudeAgentModels);
    expect(coreIndex.checkCoverage).toBe(checkCoverage);
    expect(coreIndex.checkDispatch).toBe(checkDispatch);
  });
});

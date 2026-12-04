import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRecording } from '@hs/core';
import { afterEach, describe, expect, test } from 'vitest';
import {
  assertQuotaGuard,
  diffsHaveMatchingHunks,
  evaluateModelListStatus,
  evaluateN2Status,
  evaluateP7Rep,
  evaluateP9Status,
  parseCodexProbeArgs,
  QuotaConfirmationError,
  resolveScenarioSelection,
  runN3ForbiddenGuardProbe,
  SCENARIO_CATALOG,
} from './codex-probe.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-m0-codex-probe-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('m0/codex-probe (offline CLI & catalog)', () => {
  test('catalog includes all P1-P12 and N1-N4 scenarios with accurate quota classification', () => {
    const ids = SCENARIO_CATALOG.map((entry) => entry.id);
    expect(ids).toEqual([
      'P1',
      'P2',
      'P3',
      'P4',
      'P5',
      'P6',
      'P7',
      'P8',
      'P9',
      'P10',
      'P11',
      'P12',
      'N1',
      'N2',
      'N3',
      'N4',
    ]);

    const nonTurn = SCENARIO_CATALOG.filter((s) => !s.consumesQuota).map((s) => s.id);
    expect(nonTurn).toEqual(['P1', 'P2', 'P11', 'P12', 'N3', 'N4']);

    const quotaTurn = SCENARIO_CATALOG.filter((s) => s.consumesQuota).map((s) => s.id);
    expect(quotaTurn).toEqual(['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'N1', 'N2']);
  });

  test('parseCodexProbeArgs validates flags and normalizes scenario ids', () => {
    const parsed = parseCodexProbeArgs([
      '--scenario',
      'p12',
      '--date',
      '2026-12-03',
      '--reps',
      '5',
    ]);
    expect(parsed.scenario).toBe('P12');
    expect(parsed.confirmQuota).toBe(false);
    expect(parsed.date).toBe('2026-12-03');
    expect(parsed.reps).toBe(5);

    const readonly = parseCodexProbeArgs(['--scenario', 'readonly-only']);
    expect(readonly.scenario).toBe('readonly-only');

    expect(() => parseCodexProbeArgs(['--scenario', 'INVALID'])).toThrow();
    expect(() => parseCodexProbeArgs(['--date', '2026-02-30'])).toThrow();
    expect(() => parseCodexProbeArgs(['--reps', '0'])).toThrow();
    expect(() => parseCodexProbeArgs(['--unknown-flag'])).toThrow();
  });

  test('refuses quota-consuming scenarios without --confirm-quota and allows non-turn scenarios', () => {
    const readonlySelection = resolveScenarioSelection('readonly-only');
    expect(readonlySelection.map((s) => s.id)).toEqual(['P1', 'P2', 'P11', 'P12', 'N3', 'N4']);
    expect(() => assertQuotaGuard(readonlySelection, false)).not.toThrow();

    for (const id of ['P1', 'P2', 'P11', 'P12', 'N3', 'N4'] as const) {
      expect(() => assertQuotaGuard(resolveScenarioSelection(id), false)).not.toThrow();
    }

    for (const id of [
      'P3',
      'P4',
      'P5',
      'P6',
      'P7',
      'P8',
      'P9',
      'P10',
      'N1',
      'N2',
      'all',
    ] as const) {
      const selected = resolveScenarioSelection(id);
      expect(() => assertQuotaGuard(selected, false)).toThrow(QuotaConfirmationError);
      expect(() => assertQuotaGuard(selected, true)).not.toThrow();
    }
  });

  test('CLI exits non-zero when --scenario P3 is run without --confirm-quota', () => {
    const probeScript = resolve(import.meta.dirname, 'codex-probe.ts');
    const registerScript = resolve(import.meta.dirname, 'ts-register.mjs');

    let exitStatus = 0;
    let stderrText = '';
    try {
      execFileSync(
        process.execPath,
        [
          '--import',
          pathToFileURL(registerScript).href,
          probeScript,
          '--scenario',
          'P3',
          '--date',
          '2026-12-03',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (err) {
      const procErr = err as { status?: number; stderr?: string };
      exitStatus = procErr.status ?? 1;
      stderrText = procErr.stderr ?? '';
    }

    expect(exitStatus).not.toBe(0);
    expect(stderrText).toContain('--confirm-quota');
  });

  test('N3 offline guard probe blocks forbidden methods with zero stream writes and records evidence', async () => {
    const outDir = createTempDir();
    const outcome = await runN3ForbiddenGuardProbe(outDir);

    expect(outcome.scenario).toBe('N3');
    expect(outcome.status).toBe('passed');
    expect(outcome.details).toMatchObject({
      blockedMethods: ['account/rateLimitResetCredit/consume', 'account/sendAddCreditsNudgeEmail'],
      bytesWritten: 0,
    });

    const entries = await readRecording(outcome.ndjsonFile);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    const summary = JSON.parse(readFileSync(outcome.summaryFile, 'utf8')) as {
      scenario: string;
      status: string;
    };
    expect(summary.scenario).toBe('N3');
    expect(summary.status).toBe('passed');
  });
});

describe('m0/codex-probe (P4 diff parity & scenario status evaluators)', () => {
  test('diffsHaveMatchingHunks passes for identical diffs and normalized CRLF / index / hunk-context differences', () => {
    const turnDiff = [
      '--- a/src/contracts/order.ts',
      '+++ b/src/contracts/order.ts',
      '@@ -1,3 +1,4 @@',
      '+// m0-p4-probe',
      ' export interface OrderItem {',
      '   sku: string;',
      '   qty: number;',
    ].join('\n');

    const gitDiff = [
      'diff --git a/src/contracts/order.ts b/src/contracts/order.ts',
      'index 1234567890abcdef1234567890abcdef12345678..fedcba0987654321fedcba0987654321fedcba09 100644',
      '--- a/src/contracts/order.ts',
      '+++ b/src/contracts/order.ts',
      '@@ -1,3 +1,4 @@ export interface OrderItem {',
      '+// m0-p4-probe',
      ' export interface OrderItem {',
      '   sku: string;',
      '   qty: number;',
    ].join('\r\n');

    expect(diffsHaveMatchingHunks(turnDiff, gitDiff)).toBe(true);
  });

  test('diffsHaveMatchingHunks handles hunk body lines starting with --- or +++ without confusing them with file headers', () => {
    const turnDiff = [
      '--- a/notes.sql',
      '+++ b/notes.sql',
      '@@ -1,2 +1,2 @@',
      '--- old comment',
      '+++ new comment',
      ' SELECT 1;',
    ].join('\n');

    const gitDiffSame = [
      'diff --git a/notes.sql b/notes.sql',
      'index 1111111..2222222 100644',
      '--- a/notes.sql',
      '+++ b/notes.sql',
      '@@ -1,2 +1,2 @@ SELECT',
      '--- old comment',
      '+++ new comment',
      ' SELECT 1;',
    ].join('\n');

    const gitDiffChanged = [
      '--- a/notes.sql',
      '+++ b/notes.sql',
      '@@ -1,2 +1,2 @@',
      '--- old comment',
      '+++ different comment',
      ' SELECT 1;',
    ].join('\n');

    expect(diffsHaveMatchingHunks(turnDiff, gitDiffSame)).toBe(true);
    expect(diffsHaveMatchingHunks(turnDiff, gitDiffChanged)).toBe(false);
  });

  test('diffsHaveMatchingHunks fails on diverged hunks, files, ranges, or empty diffs', () => {
    const baseDiff = [
      '--- a/src/contracts/order.ts',
      '+++ b/src/contracts/order.ts',
      '@@ -1,2 +1,3 @@',
      '+// m0-p4-probe',
      ' export interface OrderItem {',
      '   sku: string;',
    ].join('\n');

    const divergedBody = baseDiff.replace('+// m0-p4-probe', '+// something-else');
    const divergedRange = baseDiff.replace('@@ -1,2 +1,3 @@', '@@ -2,2 +2,3 @@');
    const divergedFile = baseDiff.replace('a/src/contracts/order.ts', 'a/src/contracts/other.ts');

    expect(diffsHaveMatchingHunks(baseDiff, divergedBody)).toBe(false);
    expect(diffsHaveMatchingHunks(baseDiff, divergedRange)).toBe(false);
    expect(diffsHaveMatchingHunks(baseDiff, divergedFile)).toBe(false);
    expect(diffsHaveMatchingHunks('', baseDiff)).toBe(false);
    expect(diffsHaveMatchingHunks(baseDiff, '')).toBe(false);
    expect(diffsHaveMatchingHunks('', '')).toBe(false);
    expect(
      diffsHaveMatchingHunks(
        'diff --git a/a.ts b/a.ts\nindex 111..222 100644',
        'diff --git a/a.ts b/a.ts\nindex 111..222 100644',
      ),
    ).toBe(false);
  });

  test('evaluateModelListStatus checks visibleCount for P2 and both visibleCount & allModelsCount for P12', () => {
    expect(evaluateModelListStatus({ scenarioId: 'P2', visibleCount: 3, allModelsCount: 3 })).toBe(
      'passed',
    );
    expect(evaluateModelListStatus({ scenarioId: 'P2', visibleCount: 0, allModelsCount: 0 })).toBe(
      'failed',
    );

    expect(evaluateModelListStatus({ scenarioId: 'P12', visibleCount: 2, allModelsCount: 4 })).toBe(
      'passed',
    );
    expect(evaluateModelListStatus({ scenarioId: 'P12', visibleCount: 0, allModelsCount: 4 })).toBe(
      'failed',
    );
    expect(evaluateModelListStatus({ scenarioId: 'P12', visibleCount: 2, allModelsCount: 0 })).toBe(
      'failed',
    );
  });

  test('evaluateP9Status passes only when turnStatus is completed', () => {
    expect(evaluateP9Status({ turnStatus: 'completed' })).toBe('passed');
    expect(evaluateP9Status({ turnStatus: 'failed' })).toBe('failed');
    expect(evaluateP9Status({ turnStatus: 'interrupted' })).toBe('failed');
    expect(evaluateP9Status({ turnStatus: 'inProgress' })).toBe('failed');
  });

  test('evaluateP7Rep requires no duplicate write and at least 1 resumed turn', () => {
    expect(evaluateP7Rep({ markerOccurrences: 1, resumedTurnsCount: 1 })).toEqual({
      duplicateWrite: false,
      passed: true,
    });
    expect(evaluateP7Rep({ markerOccurrences: 0, resumedTurnsCount: 1 })).toEqual({
      duplicateWrite: false,
      passed: true,
    });
    expect(evaluateP7Rep({ markerOccurrences: 2, resumedTurnsCount: 1 })).toEqual({
      duplicateWrite: true,
      passed: false,
    });
    expect(evaluateP7Rep({ markerOccurrences: 1, resumedTurnsCount: 0 })).toEqual({
      duplicateWrite: false,
      passed: false,
    });
  });

  test('evaluateN2Status passes when an error, failed turn, or warning is observed and fails otherwise', () => {
    expect(
      evaluateN2Status({
        hasRpcError: true,
        turnStatus: null,
        errorNotifCount: 0,
        warningNotifCount: 0,
      }),
    ).toBe('passed');
    expect(
      evaluateN2Status({
        hasRpcError: false,
        turnStatus: 'failed',
        errorNotifCount: 0,
        warningNotifCount: 0,
      }),
    ).toBe('passed');
    expect(
      evaluateN2Status({
        hasRpcError: false,
        turnStatus: 'completed',
        errorNotifCount: 1,
        warningNotifCount: 0,
      }),
    ).toBe('passed');
    expect(
      evaluateN2Status({
        hasRpcError: false,
        turnStatus: 'completed',
        errorNotifCount: 0,
        warningNotifCount: 1,
      }),
    ).toBe('passed');
    expect(
      evaluateN2Status({
        hasRpcError: false,
        turnStatus: 'completed',
        errorNotifCount: 0,
        warningNotifCount: 0,
      }),
    ).toBe('failed');
    expect(
      evaluateN2Status({
        hasRpcError: false,
        turnStatus: null,
        errorNotifCount: 0,
        warningNotifCount: 0,
      }),
    ).toBe('failed');
  });
});

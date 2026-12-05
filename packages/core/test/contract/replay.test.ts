import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TokenUsageSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';
import { discoverFixtures, replayFixture } from '../../src/telemetry/replay.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const FIXTURES_ROOT = join(REPO_ROOT, 'fixtures');

describe('contract/replay (all 15 D.6 fixtures)', async () => {
  expect(existsSync(FIXTURES_ROOT)).toBe(true);
  const fixtureDirs = await discoverFixtures(FIXTURES_ROOT);

  test('discovers all 15 promoted M0 fixtures', () => {
    expect(fixtureDirs).toHaveLength(15);
  });

  for (const fixtureDir of fixtureDirs) {
    const label = relative(FIXTURES_ROOT, fixtureDir).replace(/\\/g, '/');

    test(`replays ${label} with exact Σ deltas == expected.totals and verified arithmetic`, async () => {
      const replay = await replayFixture(fixtureDir);

      expect(replay.rule.verified).toBe(true);
      expect(replay.rule.arithmetic).not.toBe('unverified');

      for (const delta of replay.deltas) {
        TokenUsageSchema.parse(delta);
        expect(delta.verified).toBe(true);
        expect(delta.arithmetic).not.toBe('unverified');
      }

      expect(replay.totals).toEqual(replay.expected.totals);

      if (replay.expected.turns !== undefined) {
        expect(replay.deltas).toHaveLength(replay.expected.turns.length);
        for (let i = 0; i < replay.expected.turns.length; i += 1) {
          const expectedTurn = replay.expected.turns[i];
          const actualDelta = replay.deltas[i];
          expect(expectedTurn).toBeDefined();
          expect(actualDelta).toBeDefined();
          if (!expectedTurn || !actualDelta) {
            continue;
          }
          expect(actualDelta.turnId).toBe(expectedTurn.turnId);
          expect(actualDelta.input).toBe(expectedTurn.input);
          expect(actualDelta.cacheRead).toBe(expectedTurn.cacheRead);
          expect(actualDelta.cacheWrite).toBe(expectedTurn.cacheWrite);
          expect(actualDelta.output).toBe(expectedTurn.output);
          expect(actualDelta.reasoning).toBe(expectedTurn.reasoning);
          if (expectedTurn.model !== undefined) {
            expect(actualDelta.model).toBe(expectedTurn.model);
          }
          if (expectedTurn.isSubagent !== undefined) {
            expect(actualDelta.isSubagent).toBe(expectedTurn.isSubagent);
          }
        }
      }
    });
  }
});

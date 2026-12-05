import { describe, expect, test } from 'vitest';
import { replayStreamEntries, sumTokenUsages } from './replay.js';

describe('telemetry/replay', () => {
  test('sumTokenUsages keeps reasoning null when empty or all null, and sums numbers when present', () => {
    expect(sumTokenUsages([])).toEqual({
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: null,
    });

    expect(
      sumTokenUsages([
        { input: 10, cacheRead: 5, cacheWrite: 2, output: 3, reasoning: null },
        { input: 20, cacheRead: 1, cacheWrite: 0, output: 7, reasoning: 4 },
      ]),
    ).toEqual({
      input: 30,
      cacheRead: 6,
      cacheWrite: 2,
      output: 10,
      reasoning: 4,
    });
  });

  test('replayStreamEntries ignores out/err lines and non-JSON stdout lines cleanly', () => {
    const result = replayStreamEntries({
      provider: 'antigravity',
      cliVersion: '1.5.23',
      runtimeId: 'agy-headless',
      entries: [
        { t: 10, dir: 'out', line: '{"event":"user","message":{"content":"hi"}}' },
        { t: 20, dir: 'err', line: 'Usage: agy.exe ...' },
        { t: 30, dir: 'in', line: 'Saved conversations: 1 (total 10.0 KB)' },
        {
          t: 40,
          dir: 'in',
          line: JSON.stringify({
            event: 'init',
            conversation_id: 'c1',
            init: { model: 'gemini-4-hydrogen' },
          }),
        },
        {
          t: 50,
          dir: 'in',
          line: JSON.stringify({
            event: 'result',
            result: {
              conversation_id: 'c1',
              status: 'SUCCESS',
              num_turns: 1,
              usage: {
                input_tokens: 100,
                output_tokens: 20,
                cache_read_tokens: 5,
                thinking_tokens: 4,
              },
            },
          }),
        },
      ],
    });

    expect(result.rule.verified).toBe(true);
    expect(result.rule.arithmetic).toBe('agy-1.5.23:cumulative-result');
    expect(result.deltas).toHaveLength(1);
    expect(result.totals).toEqual({
      input: 100,
      cacheRead: 5,
      cacheWrite: 0,
      output: 20,
      reasoning: 4,
    });
  });
});

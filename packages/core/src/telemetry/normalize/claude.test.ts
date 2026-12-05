import { TokenUsageSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';
import { ClaudeTokenNormalizer, normalizeClaudeEvents } from './claude.js';

describe('telemetry/normalize/claude', () => {
  test('excludes cacheRead and cacheWrite from input and marks isSubagent when model !== init.model', () => {
    const deltas = normalizeClaudeEvents([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-1',
        model: 'claude-haiku-5-5',
      },
      {
        type: 'result',
        uuid: 'turn-1',
        session_id: 'sess-1',
        is_error: false,
        num_turns: 2,
        model_usage_since_last_result: {
          'claude-haiku-5-5': {
            inputTokens: 120,
            cacheReadInputTokens: 4000,
            cacheCreationInputTokens: 800,
            outputTokens: 60,
            thinkingTokens: 15,
          },
          'claude-sonnet-5-5': {
            inputTokens: 12,
            cacheReadInputTokens: 9832,
            cacheCreationInputTokens: 6970,
            outputTokens: 188,
            thinkingTokens: 74,
          },
        },
      },
    ]);

    expect(deltas).toHaveLength(2);
    expect(deltas[0]).toEqual({
      provider: 'claude',
      cliVersion: '2.1.334',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      model: 'claude-haiku-5-5',
      isSubagent: false,
      arithmetic: 'claude-2.1.334:model-usage-delta',
      verified: true,
      sourceEvent: 'result',
      input: 120,
      cacheRead: 4000,
      cacheWrite: 800,
      output: 60,
      reasoning: 15,
    });
    expect(deltas[1]).toEqual({
      provider: 'claude',
      cliVersion: '2.1.334',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      model: 'claude-sonnet-5-5',
      isSubagent: true,
      arithmetic: 'claude-2.1.334:model-usage-delta',
      verified: true,
      sourceEvent: 'result',
      input: 12,
      cacheRead: 9832,
      cacheWrite: 6970,
      output: 188,
      reasoning: 74,
    });
    for (const delta of deltas) {
      TokenUsageSchema.parse(delta);
    }
  });

  test('computes per-session cumulative delta when only modelUsage is present without double counting', () => {
    const normalizer = new ClaudeTokenNormalizer({ cliVersion: '2.1.334' });
    normalizer.push({
      type: 'system',
      subtype: 'init',
      session_id: 'sess-synth',
      model: 'claude-sonnet-5-5',
    });

    const turn1 = normalizer.push({
      type: 'result',
      uuid: 'r-1',
      session_id: 'sess-synth',
      num_turns: 1,
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 100,
          cacheReadInputTokens: 500,
          cacheCreationInputTokens: 200,
          outputTokens: 50,
          thinkingTokens: 10,
        },
      },
    });
    const turn2 = normalizer.push({
      type: 'result',
      uuid: 'r-2',
      session_id: 'sess-synth',
      num_turns: 2,
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 140,
          cacheReadInputTokens: 1200,
          cacheCreationInputTokens: 250,
          outputTokens: 90,
          thinkingTokens: 25,
        },
      },
    });

    expect(turn1).toHaveLength(1);
    expect(turn2).toHaveLength(1);
    expect(turn2[0]).toMatchObject({
      turnId: 'r-2',
      model: 'claude-sonnet-5-5',
      isSubagent: false,
      input: 40,
      cacheRead: 700,
      cacheWrite: 50,
      output: 40,
      reasoning: 15,
    });
    expect(normalizer.getDeltas()).toHaveLength(2);
  });

  test('skips /usage zero-turn local commands, error results without usage, and marks unknown cliVersion unverified', () => {
    const skipped = normalizeClaudeEvents([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-err',
        model: 'claude-haiku-5-5',
      },
      {
        type: 'result',
        uuid: 'r-usage',
        session_id: 'sess-err',
        is_error: false,
        num_turns: 0,
        local_command: 'usage',
        modelUsage: {},
        model_usage_since_last_result: {},
      },
      {
        type: 'result',
        uuid: 'r-abort',
        session_id: 'sess-err',
        is_error: true,
        subtype: 'error_during_execution',
        num_turns: 2,
        modelUsage: {},
        model_usage_since_last_result: {},
      },
    ]);
    expect(skipped).toEqual([]);

    const unverified = normalizeClaudeEvents(
      [
        {
          type: 'result',
          uuid: 'r-unknown',
          session_id: 'sess-u',
          num_turns: 1,
          modelUsage: {
            'claude-sonnet-5-5': {
              inputTokens: 10,
              cacheReadInputTokens: 20,
              cacheCreationInputTokens: 0,
              outputTokens: 5,
            },
          },
        },
      ],
      { cliVersion: '9.9.9' },
    );
    expect(unverified).toHaveLength(1);
    expect(unverified[0]?.arithmetic).toBe('unverified');
    expect(unverified[0]?.verified).toBe(false);
    expect(unverified[0]?.isSubagent).toBe(false);
    expect(unverified[0]?.reasoning).toBeNull();
  });

  test('ignores intermediate assistant events and omits unchanged models on subsequent modelUsage-only turns', () => {
    const deltas = normalizeClaudeEvents([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-mm',
        model: 'claude-haiku-5-5',
      },
      {
        type: 'assistant',
        session_id: 'sess-mm',
        message: {
          model: 'claude-haiku-5-5',
          usage: { input_tokens: 999, output_tokens: 888 },
        },
      },
      {
        type: 'result',
        uuid: 't1',
        session_id: 'sess-mm',
        modelUsage: {
          'claude-haiku-5-5': {
            inputTokens: 100,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 20,
            thinkingTokens: 0,
          },
          'claude-sonnet-5-5': {
            inputTokens: 50,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 10,
            thinkingTokens: 0,
          },
        },
      },
      {
        type: 'result',
        uuid: 't2',
        session_id: 'sess-mm',
        modelUsage: {
          'claude-haiku-5-5': {
            inputTokens: 180,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 35,
            thinkingTokens: 5,
          },
          'claude-sonnet-5-5': {
            inputTokens: 50,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 10,
            thinkingTokens: 0,
          },
        },
      },
    ]);

    expect(deltas).toHaveLength(3);
    expect(deltas.filter((d) => d.turnId === 't2')).toEqual([
      {
        provider: 'claude',
        cliVersion: '2.1.334',
        sessionId: 'sess-mm',
        turnId: 't2',
        model: 'claude-haiku-5-5',
        isSubagent: false,
        arithmetic: 'claude-2.1.334:model-usage-delta',
        verified: true,
        sourceEvent: 'result',
        input: 80,
        cacheRead: 0,
        cacheWrite: 0,
        output: 15,
        reasoning: 5,
      },
    ]);
  });

  test('scopes init.model strictly by session_id without leaking across sessions', () => {
    const deltas = normalizeClaudeEvents([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-a',
        model: 'claude-haiku-5-5',
      },
      {
        type: 'result',
        uuid: 't-a',
        session_id: 'sess-a',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 10,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 5,
          },
        },
      },
      // sess-b has NO init event; must NOT inherit sess-a's init.model
      {
        type: 'result',
        uuid: 't-b',
        session_id: 'sess-b',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 20,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 10,
          },
        },
      },
    ]);

    expect(deltas).toHaveLength(2);
    expect(deltas[0]?.isSubagent).toBe(true);
    expect(deltas[1]?.isSubagent).toBe(false);
  });

  test('does not commit invalid negative delta to baseline before validateTokenUsage()', () => {
    const normalizer = new ClaudeTokenNormalizer();
    normalizer.push({
      type: 'system',
      subtype: 'init',
      session_id: 'sess-safe',
      model: 'claude-sonnet-5-5',
    });
    normalizer.push({
      type: 'result',
      uuid: 'r1',
      session_id: 'sess-safe',
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 500,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          outputTokens: 50,
        },
      },
    });

    expect(() =>
      normalizer.push({
        type: 'result',
        uuid: 'r2-bad',
        session_id: 'sess-safe',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 200,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 10,
          },
        },
      }),
    ).toThrow();

    const recovered = normalizer.push({
      type: 'result',
      uuid: 'r3-ok',
      session_id: 'sess-safe',
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 700,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          outputTokens: 80,
        },
      },
    });

    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({
      turnId: 'r3-ok',
      input: 200,
      output: 30,
    });
    expect(normalizer.getDeltas()).toHaveLength(2);
  });

  test('carries forward cumulative thinkingTokens baseline when omitted mid-stream', () => {
    const deltas = normalizeClaudeEvents([
      {
        type: 'result',
        uuid: 't1',
        session_id: 'sess-think',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 100,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 80,
            thinkingTokens: 50,
          },
        },
      },
      {
        type: 'result',
        uuid: 't2',
        session_id: 'sess-think',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 200,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 110,
          },
        },
      },
      {
        type: 'result',
        uuid: 't3',
        session_id: 'sess-think',
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 300,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            outputTokens: 150,
            thinkingTokens: 70,
          },
        },
      },
    ]);

    expect(deltas.map((d) => d.reasoning)).toEqual([50, null, 20]);
  });
});

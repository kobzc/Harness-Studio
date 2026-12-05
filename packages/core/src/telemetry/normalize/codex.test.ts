import { TokenUsageSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';
import { CodexTokenNormalizer, normalizeCodexEvents } from './codex.js';

describe('telemetry/normalize/codex', () => {
  test('is idempotent on repeated notifications for the same (threadId, turnId)', () => {
    const normalizer = new CodexTokenNormalizer({ cliVersion: '0.173.0' });

    const threadStarted = {
      method: 'thread/started',
      params: {
        thread: {
          id: 'thread-1',
          model: 'gpt-6-luna',
          parentThreadId: null,
        },
      },
    };
    const notification = {
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        tokenUsage: {
          total: {
            totalTokens: 20336,
            inputTokens: 20331,
            cachedInputTokens: 20096,
            cacheWriteInputTokens: 0,
            outputTokens: 5,
            reasoningOutputTokens: 0,
          },
          last: {
            totalTokens: 20336,
            inputTokens: 20331,
            cachedInputTokens: 20096,
            cacheWriteInputTokens: 0,
            outputTokens: 5,
            reasoningOutputTokens: 0,
          },
        },
      },
    };

    expect(normalizer.upsert(threadStarted)).toBeNull();
    const first = normalizer.upsert(notification);
    const second = normalizer.upsert(structuredClone(notification));
    const third = normalizer.upsert(structuredClone(notification));

    expect(first).toEqual({
      entry: {
        provider: 'codex',
        cliVersion: '0.173.0',
        sessionId: 'thread-1',
        turnId: 'turn-1',
        model: 'gpt-6-luna',
        isSubagent: false,
        arithmetic: 'codex-0.173.0:total-delta',
        verified: true,
        sourceEvent: 'thread/tokenUsage/updated',
        input: 235,
        cacheRead: 20096,
        cacheWrite: 0,
        output: 5,
        reasoning: 0,
      },
      replaced: false,
    });
    expect(second).toBeNull();
    expect(third).toBeNull();

    const deltas = normalizer.getDeltas();
    expect(deltas).toHaveLength(1);
    expect(normalizer.getTurnDelta('thread-1', 'turn-1')).toEqual(deltas[0]);
    TokenUsageSchema.parse(deltas[0]);
  });

  test('computes delta from lastEventOfTurn(t).total - lastEventOfTurn(t-1).total within same threadId', () => {
    const deltas = normalizeCodexEvents([
      {
        method: 'thread/started',
        params: { thread: { id: 'thread-a', model: 'gpt-6-luna' } },
      },
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-a',
          turnId: 'turn-1',
          tokenUsage: {
            total: {
              totalTokens: 1000,
              inputTokens: 950,
              cachedInputTokens: 400,
              cacheWriteInputTokens: 0,
              outputTokens: 50,
              reasoningOutputTokens: 10,
            },
            last: {
              totalTokens: 1000,
              inputTokens: 950,
              cachedInputTokens: 400,
              cacheWriteInputTokens: 0,
              outputTokens: 50,
              reasoningOutputTokens: 10,
            },
          },
        },
      },
      // Second model call within the same turn-1 overwrites turn-1 total
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-a',
          turnId: 'turn-1',
          tokenUsage: {
            total: {
              totalTokens: 1500,
              inputTokens: 1400,
              cachedInputTokens: 600,
              cacheWriteInputTokens: 50,
              outputTokens: 100,
              reasoningOutputTokens: 25,
            },
            last: {
              totalTokens: 500,
              inputTokens: 450,
              cachedInputTokens: 200,
              cacheWriteInputTokens: 50,
              outputTokens: 50,
              reasoningOutputTokens: 15,
            },
          },
        },
      },
      // Turn 2 on same thread-a
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-a',
          turnId: 'turn-2',
          tokenUsage: {
            total: {
              totalTokens: 2050,
              inputTokens: 1900,
              cachedInputTokens: 900,
              cacheWriteInputTokens: 70,
              outputTokens: 150,
              reasoningOutputTokens: 35,
            },
            last: {
              totalTokens: 550,
              inputTokens: 500,
              cachedInputTokens: 300,
              cacheWriteInputTokens: 20,
              outputTokens: 50,
              reasoningOutputTokens: 10,
            },
          },
        },
      },
      // Independent thread-b starts fresh at 0
      {
        method: 'thread/started',
        params: { thread: { id: 'thread-b', model: 'gpt-6.1-terra' } },
      },
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-b',
          turnId: 'turn-b1',
          tokenUsage: {
            total: {
              totalTokens: 310,
              inputTokens: 300,
              cachedInputTokens: 100,
              cacheWriteInputTokens: 0,
              outputTokens: 10,
              reasoningOutputTokens: 2,
            },
            last: {
              totalTokens: 310,
              inputTokens: 300,
              cachedInputTokens: 100,
              cacheWriteInputTokens: 0,
              outputTokens: 10,
              reasoningOutputTokens: 2,
            },
          },
        },
      },
    ]);

    expect(deltas).toHaveLength(3);
    expect(deltas[0]).toMatchObject({
      sessionId: 'thread-a',
      turnId: 'turn-1',
      model: 'gpt-6-luna',
      input: 800, // 1400 - 600
      cacheRead: 600,
      cacheWrite: 50,
      output: 100,
      reasoning: 25,
    });
    expect(deltas[1]).toMatchObject({
      sessionId: 'thread-a',
      turnId: 'turn-2',
      model: 'gpt-6-luna',
      input: 200, // (1900 - 1400) - (900 - 600) = 500 - 300
      cacheRead: 300,
      cacheWrite: 20,
      output: 50,
      reasoning: 10,
    });
    expect(deltas[2]).toMatchObject({
      sessionId: 'thread-b',
      turnId: 'turn-b1',
      model: 'gpt-6.1-terra',
      input: 200,
      cacheRead: 100,
      cacheWrite: 0,
      output: 10,
      reasoning: 2,
    });
  });

  test('marks unknown cliVersion with arithmetic unverified and verified false', () => {
    const deltas = normalizeCodexEvents(
      [
        {
          method: 'thread/tokenUsage/updated',
          params: {
            threadId: 'thread-u',
            turnId: 'turn-u',
            tokenUsage: {
              total: {
                totalTokens: 120,
                inputTokens: 100,
                cachedInputTokens: 40,
                cacheWriteInputTokens: 0,
                outputTokens: 20,
                reasoningOutputTokens: 0,
              },
              last: {
                totalTokens: 120,
                inputTokens: 100,
                cachedInputTokens: 40,
                cacheWriteInputTokens: 0,
                outputTokens: 20,
                reasoningOutputTokens: 0,
              },
            },
          },
        },
      ],
      { cliVersion: '0.999.0', defaultModel: 'gpt-6-luna' },
    );

    expect(deltas).toHaveLength(1);
    expect(deltas[0]?.arithmetic).toBe('unverified');
    expect(deltas[0]?.verified).toBe(false);
    expect(deltas[0]?.input).toBe(60);
    expect(deltas[0]?.cacheRead).toBe(40);
  });

  test('rejects corrupted negative turn delta atomically without poisoning subsequent getDeltas()', () => {
    const normalizer = new CodexTokenNormalizer();
    normalizer.push({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-bad',
        turnId: 'turn-1',
        tokenUsage: {
          total: { inputTokens: 500, cachedInputTokens: 100, outputTokens: 20 },
        },
      },
    });

    expect(() =>
      normalizer.push({
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-bad',
          turnId: 'turn-2',
          tokenUsage: {
            total: { inputTokens: 200, cachedInputTokens: 100, outputTokens: 10 },
          },
        },
      }),
    ).toThrow();

    // State must remain uncorrupted so getDeltas() works and turn-3 computes from turn-1
    expect(normalizer.getDeltas()).toHaveLength(1);
    const turn3 = normalizer.upsert({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-bad',
        turnId: 'turn-3',
        tokenUsage: {
          total: { inputTokens: 750, cachedInputTokens: 150, outputTokens: 35 },
        },
      },
    });
    expect(turn3).toMatchObject({
      replaced: false,
      entry: {
        turnId: 'turn-3',
        input: 200, // (750 - 500) - (150 - 100)
        cacheRead: 50,
        output: 15,
      },
    });
    expect(normalizer.getDeltas()).toHaveLength(2);
  });

  test('ignores stale out-of-order regressions for the same turn and marks progressive updates replaced: true', () => {
    const normalizer = new CodexTokenNormalizer();
    const step1 = normalizer.upsert({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-mono',
        turnId: 'turn-1',
        tokenUsage: {
          total: {
            inputTokens: 1000,
            cachedInputTokens: 400,
            cacheWriteInputTokens: 0,
            outputTokens: 50,
            reasoningOutputTokens: 10,
          },
        },
      },
    });
    const step2 = normalizer.upsert({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-mono',
        turnId: 'turn-1',
        tokenUsage: {
          total: {
            inputTokens: 1500,
            cachedInputTokens: 600,
            cacheWriteInputTokens: 20,
            outputTokens: 80,
            reasoningOutputTokens: 25,
          },
        },
      },
    });
    const staleRegression = normalizer.upsert({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-mono',
        turnId: 'turn-1',
        tokenUsage: {
          total: {
            inputTokens: 1000,
            cachedInputTokens: 400,
            cacheWriteInputTokens: 0,
            outputTokens: 50,
            reasoningOutputTokens: 10,
          },
        },
      },
    });

    expect(step1?.replaced).toBe(false);
    expect(step2).toMatchObject({
      replaced: true,
      entry: {
        input: 900,
        cacheRead: 600,
        cacheWrite: 20,
        output: 80,
        reasoning: 25,
      },
    });
    expect(staleRegression).toBeNull();
    expect(normalizer.getDeltas()).toHaveLength(1);
    expect(normalizer.getTurnDelta('thread-mono', 'turn-1')).toMatchObject({
      input: 900,
      output: 80,
      reasoning: 25,
    });
  });

  test('carries forward cumulative reasoningOutputTokens baseline when omitted mid-stream', () => {
    const deltas = normalizeCodexEvents([
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-r',
          turnId: 'turn-1',
          tokenUsage: {
            total: {
              inputTokens: 100,
              cachedInputTokens: 0,
              outputTokens: 80,
              reasoningOutputTokens: 50,
            },
          },
        },
      },
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-r',
          turnId: 'turn-2',
          tokenUsage: {
            total: {
              inputTokens: 200,
              cachedInputTokens: 0,
              outputTokens: 110,
            },
          },
        },
      },
      {
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-r',
          turnId: 'turn-3',
          tokenUsage: {
            total: {
              inputTokens: 300,
              cachedInputTokens: 0,
              outputTokens: 150,
              reasoningOutputTokens: 70,
            },
          },
        },
      },
    ]);

    expect(deltas.map((d) => d.reasoning)).toEqual([50, null, 20]);
  });
});

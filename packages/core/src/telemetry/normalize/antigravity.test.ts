import { TokenUsageSchema } from '@hs/protocol';
import { describe, expect, test } from 'vitest';
import { AntigravityTokenNormalizer, normalizeAntigravityEvents } from './antigravity.js';

describe('telemetry/normalize/antigravity', () => {
  test('never enters step_update or usage_update into the ledger', () => {
    const normalizer = new AntigravityTokenNormalizer({ cliVersion: '1.5.23' });

    const stepNested = normalizer.push({
      event: 'step_update',
      step_update: {
        conversation_id: 'conv-1',
        step_index: 1,
        state: 'DONE',
        step_type: 'agent_response',
        usage: {
          input_tokens: 9999,
          output_tokens: 999,
          thinking_tokens: 500,
          cache_read_tokens: 1234,
          total_tokens: 10998,
        },
      },
    });
    const stepFlat = normalizer.push({
      type: 'step_update',
      conversation_id: 'conv-1',
      usage: { input_tokens: 5000, output_tokens: 100, cache_read_tokens: 0 },
    });
    const acpUsageUpdate = normalizer.push({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'conv-1',
        update: { sessionUpdate: 'usage_update', used: 12294, size: 1048576 },
      },
    });

    expect(stepNested).toBeNull();
    expect(stepFlat).toBeNull();
    expect(acpUsageUpdate).toBeNull();
    expect(normalizer.getDeltas()).toEqual([]);
  });

  test('computes cumulative result delta 30388 -> 30670 = 282 across flat and nested envelopes', () => {
    const deltas = normalizeAntigravityEvents([
      {
        event: 'init',
        conversation_id: 'conv-1',
        init: { model: 'gemini-4-hydrogen' },
      },
      {
        event: 'step_update',
        step_update: {
          conversation_id: 'conv-1',
          step_index: 1,
          state: 'DONE',
          usage: { input_tokens: 10000, output_tokens: 50, cache_read_tokens: 0 },
        },
      },
      {
        type: 'result',
        conversation_id: 'conv-1',
        num_turns: 1,
        usage: {
          input_tokens: 30388,
          cache_read_tokens: 1000,
          output_tokens: 200,
          thinking_tokens: 80,
        },
      },
      {
        event: 'result',
        result: {
          conversation_id: 'conv-1',
          num_turns: 2,
          status: 'SUCCESS',
          usage: {
            input_tokens: 30670,
            cache_read_tokens: 1500,
            output_tokens: 245,
            thinking_tokens: 105,
          },
        },
      },
    ]);

    expect(deltas).toHaveLength(2);
    expect(deltas[0]).toEqual({
      provider: 'antigravity',
      cliVersion: '1.5.23',
      sessionId: 'conv-1',
      turnId: 'turn-1',
      model: 'gemini-4-hydrogen',
      isSubagent: false,
      arithmetic: 'agy-1.5.23:cumulative-result',
      verified: true,
      sourceEvent: 'result',
      input: 30388,
      cacheRead: 1000,
      cacheWrite: 0,
      output: 200,
      reasoning: 80,
    });
    expect(deltas[1]).toEqual({
      provider: 'antigravity',
      cliVersion: '1.5.23',
      sessionId: 'conv-1',
      turnId: 'turn-2',
      model: 'gemini-4-hydrogen',
      isSubagent: false,
      arithmetic: 'agy-1.5.23:cumulative-result',
      verified: true,
      sourceEvent: 'result',
      input: 282,
      cacheRead: 500,
      cacheWrite: 0,
      output: 45,
      reasoning: 25,
    });
    for (const delta of deltas) {
      TokenUsageSchema.parse(delta);
    }
  });

  test('skips 0-turn /usage local commands and supports ACP prompt_result + unknown cliVersion', () => {
    const zeroTurn = normalizeAntigravityEvents([
      {
        conversation_id: '',
        status: 'SUCCESS',
        num_turns: 0,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          thinking_tokens: 0,
          cache_read_tokens: 0,
          total_tokens: 0,
        },
        command: { name: 'usage' },
      },
    ]);
    expect(zeroTurn).toEqual([]);

    const acp = normalizeAntigravityEvents([
      {
        jsonrpc: '2.0',
        id: 2,
        result: {
          sessionId: 'acp-sess-1',
          models: { currentModelId: 'gemini-4-neon-high' },
        },
      },
      {
        jsonrpc: '2.0',
        id: 3,
        result: {
          sessionId: 'acp-sess-1',
          stopReason: 'end_turn',
          usage: {
            inputTokens: 11918,
            outputTokens: 376,
            thoughtTokens: 313,
            cachedReadTokens: 200,
            cachedWriteTokens: 0,
            totalTokens: 12294,
          },
        },
      },
    ]);
    expect(acp).toHaveLength(1);
    expect(acp[0]).toMatchObject({
      sessionId: 'acp-sess-1',
      model: 'gemini-4-neon-high',
      arithmetic: 'agy-acp-1.5.24:per-turn',
      verified: true,
      sourceEvent: 'acp/prompt_result',
      input: 11918,
      cacheRead: 200,
      cacheWrite: 0,
      output: 376,
      reasoning: 313,
    });

    const unverified = normalizeAntigravityEvents(
      [
        {
          type: 'result',
          conversation_id: 'c-new',
          usage: { input_tokens: 50, output_tokens: 10, cache_read_tokens: 0 },
        },
      ],
      { cliVersion: '9.9.9' },
    );
    expect(unverified).toHaveLength(1);
    expect(unverified[0]?.arithmetic).toBe('unverified');
    expect(unverified[0]?.verified).toBe(false);
    expect(unverified[0]?.reasoning).toBeNull();
  });

  test('isolates model and turn counters per conversation/session and treats unkeyed results as standalone', () => {
    const deltas = normalizeAntigravityEvents([
      {
        event: 'init',
        session_id: 'conv-a',
        init: { model: 'gemini-4-hydrogen' },
      },
      {
        type: 'result',
        conversation_id: 'conv-a',
        usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 0 },
      },
      // conv-b has NO init; must NOT inherit conv-a's model
      {
        type: 'result',
        conversation_id: 'conv-b',
        usage: { input_tokens: 200, output_tokens: 20, cache_read_tokens: 0 },
      },
      // ACP session_new for acp-1 must NOT leak into acp-2, and turnIds are scoped per sessionId
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          sessionId: 'acp-1',
          models: { currentModelId: 'gemini-4-neon' },
        },
      },
      {
        type: 'acp/prompt_result',
        result: {
          sessionId: 'acp-1',
          stopReason: 'end_turn',
          usage: { inputTokens: 50, outputTokens: 5, cachedReadTokens: 0 },
        },
      },
      {
        type: 'acp/prompt_result',
        result: {
          sessionId: 'acp-2',
          stopReason: 'end_turn',
          usage: { inputTokens: 60, outputTokens: 6, cachedReadTokens: 0 },
        },
      },
      // Two unrelated results with missing/empty conversation_id do NOT share a cumulative baseline
      {
        type: 'result',
        usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 0 },
      },
      {
        type: 'result',
        conversation_id: '',
        usage: { input_tokens: 80, output_tokens: 8, cache_read_tokens: 0 },
      },
    ]);

    expect(deltas).toHaveLength(6);
    expect(deltas[0]).toMatchObject({
      sessionId: 'conv-a',
      turnId: 'turn-1',
      model: 'gemini-4-hydrogen',
    });
    expect(deltas[1]).toMatchObject({
      sessionId: 'conv-b',
      turnId: 'turn-1',
      model: 'unknown',
    });
    expect(deltas[2]).toMatchObject({
      sessionId: 'acp-1',
      turnId: 'turn-1',
      model: 'gemini-4-neon',
    });
    expect(deltas[3]).toMatchObject({
      sessionId: 'acp-2',
      turnId: 'turn-1',
      model: 'unknown',
    });
    expect(deltas[4]).toMatchObject({
      input: 100,
      output: 10,
      turnId: 'turn-1',
    });
    expect(deltas[5]).toMatchObject({
      input: 80,
      output: 8,
      turnId: 'turn-1',
    });
  });

  test('does not commit invalid negative delta to baseline before validateTokenUsage()', () => {
    const normalizer = new AntigravityTokenNormalizer();
    normalizer.push({
      type: 'result',
      conversation_id: 'conv-safe',
      usage: { input_tokens: 500, output_tokens: 50, cache_read_tokens: 0 },
    });

    expect(() =>
      normalizer.push({
        type: 'result',
        conversation_id: 'conv-safe',
        usage: { input_tokens: 200, output_tokens: 20, cache_read_tokens: 0 },
      }),
    ).toThrow();

    const recovered = normalizer.push({
      type: 'result',
      conversation_id: 'conv-safe',
      usage: { input_tokens: 700, output_tokens: 80, cache_read_tokens: 0 },
    });

    expect(recovered).toMatchObject({
      turnId: 'turn-2',
      input: 200,
      output: 30,
    });
    expect(normalizer.getDeltas()).toHaveLength(2);
  });

  test('carries forward cumulative thinking_tokens baseline when omitted mid-stream', () => {
    const deltas = normalizeAntigravityEvents([
      {
        type: 'result',
        conversation_id: 'conv-think',
        usage: { input_tokens: 100, output_tokens: 80, cache_read_tokens: 0, thinking_tokens: 50 },
      },
      {
        type: 'result',
        conversation_id: 'conv-think',
        usage: { input_tokens: 200, output_tokens: 110, cache_read_tokens: 0 },
      },
      {
        type: 'result',
        conversation_id: 'conv-think',
        usage: { input_tokens: 300, output_tokens: 150, cache_read_tokens: 0, thinking_tokens: 70 },
      },
    ]);

    expect(deltas.map((d) => d.reasoning)).toEqual([50, null, 20]);
  });
});

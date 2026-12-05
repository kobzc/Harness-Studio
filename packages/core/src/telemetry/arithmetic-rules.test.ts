import { describe, expect, test } from 'vitest';
import { ARITHMETIC_RULES, resolveArithmeticRule } from './arithmetic-rules.js';

describe('telemetry/arithmetic-rules', () => {
  test('resolves all four verified M0 rules accurately', () => {
    expect(resolveArithmeticRule('codex', '0.173.0', 'thread/tokenUsage/updated')).toEqual({
      provider: 'codex',
      cliVersion: '0.173.0',
      eventType: 'thread/tokenUsage/updated',
      arithmetic: 'codex-0.173.0:total-delta',
      verified: true,
      cumulativeScope: 'thread',
      inputIncludesCacheRead: true,
      inputIncludesCacheWrite: false,
      outputIncludesReasoning: true,
    });

    expect(resolveArithmeticRule('antigravity', '1.5.23', 'result')).toEqual({
      provider: 'antigravity',
      cliVersion: '1.5.23',
      eventType: 'result',
      arithmetic: 'agy-1.5.23:cumulative-result',
      verified: true,
      cumulativeScope: 'conversation',
      inputIncludesCacheRead: false,
      inputIncludesCacheWrite: false,
      outputIncludesReasoning: true,
    });

    expect(resolveArithmeticRule('antigravity', '1.5.23', 'acp/prompt_result')).toEqual({
      provider: 'antigravity',
      cliVersion: '1.5.23',
      eventType: 'acp/prompt_result',
      arithmetic: 'agy-acp-1.5.24:per-turn',
      verified: true,
      cumulativeScope: 'turn',
      inputIncludesCacheRead: false,
      inputIncludesCacheWrite: false,
      outputIncludesReasoning: true,
    });

    expect(resolveArithmeticRule('claude', '2.1.334', 'result')).toEqual({
      provider: 'claude',
      cliVersion: '2.1.334',
      eventType: 'result',
      arithmetic: 'claude-2.1.334:model-usage-delta',
      verified: true,
      cumulativeScope: 'session',
      inputIncludesCacheRead: false,
      inputIncludesCacheWrite: false,
      outputIncludesReasoning: true,
    });

    expect(ARITHMETIC_RULES).toHaveLength(4);
  });

  test('resolves unknown provider, cliVersion, or eventType to unverified without throwing', () => {
    const unknownVersion = resolveArithmeticRule('codex', '0.999.0', 'thread/tokenUsage/updated');
    expect(unknownVersion.arithmetic).toBe('unverified');
    expect(unknownVersion.verified).toBe(false);
    expect(unknownVersion.provider).toBe('codex');
    expect(unknownVersion.cliVersion).toBe('0.999.0');
    expect(unknownVersion.eventType).toBe('thread/tokenUsage/updated');

    const unknownEvent = resolveArithmeticRule('antigravity', '1.5.23', 'step_update');
    expect(unknownEvent.arithmetic).toBe('unverified');
    expect(unknownEvent.verified).toBe(false);

    const unknownProvider = resolveArithmeticRule('other-provider', '1.0.0', 'result');
    expect(unknownProvider.arithmetic).toBe('unverified');
    expect(unknownProvider.verified).toBe(false);
  });
});

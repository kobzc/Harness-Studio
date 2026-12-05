export type KnownArithmeticId =
  | 'codex-0.173.0:total-delta'
  | 'agy-1.5.23:cumulative-result'
  | 'agy-acp-1.5.24:per-turn'
  | 'claude-2.1.334:model-usage-delta';

export type ArithmeticId = KnownArithmeticId | 'unverified';

export type CumulativeScope = 'thread' | 'conversation' | 'session' | 'turn' | 'unknown';

export interface ArithmeticRule {
  provider: string;
  cliVersion: string;
  eventType: string;
  arithmetic: ArithmeticId;
  verified: boolean;
  cumulativeScope: CumulativeScope;
  inputIncludesCacheRead: boolean;
  inputIncludesCacheWrite: boolean;
  outputIncludesReasoning: boolean;
}

/**
 * Fixture-verified token arithmetic rules keyed by `(provider, cliVersion, eventType)`.
 * Unknown tuples always resolve to `arithmetic: 'unverified'` with `verified: false`.
 */
export const ARITHMETIC_RULES: readonly ArithmeticRule[] = [
  {
    provider: 'codex',
    cliVersion: '0.173.0',
    eventType: 'thread/tokenUsage/updated',
    arithmetic: 'codex-0.173.0:total-delta',
    verified: true,
    cumulativeScope: 'thread',
    inputIncludesCacheRead: true,
    inputIncludesCacheWrite: false,
    outputIncludesReasoning: true,
  },
  {
    provider: 'antigravity',
    cliVersion: '1.5.23',
    eventType: 'result',
    arithmetic: 'agy-1.5.23:cumulative-result',
    verified: true,
    cumulativeScope: 'conversation',
    inputIncludesCacheRead: false,
    inputIncludesCacheWrite: false,
    outputIncludesReasoning: true,
  },
  {
    provider: 'antigravity',
    cliVersion: '1.5.23',
    eventType: 'acp/prompt_result',
    arithmetic: 'agy-acp-1.5.24:per-turn',
    verified: true,
    cumulativeScope: 'turn',
    inputIncludesCacheRead: false,
    inputIncludesCacheWrite: false,
    outputIncludesReasoning: true,
  },
  {
    provider: 'claude',
    cliVersion: '2.1.334',
    eventType: 'result',
    arithmetic: 'claude-2.1.334:model-usage-delta',
    verified: true,
    cumulativeScope: 'session',
    inputIncludesCacheRead: false,
    inputIncludesCacheWrite: false,
    outputIncludesReasoning: true,
  },
] as const;

function makeRuleKey(provider: string, cliVersion: string, eventType: string): string {
  return `${provider}\0${cliVersion}\0${eventType}`;
}

const RULE_BY_KEY = new Map<string, ArithmeticRule>(
  ARITHMETIC_RULES.map((rule) => [
    makeRuleKey(rule.provider, rule.cliVersion, rule.eventType),
    rule,
  ]),
);

/**
 * Resolves the verified arithmetic rule for `(provider, cliVersion, eventType)`,
 * returning an `unverified` descriptor for any unknown tuple without throwing.
 */
export function resolveArithmeticRule(
  provider: string,
  cliVersion: string,
  eventType: string,
): ArithmeticRule {
  const matched = RULE_BY_KEY.get(makeRuleKey(provider, cliVersion, eventType));
  if (matched) {
    return matched;
  }

  return {
    provider,
    cliVersion,
    eventType,
    arithmetic: 'unverified',
    verified: false,
    cumulativeScope: 'unknown',
    inputIncludesCacheRead: false,
    inputIncludesCacheWrite: false,
    outputIncludesReasoning: false,
  };
}

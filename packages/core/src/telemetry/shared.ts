import { type ProviderId, type TokenUsage, TokenUsageSchema } from '@hs/protocol';
import type { ArithmeticId } from './arithmetic-rules.js';

export interface NormalizedTokenDelta extends TokenUsage {
  provider: ProviderId;
  cliVersion: string;
  sessionId: string;
  turnId: string;
  model: string;
  isSubagent: boolean;
  arithmetic: ArithmeticId;
  verified: boolean;
  sourceEvent: string;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function validateTokenUsage(usage: TokenUsage): TokenUsage {
  return TokenUsageSchema.parse(usage);
}

export function isZeroTokenUsage(usage: TokenUsage): boolean {
  return (
    usage.input === 0 &&
    usage.cacheRead === 0 &&
    usage.cacheWrite === 0 &&
    usage.output === 0 &&
    (usage.reasoning === null || usage.reasoning === 0)
  );
}

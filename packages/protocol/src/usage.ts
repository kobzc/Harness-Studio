import { z } from 'zod';

/**
 * Always represents the token delta for a single turn.
 * `input` is uncached input tokens; `reasoning` is an informational subset of `output` (never summed).
 */
export interface TokenUsage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number | null;
}

const nonNegativeInt = z.number().int().nonnegative();

export const TokenUsageSchema: z.ZodType<TokenUsage> = z
  .object({
    input: nonNegativeInt,
    cacheRead: nonNegativeInt,
    cacheWrite: nonNegativeInt,
    output: nonNegativeInt,
    reasoning: nonNegativeInt.nullable(),
  })
  .superRefine((usage, ctx) => {
    if (usage.reasoning !== null && usage.reasoning > usage.output) {
      ctx.addIssue({
        code: 'custom',
        path: ['reasoning'],
        message: 'reasoning cannot exceed output (reasoning is a subset of output)',
      });
    }
  });

/** Returns total input tokens processed in a turn (uncached input + cache read + cache write). */
export function totalIn(u: TokenUsage): number {
  return u.input + u.cacheRead + u.cacheWrite;
}

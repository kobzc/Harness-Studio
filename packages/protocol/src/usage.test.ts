import { expect, test } from 'vitest';
import { TokenUsageSchema, totalIn } from './index.js';
import { TokenUsageSchema as DirectTokenUsageSchema, totalIn as directTotalIn } from './usage.js';

test('token usage: non-negative, reasoning subset of output', () => {
  expect(DirectTokenUsageSchema).toBe(TokenUsageSchema);
  expect(directTotalIn).toBe(totalIn);

  expect(() =>
    TokenUsageSchema.parse({ input: -1, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: null }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 0, cacheRead: -1, cacheWrite: 0, output: 0, reasoning: null }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 0, cacheRead: 0, cacheWrite: -1, output: 0, reasoning: null }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 0, cacheRead: 0, cacheWrite: 0, output: -1, reasoning: null }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 1, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: -1 }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 1.5, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: null }),
  ).toThrow();
  expect(() =>
    TokenUsageSchema.parse({ input: 1, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 6 }),
  ).toThrow();

  expect(
    TokenUsageSchema.parse({ input: 1, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 5 })
      .reasoning,
  ).toBe(5);
  expect(totalIn({ input: 10, cacheRead: 2000, cacheWrite: 500, output: 1, reasoning: null })).toBe(
    2510,
  );
});

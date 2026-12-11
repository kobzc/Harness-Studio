import { z } from 'zod';

const localResult = z.object({
  status: z.literal('SUCCESS'),
  num_turns: z.literal(0),
  usage: z.object({ total_tokens: z.literal(0) }),
});

export const AntigravityUsage = localResult.extend({
  command: z.object({ name: z.literal('usage') }),
});
const Credits = localResult.extend({
  command: z.object({
    name: z.literal('credits'),
    data: z.object({ remaining_credits: z.number().nonnegative() }),
  }),
});

export function antigravityCreditBalance(raw: unknown) {
  return Credits.safeParse(raw).data?.command.data.remaining_credits;
}

export const ANTIGRAVITY_CREDITS_ARGS = [
  '-p',
  '/credits',
  '--output-format',
  'json',
  '--disable-slash-commands=false',
] as const;
export const AGY_JSON_CREDITS_VERSION = '1.5.23';
export const AGY_DECLARED_CREDITS_VERSION = '1.5.29';
export const AGY_CREDITS_SOURCE = 'agy /credits';
export const AGY_GOOGLE_ONE_SOURCE = 'Google One, confirmed by user for this turn';
export const AGY_CREDITS_DECLARATION_NEEDED = 'google_one_declaration_required';
export const AGY_DECLARATION_TTL = 5 * 60_000;

const acpByCli: ReadonlyMap<string, string> = new Map([
  [AGY_JSON_CREDITS_VERSION, '1.5.24'],
  [AGY_DECLARED_CREDITS_VERSION, '1.5.29'],
]);

export function antigravityAcpVersion(cliVersion: string) {
  return acpByCli.get(cliVersion);
}

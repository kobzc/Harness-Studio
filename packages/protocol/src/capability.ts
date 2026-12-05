import { z } from 'zod';

export const CAPABILITY_KEYS = [
  'sessionResume',
  'modelSelection',
  'reasoningEffort',
  'interactiveApprovals',
  'nativeHooks',
  'diffEvents',
  'turnTokenUsage',
  'quotaRead',
  'quotaPush',
  'creditBalanceRead',
  'interrupt',
  'structuredOutput',
  'thirdPartyModels',
  'sandbox',
  'readOnlyMode',
  'restrictedFlag',
  'mcpAttach',
  'officialChatSharesQuota',
] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export const CapabilityKeySchema = z.enum(CAPABILITY_KEYS);

export const CAPABILITY_STATES = [
  'supported',
  'unsupported',
  'unknown',
  'temporarily_unavailable',
] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];
export const CapabilityStateSchema = z.enum(CAPABILITY_STATES);

export const CAPABILITY_SOURCES = ['probe', 'docs', 'manual'] as const;
export type CapabilitySource = (typeof CAPABILITY_SOURCES)[number];
export const CapabilitySourceSchema = z.enum(CAPABILITY_SOURCES);

export interface Capability {
  state: CapabilityState;
  source: CapabilitySource;
  probedAt: string;
  cliVersion: string;
  evidenceRef?: string;
  note?: string;
}

export const CapabilitySchema: z.ZodType<Capability> = z.object({
  state: CapabilityStateSchema,
  source: CapabilitySourceSchema,
  probedAt: z.string().min(1),
  cliVersion: z.string().min(1),
  evidenceRef: z.string().optional(),
  note: z.string().optional(),
});

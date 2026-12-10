import { z } from 'zod';
import { DispatchProjectSchema, DispatchTargetSchema } from './dispatch.js';
import { TaskNatureSchema } from './intelligence.js';
import { OperationalRunSchema } from './operational.js';

export const QuotaConsentSchema = OperationalRunSchema.extend({
  target: DispatchTargetSchema,
  mode: z.enum(['native', 'transfer']),
});
export const FeedbackKeySchema = DispatchProjectSchema.extend({
  taskId: z.string().min(1).max(80),
});
export const FeedbackVoteSchema = FeedbackKeySchema.extend({
  runId: z.string().min(1).max(80),
  revision: z.number().int().nonnegative(),
  nature: TaskNatureSchema,
  vote: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
});
export interface DeliveryFeedback {
  runId: string;
  revision: number;
  nature: z.infer<typeof TaskNatureSchema>;
  vote: -1 | 0 | 1;
}
export interface PersonalSignals {
  positive: number;
  negative: number;
  adjustment: number;
}
export const PersonalPreferenceSchema = DispatchProjectSchema.extend({
  scope: z.enum(['off', 'project', 'profile']),
});
export const CatalogPreferenceSchema = z.strictObject({ automatic: z.boolean() });
export const PriceVersionSchema = z.strictObject({
  version: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/i),
});
export const CacheAffinitySchema = DispatchProjectSchema.extend({ enabled: z.boolean() });
export const CacheThresholdSchema = DispatchProjectSchema.extend({
  thresholdPercent: z.number().int().min(1).max(100),
});
export interface CacheProfileStatus {
  enabled: boolean;
  thresholdPercent: number;
  profiles: Array<{
    provider: string;
    model: string;
    result: {
      seed: number;
      pairs: number;
      estimate: number;
      lower: number;
      upper: number;
      ttlSec: number;
      passed: boolean;
    };
    pairs: Array<{ freshRunId: string; resumedRunId: string }>;
  }>;
}
export interface CatalogStatus {
  automatic: boolean;
  prices?: {
    activeVersion: string;
    versions: string[];
    lastCheck: {
      at: string;
      status: 'updated' | 'no_change' | 'failed_network' | 'failed_validation' | 'offline';
    } | null;
    publicCheck?: {
      at: string;
      sources: Array<{ url: string; status: 'verified' | 'unavailable' }>;
    } | null;
  };
  snapshots: Array<{
    provider: string;
    digest: string;
    version: string;
    runtime: string;
    observedAt: string;
    models: number;
  }>;
}
export type NativeLoginState = 'idle' | 'running' | 'complete' | 'failed' | 'cancelled';
export const PromptLabSchema = DispatchProjectSchema.extend({
  id: z.string().min(1).max(80).optional(),
  title: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(10_000),
});
export interface PromptLabEntry {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}
export interface PromptPreflight {
  text: string;
  characters: number;
  originalCharacters: number;
  redacted: boolean;
  fits: boolean;
  limit: number;
}
export const PromptPreflightSchema = z.strictObject({
  text: z.string().max(10_000),
  precision: z.boolean().default(false),
});
export const DraftImportSchema = DispatchProjectSchema.extend({
  text: z.string().min(1).max(204800),
});
export const DraftSelectSchema = DispatchProjectSchema.extend({ id: z.string().min(1).max(80) });
export interface InboxDraft {
  id: string;
  body: string;
  createdAt: string;
}

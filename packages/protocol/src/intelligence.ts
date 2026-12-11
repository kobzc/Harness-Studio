import { z } from 'zod';
import { type DispatchOption, DispatchPreviewSchema, DispatchProjectSchema } from './dispatch.js';
import { ProviderIdSchema } from './ids.js';
import type { PersonalSignals } from './next.js';
import { OperationalRunSchema } from './operational.js';

const key = z.string().min(1).max(80);
export const TaskNatureSchema = z.enum([
  'investigation',
  'localized_change',
  'cross_module',
  'review',
]);
export type TaskNature = z.infer<typeof TaskNatureSchema>;
export const RecommendationSchema = DispatchPreviewSchema.omit({ target: true }).extend({
  nature: TaskNatureSchema,
  inputTokens: z.number().int().min(1).max(1_000_000).optional(),
  outputTokens: z.number().int().min(1).max(100_000).optional(),
});
export interface Recommendation {
  asOf: string;
  policyVersion: number;
  candidates: RecommendedTarget[];
}
export interface RecommendedTarget {
  option: DispatchOption;
  capability: 'listed' | 'unavailable' | 'unknown';
  remainingPct: number | null;
  quotaResetsAt: string | null;
  benchmark: {
    source: string;
    capturedOn: string;
    metric: string;
    percent: number;
    uncertaintyPct: number;
    effort: string;
    sameEffort: boolean;
    setup: string;
  } | null;
  apiCost: { usd: number; sources: string[]; versions: string[] } | null;
  personal?: PersonalSignals;
  cacheAffinity?: true;
}

export const ContextKindSchema = z.enum(['note', 'decision', 'dependency', 'evidence']);
export const ResourceScopeSchema = DispatchProjectSchema.extend({
  taskId: key.optional(),
  sessionId: key.optional(),
});
export const ResourceListSchema = ResourceScopeSchema.extend({ before: key.optional() });
export const ResourceEntrySchema = DispatchProjectSchema.extend({ entryId: key });
export const ResourceAddSchema = ResourceScopeSchema.extend({
  kind: ContextKindSchema,
  body: z.string().trim().min(1).max(4000),
  supersedes: key.optional(),
});
export const ResourceRetentionSchema = DispatchProjectSchema.extend({
  archiveAfterDays: z.number().int().min(1).max(3650),
});
export interface ContextEntry {
  id: string;
  taskId: string | null;
  sessionId: string | null;
  kind: z.infer<typeof ContextKindSchema>;
  body: string | null;
  bytes: number;
  storedBytes: number;
  createdAt: string;
  archived: boolean;
  superseded: boolean;
  canArchive: boolean;
}
export interface ResourceInventory {
  asOf: string;
  coreRssBytes: number;
  databaseBytes: number;
  walBytes: number;
  projectContextBytes: number;
  projectArchiveBytes: number;
  archiveAfterDays: number;
  providerCache: 'unknown';
  retentionPreview: {
    eligible: number;
    originalBytes: number;
    archivedBytes: number;
    limited: boolean;
  };
  alerts: {
    database: 'normal' | 'warning' | 'critical';
    projectContext: 'normal' | 'warning' | 'critical';
  };
}
export interface ContextPage {
  rows: ContextEntry[];
  before: string | null;
}

export const ContinuationSchema = OperationalRunSchema;
export interface ContinuationPlan {
  state:
    | 'waiting_window'
    | 'needs_observation'
    | 'ready_to_confirm'
    | 'expired'
    | 'context_too_large';
  nextCheckAt: string;
  expiresAt: string;
  checkpointId: string;
  context: string | null;
  contextCharacters: number;
  alternatives: RecommendedTarget[];
}
export const ResumePrepareSchema = OperationalRunSchema.extend({ provider: ProviderIdSchema });

export const WriteDraftSchema = DispatchProjectSchema.extend({ taskId: key });
export interface WriteDraft {
  id: string;
  taskId: string;
  worktree: string;
  baseSha: string;
}
export const WriteReviewSchema = DispatchProjectSchema.extend({ draftId: key });
export const WritePublishSchema = WriteReviewSchema.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export interface WriteReview {
  baseSha: string;
  headSha: string;
  digest: string;
  diff: string;
  branch: string;
  published: boolean;
}

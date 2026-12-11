import { z } from 'zod';
import { type ProviderId, ProviderIdSchema } from './ids.js';

/**
 * Insights contracts (ADR-0023). Every metric is a `MetricState`: a number without a source does
 * not exist (Global Constraint 3). `unavailable` carries a reason code and the planned phase.
 */

export const METRIC_PHASES = ['0.2', '0.3'] as const;
export type MetricPhase = (typeof METRIC_PHASES)[number];
export const MetricPhaseSchema = z.enum(METRIC_PHASES);

export type MetricState<T> =
  | { state: 'available'; value: T; source: string; at: string }
  | { state: 'insufficient'; source: string; have: number; need: number }
  | { state: 'unavailable'; reason: string; phase?: MetricPhase };

/** Builds the `MetricState` schema for one value schema. Extra keys are rejected. */
export function metricStateSchema<T extends z.ZodType>(
  valueSchema: T,
): z.ZodType<MetricState<z.infer<T>>> {
  return z.discriminatedUnion('state', [
    z
      .object({
        state: z.literal('available'),
        value: valueSchema,
        source: z.string().min(1),
        at: z.iso.datetime({ offset: true }),
      })
      .strict(),
    z
      .object({
        state: z.literal('insufficient'),
        source: z.string().min(1),
        have: z.number().int().nonnegative(),
        need: z.number().int().positive(),
      })
      .strict()
      .refine((m) => m.have < m.need, { message: 'insufficient requires have < need' }),
    z
      .object({
        state: z.literal('unavailable'),
        reason: z.string().min(1),
        phase: MetricPhaseSchema.optional(),
      })
      .strict(),
  ]) as unknown as z.ZodType<MetricState<z.infer<T>>>;
}

const NumberMetric = metricStateSchema(z.number());

export interface QuotaAvailability {
  remainingFraction: number;
  window: string;
  resetsAt: string | null;
}
const QuotaAvailabilitySchema: z.ZodType<QuotaAvailability> = z.object({
  remainingFraction: z.number().min(0).max(1),
  window: z.string().min(1),
  resetsAt: z.string().nullable(),
});

export interface InsightsSummary {
  quota: Record<ProviderId, MetricState<QuotaAvailability>> &
    Partial<Record<string, MetricState<QuotaAvailability>>>;
  spend: MetricState<number>;
  savings: MetricState<number>;
  cacheHitRatio: MetricState<number>;
}
const QuotaMetric = metricStateSchema(QuotaAvailabilitySchema);
export const InsightsSummarySchema: z.ZodType<InsightsSummary> = z.object({
  quota: z
    .object({
      codex: QuotaMetric,
      antigravity: QuotaMetric,
      claude: QuotaMetric,
    })
    .catchall(QuotaMetric),
  spend: NumberMetric,
  savings: NumberMetric,
  cacheHitRatio: NumberMetric,
});

export interface SpendDay {
  date: string;
  byProvider: Partial<Record<ProviderId, number>>;
}
const SpendDaySchema: z.ZodType<SpendDay> = z.object({
  date: z.string().min(1),
  byProvider: z.partialRecord(ProviderIdSchema, z.number().nonnegative()),
});
export interface InsightsSpendByDay {
  days: MetricState<SpendDay[]>;
}
export const InsightsSpendByDaySchema: z.ZodType<InsightsSpendByDay> = z.object({
  days: metricStateSchema(z.array(SpendDaySchema)),
});

export const SAVINGS_ORIGINS = ['script_n0', 'zero_cota', 'routing', 'cache'] as const;
export type SavingsOrigin = (typeof SAVINGS_ORIGINS)[number];
/** Estimated by default; demonstrated only after a paired experiment (ADR-0023 §4). */
export const SAVINGS_BADGES = ['estimated', 'demonstrated'] as const;
export type SavingsBadge = (typeof SAVINGS_BADGES)[number];

export interface SavingsSourceEntry {
  origin: SavingsOrigin;
  usd: number;
  badge: SavingsBadge;
  sampleSize: number;
}
const SavingsSourceEntrySchema: z.ZodType<SavingsSourceEntry> = z.object({
  origin: z.enum(SAVINGS_ORIGINS),
  usd: z.number().nonnegative(),
  badge: z.enum(SAVINGS_BADGES),
  sampleSize: z.number().int().nonnegative(),
});

export interface RoutingComparison {
  routedUsd: number;
  manualUsd: number;
}
export interface InsightsRoutingComparison {
  comparison: MetricState<RoutingComparison>;
  savingsBySource: MetricState<SavingsSourceEntry[]>;
}
export const InsightsRoutingComparisonSchema: z.ZodType<InsightsRoutingComparison> = z.object({
  comparison: metricStateSchema(
    z.object({ routedUsd: z.number().nonnegative(), manualUsd: z.number().nonnegative() }),
  ),
  savingsBySource: metricStateSchema(z.array(SavingsSourceEntrySchema)),
});

export interface InsightsCache {
  hitRatio: MetricState<number>;
  cacheReadTokens: MetricState<number>;
  cacheWriteTokens: MetricState<number>;
  resumedDispatches: MetricState<number>;
  cacheSavings: MetricState<number>;
}
export const InsightsCacheSchema: z.ZodType<InsightsCache> = z.object({
  hitRatio: NumberMetric,
  cacheReadTokens: NumberMetric,
  cacheWriteTokens: NumberMetric,
  resumedDispatches: NumberMetric,
  cacheSavings: NumberMetric,
});

export interface LastTask {
  taskId: string;
  title: string;
  costUsd: number | null;
}
export interface InsightsLastTask {
  task: MetricState<LastTask>;
}
export const InsightsLastTaskSchema: z.ZodType<InsightsLastTask> = z.object({
  task: metricStateSchema(
    z.object({
      taskId: z.string().min(1),
      title: z.string(),
      costUsd: z.number().nonnegative().nullable(),
    }),
  ),
});

export interface ModelUsage {
  provider: ProviderId;
  model: string;
  tokens: number;
}
export interface InsightsModels {
  usage: MetricState<ModelUsage[]>;
}
export const InsightsModelsSchema: z.ZodType<InsightsModels> = z.object({
  usage: metricStateSchema(
    z.array(
      z.object({
        provider: ProviderIdSchema,
        model: z.string().min(1),
        tokens: z.number().int().nonnegative(),
      }),
    ),
  ),
});

export interface InsightsOperations {
  scriptRuns: MetricState<number>;
  zeroCotaAnswers: MetricState<number>;
}
export const InsightsOperationsSchema: z.ZodType<InsightsOperations> = z.object({
  scriptRuns: NumberMetric,
  zeroCotaAnswers: NumberMetric,
});

/** Real numbers measured in the core runtime; nothing here is simulated. */
export interface PerfSnapshot {
  rssBytes: number;
  corePid?: number;
  desktopRssBytes?: number | null;
  desktopPrivateBytes?: number | null;
  managedChildrenRssBytes?: number | null;
  managedChildrenPrivateBytes?: number | null;
  memoryMethod?: string;
  measuredChildren?: number;
  unmeasuredChildren?: number;
  unmeasuredExternalNote?: string;
  uptimeSec: number;
  firstUsefulDataMarked: boolean;
  firstUsefulDataMs: number | null;
  at: string;
}
export const PerfSnapshotSchema: z.ZodType<PerfSnapshot> = z.object({
  rssBytes: z.number().int().nonnegative(),
  corePid: z.int().positive().optional(),
  desktopRssBytes: z.int().nonnegative().nullish(),
  desktopPrivateBytes: z.int().nonnegative().nullish(),
  managedChildrenRssBytes: z.int().nonnegative().nullish(),
  managedChildrenPrivateBytes: z.int().nonnegative().nullish(),
  memoryMethod: z.string().optional(),
  measuredChildren: z.int().nonnegative().optional(),
  unmeasuredChildren: z.int().nonnegative().optional(),
  unmeasuredExternalNote: z.string().optional(),
  uptimeSec: z.number().nonnegative(),
  firstUsefulDataMarked: z.boolean(),
  firstUsefulDataMs: z.number().nonnegative().nullable(),
  at: z.iso.datetime({ offset: true }),
});

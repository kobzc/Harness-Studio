import {
  type InsightsCache,
  type InsightsLastTask,
  type InsightsModels,
  type InsightsOperations,
  type InsightsRoutingComparison,
  type InsightsSpendByDay,
  type InsightsSummary,
  type MetricPhase,
  type MetricState,
  type PerfSnapshot,
  PROVIDER_IDS,
  type ProviderId,
  type QuotaAvailability,
  type QuotaWindow,
} from '@hs/protocol';
import type { Repositories } from '../db/repos/index.js';

/**
 * Insights read model (ADR-0023). Every metric either has a real local source or is
 * `unavailable` with a reason code and the phase that will provide it. Nothing is estimated here.
 */

/** Reason codes are translated by the UI catalog (`insights.reason.<code>`). */
export const INSIGHT_REASONS = {
  noQuotaReading: 'no_quota_reading',
  noScriptRuns: 'no_script_runs',
  sessionsNotAvailable: 'sessions_not_available',
  zeroCotaNotRecorded: 'zero_cota_not_recorded',
} as const;

export function unavailable<T>(reason: string, phase?: MetricPhase): MetricState<T> {
  return phase === undefined
    ? { state: 'unavailable', reason }
    : { state: 'unavailable', reason, phase };
}

/** Cost, routing, cache and model metrics need real sessions and `usage.turn` events (v0.2). */
function needsSessions<T>(): MetricState<T> {
  return unavailable<T>(INSIGHT_REASONS.sessionsNotAvailable, '0.2');
}

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Always within [0,1]: a provider reporting usedPct > 100 must not break the whole summary. */
function remainingOf(window: QuotaWindow): number | null {
  if (window.remainingFraction !== null) {
    return clampFraction(window.remainingFraction);
  }
  if (window.usedPct !== null) {
    return clampFraction((100 - window.usedPct) / 100);
  }
  return null;
}

/** The 5 h window when observed, else the first observed one. A fallback to `lastValid` is not a reading. */
function quotaAvailability(windows: readonly QuotaWindow[]): MetricState<QuotaAvailability> {
  const observed = windows.filter((w) => w.state === 'observed' && remainingOf(w) !== null);
  const chosen = observed.find((w) => w.window.toLowerCase() === '5h') ?? observed[0];
  const remaining = chosen ? remainingOf(chosen) : null;
  if (!chosen || remaining === null || chosen.readAt === null) {
    return unavailable(INSIGHT_REASONS.noQuotaReading);
  }
  return {
    state: 'available',
    value: { remainingFraction: remaining, window: chosen.window, resetsAt: chosen.resetsAt },
    source: chosen.source,
    at: chosen.readAt,
  };
}

export function buildSummary(repos: Repositories): InsightsSummary {
  const quota = {} as Record<ProviderId, MetricState<QuotaAvailability>>;
  for (const provider of PROVIDER_IDS) {
    quota[provider] = quotaAvailability(repos.quota.listLatestWindows(provider));
  }
  return {
    quota,
    spend: needsSessions(),
    savings: needsSessions(),
    cacheHitRatio: buildCache(repos).hitRatio,
  };
}

export function buildSpendByDay(): InsightsSpendByDay {
  return { days: needsSessions() };
}

export function buildLastTask(): InsightsLastTask {
  return { task: needsSessions() };
}

export function buildRoutingComparison(): InsightsRoutingComparison {
  return { comparison: needsSessions(), savingsBySource: needsSessions() };
}

export function buildCache(repos?: Repositories): InsightsCache {
  const counters = repos?.productRecords.cacheCounters();
  if (counters) {
    const measured = (value: number): MetricState<number> => ({
      state: 'available',
      value,
      source: 'native_turn_usage',
      at: counters.at,
    });
    const input = counters.input + counters.cacheRead + counters.cacheWrite;
    return {
      hitRatio: input > 0 ? measured(counters.cacheRead / input) : needsSessions(),
      cacheReadTokens: measured(counters.cacheRead),
      cacheWriteTokens: measured(counters.cacheWrite),
      resumedDispatches: measured(counters.resumed),
      cacheSavings: needsSessions(),
    };
  }
  return {
    hitRatio: needsSessions(),
    cacheReadTokens: needsSessions(),
    cacheWriteTokens: needsSessions(),
    resumedDispatches: needsSessions(),
    cacheSavings: needsSessions(),
  };
}

export function buildModels(): InsightsModels {
  return { usage: needsSessions() };
}

/** Script runs are counted from `script_runs`; Layer-0 answers are not recorded anywhere yet. */
export function buildOperations(repos: Repositories): InsightsOperations {
  const { total, lastStartedAt } = repos.scripts.countRuns();
  return {
    scriptRuns:
      total > 0 && lastStartedAt !== null
        ? { state: 'available', value: total, source: 'script_runs', at: lastStartedAt }
        : unavailable(INSIGHT_REASONS.noScriptRuns),
    zeroCotaAnswers: unavailable(INSIGHT_REASONS.zeroCotaNotRecorded, '0.2'),
  };
}

export function buildPerfSnapshot(
  firstUsefulDataMs: number | null,
  now: Date = new Date(),
): PerfSnapshot {
  return {
    rssBytes: process.memoryUsage().rss,
    uptimeSec: process.uptime(),
    firstUsefulDataMarked: firstUsefulDataMs !== null,
    firstUsefulDataMs,
    at: now.toISOString(),
  };
}

import type {
  DispatchOption,
  DispatchTarget,
  PersonalSignals,
  ProviderConnection,
  Recommendation,
  RecommendationSchema,
  RecommendedTarget,
} from '@hs/protocol';
import type { z } from 'zod';
import { type PriceRateSource, resolvePriceRate } from '../pricing/compute.js';
import { decideRoute, type RouteContext } from './decision.js';

type Request = z.output<typeof RecommendationSchema>;
const benchmarkSource = 'https://www.tbench.ai/?efforts=all&version=4.1';
const terminalBench = new Map([
  ['codex:gpt-6-luna', { percent: 15.2, uncertaintyPct: 2.7, effort: 'max', setup: 'Codex' }],
  ['codex:gpt-6.1-terra', { percent: 53.3, uncertaintyPct: 3.1, effort: 'max', setup: 'Codex' }],
  ['codex:gpt-6.2-sol', { percent: 61.5, uncertaintyPct: 2.8, effort: 'max', setup: 'Codex' }],
  ['codex:gpt-6.2-astra', { percent: 62.1, uncertaintyPct: 2.3, effort: 'max', setup: 'Codex' }],
  [
    'claude:claude-haiku-5-5',
    { percent: 40.0, uncertaintyPct: 3.6, effort: 'max', setup: 'Claude Code' },
  ],
  [
    'claude:claude-sonnet-5-5',
    { percent: 63.9, uncertaintyPct: 3.0, effort: 'max', setup: 'Claude Code' },
  ],
  [
    'claude:claude-opus-5-5',
    { percent: 65.8, uncertaintyPct: 3.1, effort: 'max', setup: 'Claude Code' },
  ],
  [
    'claude:claude-fable-5-2',
    { percent: 65.8, uncertaintyPct: 2.8, effort: 'max', setup: 'Claude Code' },
  ],
  [
    'antigravity:gemini-4-carbon',
    { percent: 64.5, uncertaintyPct: 3.2, effort: 'high', setup: 'Antigravity CLI' },
  ],
  [
    'antigravity:gemini-4-hydrogen',
    { percent: 56.4, uncertaintyPct: 3.0, effort: 'high', setup: 'Antigravity CLI' },
  ],
  [
    'antigravity:gemini-4-neon',
    { percent: 61.2, uncertaintyPct: 2.8, effort: 'xhigh', setup: 'Antigravity CLI' },
  ],
]);
const readiness: Record<DispatchOption['availability'], number> = {
  ok: 0,
  unverified: 1,
  confirm: 2,
  warn: 3,
  blocked: 4,
};
const effortOrder = new Map(
  ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((x, i) => [x, i]),
);

export function recommend(
  context: RouteContext,
  request: Request,
  policyVersion: number,
  pricing: PriceRateSource,
  connections: ProviderConnection[],
  signals?: (target: DispatchTarget) => PersonalSignals,
  affinity?: (target: DispatchTarget) => boolean,
  publicBenchmark?: (target: DispatchTarget) => RecommendedTarget['benchmark'] | undefined,
): Recommendation {
  const asOf = new Date(context.now ?? Date.now()).toISOString();
  const preview = decideRoute(context, request);
  const options = preview.target ? [preview.target, ...preview.alternatives] : preview.alternatives;
  const rows: RecommendedTarget[] = options.slice(0, 32).map((option) => {
    const { provider, model, effort } = option.target;
    const connection = connections.find((item) => item.provider === provider);
    const nativeModel = connection?.models.find((entry) => entry.id === model);
    const capability =
      nativeModel && (effort === null || nativeModel.efforts.includes(effort))
        ? 'listed'
        : connection?.state === 'unavailable' ||
            connection?.state === 'sign_in_required' ||
            option.reason === 'runtime_unavailable'
          ? 'unavailable'
          : 'unknown';
    const evidence = context.providerContexts?.[provider];
    const windows =
      evidence?.evidence.quota.filter(
        (window) =>
          window.state === 'observed' &&
          Date.parse(window.resetsAt ?? '') > Date.parse(asOf) &&
          Date.parse(window.readAt ?? '') + 300_000 > Date.parse(asOf),
      ) ?? [];
    const remaining = windows
      .map((window) =>
        window.remainingFraction !== null
          ? window.remainingFraction * 100
          : window.usedPct === null
            ? null
            : 100 - window.usedPct,
      )
      .filter((value): value is number => value !== null);
    const usesBenchmark = request.nature === 'investigation' || request.nature === 'cross_module';
    const bench = usesBenchmark ? terminalBench.get(`${provider}:${model}`) : undefined;
    const observed = usesBenchmark ? publicBenchmark?.(option.target) : undefined;
    const tokenEstimate =
      request.inputTokens &&
      request.outputTokens &&
      option.target.speed === 'standard' &&
      (option.target.serviceTier === null || option.target.serviceTier === 'standard');
    const criteria = {
      provider,
      nativeModelId: model,
      unit: 'usd_per_mtok',
      contextTokens: request.inputTokens ?? 0,
      at: asOf,
    } as const;
    const input = tokenEstimate
      ? resolvePriceRate({ ...criteria, opType: 'input' }, pricing)
      : null;
    const output = tokenEstimate
      ? resolvePriceRate({ ...criteria, opType: 'output' }, pricing)
      : null;
    return {
      option,
      ...(signals && option.availability === 'ok' ? { personal: signals(option.target) } : {}),
      ...(affinity && option.availability === 'ok' && affinity(option.target)
        ? { cacheAffinity: true as const }
        : {}),
      capability,
      remainingPct: remaining.length ? Math.min(...remaining) : null,
      quotaResetsAt:
        windows
          .flatMap((window) => window.resetsAt ?? [])
          .sort()
          .at(-1) ?? null,
      benchmark:
        observed ??
        (bench
          ? {
              ...bench,
              source: benchmarkSource,
              capturedOn: '2026-12-10',
              metric: 'Terminal-Bench 4.1',
              sameEffort: effort === bench.effort,
            }
          : null),
      apiCost:
        input &&
        output &&
        request.inputTokens &&
        request.outputTokens &&
        input.priceTableVersion === output.priceTableVersion
          ? {
              usd: (input.price * request.inputTokens + output.price * request.outputTokens) / 1e6,
              sources: [...new Set([input.sourceUrl, output.sourceUrl])],
              versions: [input.priceTableVersion],
            }
          : null,
    };
  });
  const capabilityOrder = { listed: 0, unknown: 1, unavailable: 2 } as const;
  // Use comparable evidence only when present on both rows. Keep declared policy order as the tie break.
  const adjusted = rows.map((row, index) => ({ row, index }));
  adjusted.sort((a, b) => {
    const x = a.row;
    const y = b.row;
    const availability = readiness[x.option.availability] - readiness[y.option.availability];
    const capability = capabilityOrder[x.capability] - capabilityOrder[y.capability];
    if (availability || capability) return availability || capability;
    const xQuota = x.remainingPct ?? -1;
    const yQuota = y.remainingPct ?? -1;
    if (xQuota !== yQuota) return yQuota - xQuota;
    const xBenchmark = x.benchmark?.sameEffort ? x.benchmark.percent : -1;
    const yBenchmark = y.benchmark?.sameEffort ? y.benchmark.percent : -1;
    if (xBenchmark >= 0 === yBenchmark >= 0) {
      const adjusted =
        (yBenchmark - xBenchmark) / 100 +
        (y.personal?.adjustment ?? 0) -
        (x.personal?.adjustment ?? 0);
      if (adjusted) return adjusted;
    }
    if (xBenchmark !== yBenchmark) return yBenchmark - xBenchmark;
    const xEffort = effortOrder.get(x.option.target.effort ?? '');
    const yEffort = effortOrder.get(y.option.target.effort ?? '');
    if (
      request.nature === 'localized_change' &&
      xEffort !== undefined &&
      yEffort !== undefined &&
      x.option.target.provider === y.option.target.provider &&
      x.option.target.model === y.option.target.model
    )
      return (
        xEffort - yEffort ||
        Number(!!y.cacheAffinity) - Number(!!x.cacheAffinity) ||
        a.index - b.index
      );
    return (
      (x.apiCost?.usd ?? Infinity) - (y.apiCost?.usd ?? Infinity) ||
      Number(!!y.cacheAffinity) - Number(!!x.cacheAffinity) ||
      a.index - b.index
    );
  });
  return { asOf, policyVersion, candidates: adjusted.map(({ row }) => row) };
}

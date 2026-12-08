import {
  InsightsCacheSchema,
  InsightsLastTaskSchema,
  InsightsModelsSchema,
  InsightsOperationsSchema,
  InsightsRoutingComparisonSchema,
  InsightsSpendByDaySchema,
  InsightsSummarySchema,
  type RpcMethodName,
  type RpcMethodParams,
  type RpcMethodResult,
} from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';

const INSIGHTS_SCHEMAS = {
  'insights.summary': InsightsSummarySchema,
  'insights.spendByDay': InsightsSpendByDaySchema,
  'insights.lastTask': InsightsLastTaskSchema,
  'insights.routingComparison': InsightsRoutingComparisonSchema,
  'insights.cache': InsightsCacheSchema,
  'insights.operations': InsightsOperationsSchema,
  'insights.models': InsightsModelsSchema,
} as const;

type InsightsMethod = keyof typeof INSIGHTS_SCHEMAS;

/**
 * One read-only `insights.*` call, once the core is ready. The answer is validated against the
 * protocol schema: a malformed answer is an error state, never a half-rendered value.
 */
export function useInsight<M extends InsightsMethod & RpcMethodName>(method: M) {
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery<RpcMethodResult<M>>({
    queryKey: ['insights', method],
    enabled: coreReady,
    queryFn: async () => {
      const raw = await coreCall(method, {} as RpcMethodParams<M>);
      return INSIGHTS_SCHEMAS[method].parse(raw) as RpcMethodResult<M>;
    },
  });
}

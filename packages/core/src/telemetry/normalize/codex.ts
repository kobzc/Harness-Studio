import { type ArithmeticRule, resolveArithmeticRule } from '../arithmetic-rules.js';
import {
  isPlainObject,
  type NormalizedTokenDelta,
  readFiniteNumber,
  readString,
  validateTokenUsage,
} from '../shared.js';

export interface CodexTokenNormalizerOptions {
  cliVersion?: string;
  defaultModel?: string;
}

interface CodexRawBreakdown {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number | null;
}

interface CodexThreadState {
  turnOrder: string[];
  turnTotals: Map<string, CodexRawBreakdown>;
}

const ZERO_BREAKDOWN: CodexRawBreakdown = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
};

function parseBreakdown(raw: Record<string, unknown>): CodexRawBreakdown | null {
  const inputTokens = readFiniteNumber(raw.inputTokens);
  const cachedInputTokens = readFiniteNumber(raw.cachedInputTokens) ?? 0;
  const cacheWriteInputTokens = readFiniteNumber(raw.cacheWriteInputTokens) ?? 0;
  const outputTokens = readFiniteNumber(raw.outputTokens);
  if (inputTokens === null || outputTokens === null) {
    return null;
  }

  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    outputTokens,
    reasoningOutputTokens: readFiniteNumber(raw.reasoningOutputTokens),
  };
}

function areBreakdownsEqual(a: CodexRawBreakdown, b: CodexRawBreakdown): boolean {
  return (
    a.inputTokens === b.inputTokens &&
    a.cachedInputTokens === b.cachedInputTokens &&
    a.cacheWriteInputTokens === b.cacheWriteInputTokens &&
    a.outputTokens === b.outputTokens &&
    a.reasoningOutputTokens === b.reasoningOutputTokens
  );
}

/**
 * Normalizes Codex `thread/tokenUsage/updated` notifications into per-turn `TokenUsage` deltas.
 * Idempotent on repeated notifications for the same `(threadId, turnId)` and computes
 * `lastEventOfTurn(t).total - lastEventOfTurn(t-1).total` within each `threadId`.
 */
export class CodexTokenNormalizer {
  private readonly cliVersion: string;
  private readonly defaultModel: string;
  private readonly rule: ArithmeticRule;
  private readonly threadModels = new Map<string, string>();
  private readonly threadSubagents = new Map<string, boolean>();
  private readonly threads = new Map<string, CodexThreadState>();
  private readonly globalTurnOrder: Array<{ threadId: string; turnId: string }> = [];

  constructor(options?: CodexTokenNormalizerOptions) {
    this.cliVersion = options?.cliVersion ?? '0.173.0';
    this.defaultModel = options?.defaultModel ?? 'unknown';
    this.rule = resolveArithmeticRule('codex', this.cliVersion, 'thread/tokenUsage/updated');
  }

  push(event: unknown): NormalizedTokenDelta | null {
    if (!isPlainObject(event)) {
      return null;
    }

    this.captureThreadMetadata(event);

    if (readString(event.method) !== 'thread/tokenUsage/updated') {
      return null;
    }
    if (!isPlainObject(event.params) || !isPlainObject(event.params.tokenUsage)) {
      return null;
    }
    if (!isPlainObject(event.params.tokenUsage.total)) {
      return null;
    }

    const turnId = readString(event.params.turnId);
    if (turnId === null) {
      return null;
    }

    const total = parseBreakdown(event.params.tokenUsage.total);
    if (total === null) {
      return null;
    }

    const threadId = readString(event.params.threadId) ?? '__default__';
    let thread = this.threads.get(threadId);
    if (!thread) {
      thread = { turnOrder: [], turnTotals: new Map() };
      this.threads.set(threadId, thread);
    }

    const existing = thread.turnTotals.get(turnId);
    if (existing !== undefined) {
      if (areBreakdownsEqual(existing, total)) {
        return null;
      }
      thread.turnTotals.set(turnId, total);
      return this.computeTurnDelta(threadId, thread, turnId);
    }

    thread.turnOrder.push(turnId);
    thread.turnTotals.set(turnId, total);
    this.globalTurnOrder.push({ threadId, turnId });
    return this.computeTurnDelta(threadId, thread, turnId);
  }

  getDeltas(): NormalizedTokenDelta[] {
    const deltas: NormalizedTokenDelta[] = [];
    for (const ref of this.globalTurnOrder) {
      const thread = this.threads.get(ref.threadId);
      if (!thread) {
        continue;
      }
      deltas.push(this.computeTurnDelta(ref.threadId, thread, ref.turnId));
    }
    return deltas;
  }

  private captureThreadMetadata(event: Record<string, unknown>): void {
    const method = readString(event.method);
    if (method === 'thread/started' && isPlainObject(event.params)) {
      this.recordThreadObject(event.params.thread);
      return;
    }

    if (isPlainObject(event.result) && isPlainObject(event.result.thread)) {
      const overrideModel = readString(event.result.model);
      this.recordThreadObject(event.result.thread, overrideModel);
    }
  }

  private recordThreadObject(rawThread: unknown, overrideModel?: string | null): void {
    if (!isPlainObject(rawThread)) {
      return;
    }
    const threadId = readString(rawThread.id);
    if (threadId === null) {
      return;
    }

    const model = overrideModel ?? readString(rawThread.model);
    if (model !== null) {
      this.threadModels.set(threadId, model);
    }

    if ('parentThreadId' in rawThread) {
      this.threadSubagents.set(threadId, readString(rawThread.parentThreadId) !== null);
    }
  }

  private computeTurnDelta(
    threadId: string,
    thread: CodexThreadState,
    turnId: string,
  ): NormalizedTokenDelta {
    const turnIdx = thread.turnOrder.indexOf(turnId);
    const prevTurnId = turnIdx > 0 ? thread.turnOrder[turnIdx - 1] : undefined;
    const prev =
      prevTurnId !== undefined
        ? (thread.turnTotals.get(prevTurnId) ?? ZERO_BREAKDOWN)
        : ZERO_BREAKDOWN;
    const curr = thread.turnTotals.get(turnId) ?? ZERO_BREAKDOWN;

    const deltaInputTokens = curr.inputTokens - prev.inputTokens;
    const deltaCachedInputTokens = curr.cachedInputTokens - prev.cachedInputTokens;
    const subtractCacheRead = this.rule.verified ? this.rule.inputIncludesCacheRead : true;
    const input = subtractCacheRead ? deltaInputTokens - deltaCachedInputTokens : deltaInputTokens;
    const cacheRead = deltaCachedInputTokens;
    const cacheWrite = curr.cacheWriteInputTokens - prev.cacheWriteInputTokens;
    const output = curr.outputTokens - prev.outputTokens;
    const reasoning =
      curr.reasoningOutputTokens === null
        ? null
        : curr.reasoningOutputTokens - (prev.reasoningOutputTokens ?? 0);

    const validated = validateTokenUsage({
      input,
      cacheRead,
      cacheWrite,
      output,
      reasoning,
    });

    return {
      provider: 'codex',
      cliVersion: this.cliVersion,
      sessionId: threadId,
      turnId,
      model: this.threadModels.get(threadId) ?? this.defaultModel,
      isSubagent: this.threadSubagents.get(threadId) ?? false,
      arithmetic: this.rule.arithmetic,
      verified: this.rule.verified,
      sourceEvent: 'thread/tokenUsage/updated',
      ...validated,
    };
  }
}

/** Convenience helper that normalizes a batch of Codex events into per-turn deltas. */
export function normalizeCodexEvents(
  events: readonly unknown[],
  options?: CodexTokenNormalizerOptions,
): NormalizedTokenDelta[] {
  const normalizer = new CodexTokenNormalizer(options);
  for (const event of events) {
    normalizer.push(event);
  }
  return normalizer.getDeltas();
}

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

export interface CodexUpsertResult {
  entry: NormalizedTokenDelta;
  replaced: boolean;
}

interface CodexRawBreakdown {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number | null;
}

interface CodexTurnRecord {
  total: CodexRawBreakdown;
  effectiveReasoningTotal: number | null;
}

interface CodexThreadState {
  turnOrder: string[];
  turns: Map<string, CodexTurnRecord>;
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

function isMonotonicSameTurnUpdate(existing: CodexRawBreakdown, next: CodexRawBreakdown): boolean {
  if (
    next.inputTokens < existing.inputTokens ||
    next.cachedInputTokens < existing.cachedInputTokens ||
    next.cacheWriteInputTokens < existing.cacheWriteInputTokens ||
    next.outputTokens < existing.outputTokens
  ) {
    return false;
  }
  if (
    existing.reasoningOutputTokens !== null &&
    next.reasoningOutputTokens !== null &&
    next.reasoningOutputTokens < existing.reasoningOutputTokens
  ) {
    return false;
  }
  return true;
}

/**
 * Normalizes Codex `thread/tokenUsage/updated` notifications into per-turn `TokenUsage` deltas.
 * Idempotent on repeated notifications and monotonic against stale out-of-order updates for the
 * same `(threadId, turnId)`; computes `lastEventOfTurn(t).total - lastEventOfTurn(t-1).total`.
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

  /** Processes an event without returning replaceable turn deltas; read results via `getDeltas()` or `getTurnDelta()`. */
  push(event: unknown): void {
    this.upsert(event);
  }

  /**
   * Upserts a `thread/tokenUsage/updated` notification for `(threadId, turnId)`.
   * Returns `{ entry, replaced }` when a turn is created or monotonically advanced,
   * or `null` for non-usage events, exact duplicates, and stale regressions.
   */
  upsert(event: unknown): CodexUpsertResult | null {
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
    const existingThread = this.threads.get(threadId);
    const existingRecord = existingThread?.turns.get(turnId);

    if (existingThread && existingRecord !== undefined) {
      if (areBreakdownsEqual(existingRecord.total, total)) {
        return null;
      }
      if (!isMonotonicSameTurnUpdate(existingRecord.total, total)) {
        return null;
      }

      const turnIdx = existingThread.turnOrder.indexOf(turnId);
      const prevTurnId = turnIdx > 0 ? existingThread.turnOrder[turnIdx - 1] : undefined;
      const prevRecord =
        prevTurnId !== undefined ? existingThread.turns.get(prevTurnId) : undefined;

      const sameTurnTotal: CodexRawBreakdown = {
        ...total,
        reasoningOutputTokens:
          total.reasoningOutputTokens ?? existingRecord.total.reasoningOutputTokens,
      };
      const candidateRecord: CodexTurnRecord = {
        total: sameTurnTotal,
        effectiveReasoningTotal:
          sameTurnTotal.reasoningOutputTokens ?? prevRecord?.effectiveReasoningTotal ?? null,
      };

      const entry = this.computeDeltaFromRecords(threadId, turnId, prevRecord, candidateRecord);

      // If a subsequent turn already exists on this thread, validate it against the updated predecessor too.
      const nextTurnId = existingThread.turnOrder[turnIdx + 1];
      if (nextTurnId !== undefined) {
        const nextRecord = existingThread.turns.get(nextTurnId);
        if (nextRecord !== undefined) {
          const nextEffectiveReasoning =
            nextRecord.total.reasoningOutputTokens ?? candidateRecord.effectiveReasoningTotal;
          this.computeDeltaFromRecords(threadId, nextTurnId, candidateRecord, {
            total: nextRecord.total,
            effectiveReasoningTotal: nextEffectiveReasoning,
          });
        }
      }

      // Commit only after validation succeeds.
      existingThread.turns.set(turnId, candidateRecord);
      return { entry, replaced: true };
    }

    const prevTurnId =
      existingThread && existingThread.turnOrder.length > 0
        ? existingThread.turnOrder[existingThread.turnOrder.length - 1]
        : undefined;
    const prevRecord = prevTurnId !== undefined ? existingThread?.turns.get(prevTurnId) : undefined;
    const candidateRecord: CodexTurnRecord = {
      total,
      effectiveReasoningTotal:
        total.reasoningOutputTokens ?? prevRecord?.effectiveReasoningTotal ?? null,
    };

    const entry = this.computeDeltaFromRecords(threadId, turnId, prevRecord, candidateRecord);

    // Commit internal baseline/order only after validation passes.
    let thread = existingThread;
    if (!thread) {
      thread = { turnOrder: [], turns: new Map() };
      this.threads.set(threadId, thread);
    }
    thread.turnOrder.push(turnId);
    thread.turns.set(turnId, candidateRecord);
    this.globalTurnOrder.push({ threadId, turnId });

    return { entry, replaced: false };
  }

  /** Returns the current normalized delta for a specific `(threadId, turnId)`, or `null` if unseen. */
  getTurnDelta(threadId: string, turnId: string): NormalizedTokenDelta | null {
    const thread = this.threads.get(threadId);
    if (!thread) {
      return null;
    }
    const currRecord = thread.turns.get(turnId);
    if (!currRecord) {
      return null;
    }
    const turnIdx = thread.turnOrder.indexOf(turnId);
    const prevTurnId = turnIdx > 0 ? thread.turnOrder[turnIdx - 1] : undefined;
    const prevRecord = prevTurnId !== undefined ? thread.turns.get(prevTurnId) : undefined;
    return this.computeDeltaFromRecords(threadId, turnId, prevRecord, currRecord);
  }

  getDeltas(): NormalizedTokenDelta[] {
    const deltas: NormalizedTokenDelta[] = [];
    for (const ref of this.globalTurnOrder) {
      const delta = this.getTurnDelta(ref.threadId, ref.turnId);
      if (delta !== null) {
        deltas.push(delta);
      }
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

  private computeDeltaFromRecords(
    threadId: string,
    turnId: string,
    prevRecord: CodexTurnRecord | undefined,
    currRecord: CodexTurnRecord,
  ): NormalizedTokenDelta {
    const prev = prevRecord?.total ?? ZERO_BREAKDOWN;
    const curr = currRecord.total;
    const prevReasoning = prevRecord?.effectiveReasoningTotal ?? 0;

    const deltaInputTokens = curr.inputTokens - prev.inputTokens;
    const deltaCachedInputTokens = curr.cachedInputTokens - prev.cachedInputTokens;
    const subtractCacheRead = this.rule.verified ? this.rule.inputIncludesCacheRead : true;
    const input = subtractCacheRead ? deltaInputTokens - deltaCachedInputTokens : deltaInputTokens;
    const cacheRead = deltaCachedInputTokens;
    const cacheWrite = curr.cacheWriteInputTokens - prev.cacheWriteInputTokens;
    const output = curr.outputTokens - prev.outputTokens;
    const reasoning =
      curr.reasoningOutputTokens === null ? null : curr.reasoningOutputTokens - prevReasoning;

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

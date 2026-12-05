import { resolveArithmeticRule } from '../arithmetic-rules.js';
import {
  isPlainObject,
  isZeroTokenUsage,
  type NormalizedTokenDelta,
  readFiniteNumber,
  readString,
  validateTokenUsage,
} from '../shared.js';

export interface ClaudeTokenNormalizerOptions {
  cliVersion?: string;
}

interface ClaudeRawModelUsage {
  inputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  outputTokens: number;
  thinkingTokens: number | null;
}

function parseRawModelUsage(raw: unknown): ClaudeRawModelUsage | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const inputTokens = readFiniteNumber(raw.inputTokens) ?? readFiniteNumber(raw.input_tokens) ?? 0;
  const cacheReadInputTokens =
    readFiniteNumber(raw.cacheReadInputTokens) ??
    readFiniteNumber(raw.cache_read_input_tokens) ??
    0;
  const cacheCreationInputTokens =
    readFiniteNumber(raw.cacheCreationInputTokens) ??
    readFiniteNumber(raw.cache_creation_input_tokens) ??
    0;
  const outputTokens =
    readFiniteNumber(raw.outputTokens) ?? readFiniteNumber(raw.output_tokens) ?? 0;
  const thinkingTokens =
    readFiniteNumber(raw.thinkingTokens) ?? readFiniteNumber(raw.thinking_tokens);

  return {
    inputTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    outputTokens,
    thinkingTokens,
  };
}

function parseModelUsageMap(rawMap: unknown): Map<string, ClaudeRawModelUsage> | null {
  if (!isPlainObject(rawMap)) {
    return null;
  }
  const parsed = new Map<string, ClaudeRawModelUsage>();
  for (const [model, rawUsage] of Object.entries(rawMap)) {
    const usage = parseRawModelUsage(rawUsage);
    if (usage !== null) {
      parsed.set(model, usage);
    }
  }
  return parsed;
}

function subtractClaudeUsage(
  curr: ClaudeRawModelUsage,
  prev: ClaudeRawModelUsage | undefined,
): ClaudeRawModelUsage {
  if (!prev) {
    return curr;
  }
  return {
    inputTokens: curr.inputTokens - prev.inputTokens,
    cacheReadInputTokens: curr.cacheReadInputTokens - prev.cacheReadInputTokens,
    cacheCreationInputTokens: curr.cacheCreationInputTokens - prev.cacheCreationInputTokens,
    outputTokens: curr.outputTokens - prev.outputTokens,
    thinkingTokens:
      curr.thinkingTokens === null ? null : curr.thinkingTokens - (prev.thinkingTokens ?? 0),
  };
}

/**
 * Normalizes Claude Code `stream-json` `result` events into per-model `TokenUsage` deltas.
 * Uses `model_usage_since_last_result` when present (`2.1.334`) or falls back to
 * per-session cumulative delta of `modelUsage`, tracking `init.model` strictly per `session_id`.
 */
export class ClaudeTokenNormalizer {
  private readonly cliVersion: string;
  private readonly initModelBySession = new Map<string, string>();
  private readonly prevCumulativeBySession = new Map<string, Map<string, ClaudeRawModelUsage>>();
  private readonly turnCounters = new Map<string, number>();
  private readonly deltas: NormalizedTokenDelta[] = [];

  constructor(options?: ClaudeTokenNormalizerOptions) {
    this.cliVersion = options?.cliVersion ?? '2.1.334';
  }

  push(event: unknown): NormalizedTokenDelta[] {
    if (!isPlainObject(event)) {
      return [];
    }

    const type = readString(event.type);
    if (type === 'system' && readString(event.subtype) === 'init') {
      const sessionId = readString(event.session_id) ?? '__default__';
      const model = readString(event.model);
      if (model !== null) {
        this.initModelBySession.set(sessionId, model);
      }
      return [];
    }

    if (type !== 'result') {
      return [];
    }

    const sinceLastMap = parseModelUsageMap(event.model_usage_since_last_result);
    const cumulativeMap = parseModelUsageMap(event.modelUsage);
    if (sinceLastMap === null && cumulativeMap === null) {
      return [];
    }

    const sessionId = readString(event.session_id) ?? '__default__';
    const prevSessionMap = this.prevCumulativeBySession.get(sessionId);

    const perModelRawDeltas = new Map<string, ClaudeRawModelUsage>();
    if (sinceLastMap !== null) {
      for (const [model, usage] of sinceLastMap) {
        perModelRawDeltas.set(model, usage);
      }
    } else if (cumulativeMap !== null) {
      for (const [model, curr] of cumulativeMap) {
        perModelRawDeltas.set(model, subtractClaudeUsage(curr, prevSessionMap?.get(model)));
      }
    }

    const rule = resolveArithmeticRule('claude', this.cliVersion, 'result');
    const initModel = this.initModelBySession.get(sessionId) ?? null;
    const candidates: Array<{ model: string; usage: ReturnType<typeof validateTokenUsage> }> = [];

    // Validate all per-model deltas BEFORE committing any state/baseline updates.
    for (const [model, rawDelta] of perModelRawDeltas) {
      const input =
        rule.verified && rule.inputIncludesCacheRead
          ? rawDelta.inputTokens - rawDelta.cacheReadInputTokens
          : rawDelta.inputTokens;
      const validated = validateTokenUsage({
        input,
        cacheRead: rawDelta.cacheReadInputTokens,
        cacheWrite: rawDelta.cacheCreationInputTokens,
        output: rawDelta.outputTokens,
        reasoning: rawDelta.thinkingTokens,
      });

      if (!isZeroTokenUsage(validated)) {
        candidates.push({ model, usage: validated });
      }
    }

    // Keep cumulative baseline synced (with carried-forward reasoning) after validation succeeds.
    if (cumulativeMap !== null && cumulativeMap.size > 0) {
      let targetSessionMap = prevSessionMap;
      if (!targetSessionMap) {
        targetSessionMap = new Map();
        this.prevCumulativeBySession.set(sessionId, targetSessionMap);
      }
      for (const [model, curr] of cumulativeMap) {
        const prevModel = targetSessionMap.get(model);
        targetSessionMap.set(model, {
          ...curr,
          thinkingTokens: curr.thinkingTokens ?? prevModel?.thinkingTokens ?? null,
        });
      }
    }

    if (candidates.length === 0) {
      return [];
    }

    const nextTurnSeq = (this.turnCounters.get(sessionId) ?? 0) + 1;
    this.turnCounters.set(sessionId, nextTurnSeq);
    const turnId =
      readString(event.uuid) ??
      readString(event.turnId) ??
      readString(event.turn_id) ??
      `turn-${nextTurnSeq}`;

    const emitted: NormalizedTokenDelta[] = candidates.map(({ model, usage }) => ({
      provider: 'claude',
      cliVersion: this.cliVersion,
      sessionId,
      turnId,
      model,
      isSubagent: initModel !== null ? model !== initModel : false,
      arithmetic: rule.arithmetic,
      verified: rule.verified,
      sourceEvent: 'result',
      ...usage,
    }));

    this.deltas.push(...emitted);
    return emitted;
  }

  getDeltas(): NormalizedTokenDelta[] {
    return [...this.deltas];
  }
}

/** Convenience helper that normalizes a batch of Claude events into per-model deltas. */
export function normalizeClaudeEvents(
  events: readonly unknown[],
  options?: ClaudeTokenNormalizerOptions,
): NormalizedTokenDelta[] {
  const normalizer = new ClaudeTokenNormalizer(options);
  for (const event of events) {
    normalizer.push(event);
  }
  return normalizer.getDeltas();
}

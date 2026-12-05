import { resolveArithmeticRule } from '../arithmetic-rules.js';
import {
  isPlainObject,
  isZeroTokenUsage,
  type NormalizedTokenDelta,
  readFiniteNumber,
  readString,
  validateTokenUsage,
} from '../shared.js';

export interface AntigravityTokenNormalizerOptions {
  cliVersion?: string;
  defaultModel?: string;
}

interface AgyCumulativeUsage {
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  thinkingTokens: number | null;
}

function isHeadlessResultPayload(event: Record<string, unknown>): Record<string, unknown> | null {
  const eventKind = readString(event.event) ?? readString(event.type);
  if (eventKind === 'result') {
    return isPlainObject(event.result) ? event.result : event;
  }

  // Raw `agy -p /usage --output-format json` payload (no outer `event` / `type` wrapper).
  if (
    eventKind === null &&
    readString(event.method) === null &&
    readString(event.status) !== null &&
    typeof event.num_turns === 'number' &&
    isPlainObject(event.usage)
  ) {
    return event;
  }

  return null;
}

function isAcpPromptResultPayload(
  event: Record<string, unknown>,
): { payload: Record<string, unknown>; outerSessionId: string | null } | null {
  const eventKind = readString(event.event) ?? readString(event.type);
  if (eventKind === 'acp/prompt_result') {
    const payload = isPlainObject(event.result) ? event.result : event;
    return {
      payload,
      outerSessionId: readString(event.sessionId) ?? readString(event.session_id),
    };
  }

  if (
    eventKind === null &&
    readString(event.method) === null &&
    isPlainObject(event.result) &&
    typeof event.result.stopReason === 'string'
  ) {
    return {
      payload: event.result,
      outerSessionId: readString(event.sessionId) ?? readString(event.session_id),
    };
  }

  return null;
}

/**
 * Normalizes Antigravity headless `result` events (cumulative per `conversation_id`) and
 * ACP `acp/prompt_result` responses (per-turn) into `TokenUsage` deltas.
 * `step_update` and ACP `usage_update` notifications never enter the ledger.
 */
export class AntigravityTokenNormalizer {
  private readonly cliVersion: string;
  private readonly defaultModel: string;
  private readonly modelsByConversation = new Map<string, string>();
  private readonly prevUsageByConversation = new Map<string, AgyCumulativeUsage>();
  private readonly turnCounters = new Map<string, number>();
  private readonly deltas: NormalizedTokenDelta[] = [];

  constructor(options?: AntigravityTokenNormalizerOptions) {
    this.cliVersion = options?.cliVersion ?? '1.5.23';
    this.defaultModel = options?.defaultModel ?? 'unknown';
  }

  push(event: unknown): NormalizedTokenDelta | null {
    if (!isPlainObject(event)) {
      return null;
    }

    const eventKind = readString(event.event) ?? readString(event.type);
    const method = readString(event.method);

    // Explicitly ignore live display / progress events.
    if (
      eventKind === 'step_update' ||
      eventKind === 'session/update' ||
      method === 'session/update'
    ) {
      return null;
    }

    if (eventKind === 'init' || (eventKind === 'system' && readString(event.subtype) === 'init')) {
      this.captureInitMetadata(event);
      return null;
    }

    if (this.captureAcpSessionNewMetadata(event, eventKind)) {
      return null;
    }

    const acp = isAcpPromptResultPayload(event);
    if (acp !== null) {
      return this.processAcpPromptResult(acp.payload, acp.outerSessionId, event);
    }

    const headlessResult = isHeadlessResultPayload(event);
    if (headlessResult !== null) {
      return this.processHeadlessResult(headlessResult, event);
    }

    return null;
  }

  getDeltas(): NormalizedTokenDelta[] {
    return [...this.deltas];
  }

  private captureAcpSessionNewMetadata(
    event: Record<string, unknown>,
    eventKind: string | null,
  ): boolean {
    if (eventKind !== null || readString(event.method) !== null || !isPlainObject(event.result)) {
      return false;
    }
    if ('stopReason' in event.result || 'usage' in event.result) {
      return false;
    }

    const sessionId = readString(event.result.sessionId);
    if (sessionId === null) {
      return false;
    }

    if (isPlainObject(event.result.models)) {
      const currentModelId = readString(event.result.models.currentModelId);
      if (currentModelId !== null) {
        this.modelsByConversation.set(sessionId, currentModelId);
      }
    }
    return true;
  }

  private captureInitMetadata(event: Record<string, unknown>): void {
    const initObj = isPlainObject(event.init) ? event.init : event;
    const model = readString(initObj.model) ?? readString(event.model);
    const conversationId =
      readString(event.conversation_id) ??
      readString(event.session_id) ??
      readString(event.sessionId) ??
      readString(initObj.conversation_id) ??
      readString(initObj.session_id) ??
      readString(initObj.sessionId);
    if (model !== null && conversationId !== null) {
      this.modelsByConversation.set(conversationId, model);
    }
  }

  private processHeadlessResult(
    payload: Record<string, unknown>,
    outerEvent: Record<string, unknown>,
  ): NormalizedTokenDelta | null {
    if (!isPlainObject(payload.usage)) {
      return null;
    }

    const usageObj = payload.usage;
    const inputTokens = readFiniteNumber(usageObj.input_tokens) ?? 0;
    const cacheReadTokens = readFiniteNumber(usageObj.cache_read_tokens) ?? 0;
    const outputTokens = readFiniteNumber(usageObj.output_tokens) ?? 0;
    const thinkingTokens = readFiniteNumber(usageObj.thinking_tokens);
    const numTurns = readFiniteNumber(payload.num_turns);
    const status = readString(payload.status);
    const allZero =
      inputTokens === 0 &&
      cacheReadTokens === 0 &&
      outputTokens === 0 &&
      (thinkingTokens === null || thinkingTokens === 0);

    if ((numTurns === 0 || status === 'ERROR') && allZero) {
      return null;
    }

    const conversationId =
      readString(payload.conversation_id) ??
      readString(payload.session_id) ??
      readString(outerEvent.conversation_id) ??
      readString(outerEvent.session_id);

    const prev =
      conversationId !== null ? this.prevUsageByConversation.get(conversationId) : undefined;
    const deltaInput = inputTokens - (prev?.inputTokens ?? 0);
    const deltaCacheRead = cacheReadTokens - (prev?.cacheReadTokens ?? 0);
    const deltaOutput = outputTokens - (prev?.outputTokens ?? 0);
    const deltaThinking =
      thinkingTokens === null ? null : thinkingTokens - (prev?.thinkingTokens ?? 0);

    const rule = resolveArithmeticRule('antigravity', this.cliVersion, 'result');
    const validated = validateTokenUsage({
      input:
        rule.verified && rule.inputIncludesCacheRead ? deltaInput - deltaCacheRead : deltaInput,
      cacheRead: deltaCacheRead,
      cacheWrite: 0,
      output: deltaOutput,
      reasoning: deltaThinking,
    });

    const nextSeq = conversationId !== null ? (this.turnCounters.get(conversationId) ?? 0) + 1 : 1;
    const turnId =
      readString(payload.turnId) ??
      readString(payload.turn_id) ??
      readString(outerEvent.turnId) ??
      `turn-${nextSeq}`;
    const model =
      readString(payload.model) ??
      readString(outerEvent.model) ??
      (conversationId !== null ? this.modelsByConversation.get(conversationId) : undefined) ??
      this.defaultModel;

    // Commit cumulative baseline and turn counter only after validation passes.
    if (conversationId !== null) {
      this.prevUsageByConversation.set(conversationId, {
        inputTokens,
        cacheReadTokens,
        outputTokens,
        thinkingTokens: thinkingTokens ?? prev?.thinkingTokens ?? null,
      });
      this.turnCounters.set(conversationId, nextSeq);
    }

    const delta: NormalizedTokenDelta = {
      provider: 'antigravity',
      cliVersion: this.cliVersion,
      sessionId: conversationId ?? '',
      turnId,
      model,
      isSubagent: false,
      arithmetic: rule.arithmetic,
      verified: rule.verified,
      sourceEvent: 'result',
      ...validated,
    };

    this.deltas.push(delta);
    return delta;
  }

  private processAcpPromptResult(
    payload: Record<string, unknown>,
    outerSessionId: string | null,
    outerEvent: Record<string, unknown>,
  ): NormalizedTokenDelta | null {
    if (!isPlainObject(payload.usage)) {
      return null;
    }

    const usageObj = payload.usage;
    const input = readFiniteNumber(usageObj.inputTokens) ?? 0;
    const cacheRead = readFiniteNumber(usageObj.cachedReadTokens) ?? 0;
    const cacheWrite = readFiniteNumber(usageObj.cachedWriteTokens) ?? 0;
    const output = readFiniteNumber(usageObj.outputTokens) ?? 0;
    const reasoning = readFiniteNumber(usageObj.thoughtTokens);

    const rule = resolveArithmeticRule('antigravity', this.cliVersion, 'acp/prompt_result');
    const validated = validateTokenUsage({
      input: rule.verified && rule.inputIncludesCacheRead ? input - cacheRead : input,
      cacheRead,
      cacheWrite,
      output,
      reasoning,
    });

    if (isZeroTokenUsage(validated) && readString(payload.stopReason) === 'cancelled') {
      return null;
    }

    const sessionId =
      readString(payload.sessionId) ?? readString(payload.session_id) ?? outerSessionId;
    const nextSeq = sessionId !== null ? (this.turnCounters.get(sessionId) ?? 0) + 1 : 1;
    if (sessionId !== null) {
      this.turnCounters.set(sessionId, nextSeq);
    }

    const turnId =
      readString(payload.turnId) ??
      readString(payload.turn_id) ??
      readString(outerEvent.turnId) ??
      `turn-${nextSeq}`;
    const model =
      readString(payload.model) ??
      readString(outerEvent.model) ??
      (sessionId !== null ? this.modelsByConversation.get(sessionId) : undefined) ??
      this.defaultModel;

    const delta: NormalizedTokenDelta = {
      provider: 'antigravity',
      cliVersion: this.cliVersion,
      sessionId: sessionId ?? '',
      turnId,
      model,
      isSubagent: false,
      arithmetic: rule.arithmetic,
      verified: rule.verified,
      sourceEvent: 'acp/prompt_result',
      ...validated,
    };

    this.deltas.push(delta);
    return delta;
  }
}

/** Convenience helper that normalizes a batch of Antigravity events into per-turn deltas. */
export function normalizeAntigravityEvents(
  events: readonly unknown[],
  options?: AntigravityTokenNormalizerOptions,
): NormalizedTokenDelta[] {
  const normalizer = new AntigravityTokenNormalizer(options);
  for (const event of events) {
    normalizer.push(event);
  }
  return normalizer.getDeltas();
}

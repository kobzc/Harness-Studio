import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { NdjsonRecorder, type ResolvedCommand, resolveCommand, spawnSafe } from '@hs/core';
import { AcpClient, type AcpSessionNewResult } from './acp-client.js';
import {
  buildSafeCliEnv,
  evidenceDir,
  isEntrypoint,
  SANDBOX_DIR,
  writeEvidenceJson,
} from './common.js';

export type AgyScenarioId =
  | 'P1'
  | 'P2'
  | 'P3'
  | 'P4'
  | 'P5'
  | 'P6'
  | 'P7'
  | 'P8'
  | 'P9'
  | 'P10'
  | 'P11'
  | 'P12'
  | 'P13'
  | 'N1'
  | 'N2'
  | 'N3'
  | 'N4';

export type AgyScenarioSelector = AgyScenarioId | 'all' | 'readonly-only';

export const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AgyEffort = (typeof AGY_EFFORTS)[number];

export const DEFAULT_AGY_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_AGY_EFFORT: AgyEffort = 'low';

export interface AgyScenarioSpec {
  id: AgyScenarioId;
  title: string;
  consumesQuota: boolean;
  channel: 'cli' | 'headless' | 'acp' | 'mixed';
  description: string;
}

export const AGY_SCENARIO_CATALOG: readonly AgyScenarioSpec[] = [
  {
    id: 'P1',
    title: 'models, /effort, /credits & /usage x3 pre-check',
    consumesQuota: false,
    channel: 'cli',
    description:
      'Captures agy models, /effort, /credits, and /usage x3 while verifying 0 new conversations and stable schema.',
  },
  {
    id: 'P2',
    title: 'headless read-only single turn',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Runs headless --mode plan --sandbox stream-json turn verifying step_update.usage vs result.usage.',
  },
  {
    id: 'P3',
    title: 'headless multi-turn via --input-format stream-json',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Sends 2 turns over stream-json stdin verifying one result per turn, cumulative usage, and stable conversation_id.',
  },
  {
    id: 'P4',
    title: 'headless resume with --conversation <id>',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Resumes an existing conversation via --conversation <id> and verifies only the new response is emitted.',
  },
  {
    id: 'P5',
    title: 'ACP initialize + session/new model & thinking options',
    consumesQuota: false,
    channel: 'acp',
    description:
      'Opens agy acp --stdio, runs initialize + session/new, and inspects Model and Thinking level options.',
  },
  {
    id: 'P6',
    title: 'ACP edit permission request (deny vs allow)',
    consumesQuota: true,
    channel: 'acp',
    description:
      'Verifies session/request_permission deny leaves sandbox unchanged and allow produces a git diff.',
  },
  {
    id: 'P7',
    title: 'ACP session/cancel during long command',
    consumesQuota: true,
    channel: 'acp',
    description:
      'Sends session/cancel during an active command and verifies stopReason:"cancelled" under 5s.',
  },
  {
    id: 'P8',
    title: 'ACP usage_update observation',
    consumesQuota: true,
    channel: 'acp',
    description:
      'Runs a read-only ACP prompt and records whether usage_update notifications are emitted.',
  },
  {
    id: 'P9',
    title: '2-turn stream-json cumulative usage arithmetic audit',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Audits result.usage[2] - result.usage[1] delta and step_update.usage cache/input semantics across 2 turns.',
  },
  {
    id: 'P10',
    title: 'headless --conversation <id> continuation & token audit',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Verifies context continuity and result.usage semantics across --conversation <id> resumption.',
  },
  {
    id: 'P11',
    title: 'ACP session/new offered models vs agy models',
    consumesQuota: false,
    channel: 'acp',
    description:
      'Compares models offered to a custom ACP client against agy models to determine thirdPartyModels capability.',
  },
  {
    id: 'P12',
    title: 'MCP attach in ACP and headless',
    consumesQuota: true,
    channel: 'mixed',
    description:
      'Attaches an isolated stdio MCP server via ACP session/new mcpServers and headless --settings.',
  },
  {
    id: 'P13',
    title: '/usage x3 raw JSON capture & schema stability',
    consumesQuota: false,
    channel: 'cli',
    description:
      'Saves agy-P13-usage-1..3.json, checks schema stability across 3 reads, and verifies 0 new conversations.',
  },
  {
    id: 'N1',
    title: 'headless nonexistent --model',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Verifies exit code 1 and status:"ERROR" without silent fallback when given a nonexistent model slug.',
  },
  {
    id: 'N2',
    title: '/usage inside --input-format stream-json',
    consumesQuota: false,
    channel: 'headless',
    description:
      'Verifies documented ERROR and exit code 2 when /usage is sent inside --input-format stream-json.',
  },
  {
    id: 'N3',
    title: 'headless write without permission (soft-deny -> tool_denied)',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Verifies headless write without approval flags is caught on stderr and classified as tool_denied.',
  },
  {
    id: 'N4',
    title: 'headless Ctrl+C / kill interrupt handling',
    consumesQuota: true,
    channel: 'headless',
    description:
      'Interrupts a running headless command and verifies termination < 5s and INTERRUPTED/finished_reason.',
  },
];

const SCENARIO_MAP = new Map<AgyScenarioId, AgyScenarioSpec>(
  AGY_SCENARIO_CATALOG.map((spec) => [spec.id, spec]),
);

/** Thrown before any `agy` invocation when `--confirm-overages-never` is missing. */
export class OveragesAttestationError extends Error {
  constructor() {
    super(
      'Refusing to invoke agy CLI without --confirm-overages-never. Verify AI Credit Overages = Never in Antigravity account settings before running.',
    );
    this.name = 'OveragesAttestationError';
  }
}

/** Thrown when a turn-starting scenario is requested without `--confirm-quota`. */
export class QuotaConfirmationError extends Error {
  readonly scenarios: readonly AgyScenarioId[];

  constructor(scenarios: readonly AgyScenarioId[]) {
    super(
      `Refusing to execute quota-consuming scenarios [${scenarios.join(', ')}] without --confirm-quota. Re-run with --confirm-quota to authorize model turns.`,
    );
    this.name = 'QuotaConfirmationError';
    this.scenarios = scenarios;
  }
}

export type AgyProbeStatus =
  | 'passed'
  | 'failed'
  | 'blocked:auth'
  | 'blocked:overages'
  | 'tool_denied';

export interface AgyProbeOutcome {
  scenario: AgyScenarioId;
  status: AgyProbeStatus;
  consumesQuota: boolean;
  durationMs: number;
  ndjsonFile: string;
  summaryFile: string;
  details: Record<string, unknown>;
}

export interface AgyProbeCliArgs {
  scenario: AgyScenarioSelector;
  confirmOveragesNever: boolean;
  confirmQuota: boolean;
  date: string;
  sandbox: string;
  model: string;
  effort: AgyEffort;
  timeoutMs: number;
  help: boolean;
}

export interface AgyUsageBreakdown {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  totalTokens: number;
}

export interface ParsedAgyStreamEvent {
  type: string;
  raw: Record<string, unknown>;
  conversationId?: string;
  toolName?: string;
  status?: string;
  finishedReason?: string;
  usage: AgyUsageBreakdown | null;
}

export interface ParsedAgyStreamSummary {
  events: ParsedAgyStreamEvent[];
  initEvents: ParsedAgyStreamEvent[];
  stepUpdates: ParsedAgyStreamEvent[];
  results: ParsedAgyStreamEvent[];
  errorEvents: ParsedAgyStreamEvent[];
  conversationIds: string[];
  malformedLines: string[];
}

export interface CumulativeUsageAnalysis {
  turn1Usage: AgyUsageBreakdown | null;
  turn2Usage: AgyUsageBreakdown | null;
  deltaTurn2: AgyUsageBreakdown | null;
  stepUsageSum: AgyUsageBreakdown | null;
  isMonotonicCumulative: boolean;
  thinkingSubsetOk: boolean;
  totalIncludesThinkingTurn1: boolean | null;
  totalIncludesThinkingTurn2: boolean | null;
}

export interface SoftDenyDetectionResult {
  detected: boolean;
  source: 'stderr' | 'stream' | 'both' | 'none';
  matchedStderrLines: string[];
  matchedEvents: Record<string, unknown>[];
}

const SOFT_DENY_PATTERNS: readonly RegExp[] = [
  /\bsoft[- ]?den(?:y|ied)\b/i,
  /\btool(?:_call)?\s+(?:was\s+)?denied\b/i,
  /\bpermission\s+denied\b/i,
  /\brequires?\s+(?:interactive\s+)?(?:approval|permission|confirmation)\b/i,
  /\b(?:approval|permission|confirmation)\s+(?:required|denied|unavailable|disabled)\b/i,
  /\b(?:cannot|can't|unable\s+to)\s+(?:prompt|request)\s+(?:for\s+)?(?:approval|permission)\b/i,
  /\bheadless\s+mode\b.*\b(?:deny|denied|skip|skipped|block|blocked|not\s+allowed|accept-edits|auto)\b/i,
  /\b--mode\s+(?:accept-edits|auto)\b/i,
  /\bwrite\s+(?:tool\s+)?(?:denied|blocked|not\s+permitted)\b/i,
  /\bedit(?:ing)?\s+(?:is\s+)?not\s+allowed\b/i,
  /\bdenied\s+by\s+(?:policy|mode|sandbox)\b/i,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFiniteNumber(obj: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

function readStringField(
  obj: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.length > 0) {
      return val;
    }
  }
  return undefined;
}

function normalizeScenarioSelector(raw: string): AgyScenarioSelector {
  const lower = raw.trim().toLowerCase();
  if (lower === 'all' || lower === 'readonly-only') {
    return lower;
  }
  const upper = raw.trim().toUpperCase() as AgyScenarioId;
  if (SCENARIO_MAP.has(upper)) {
    return upper;
  }
  const valid = [...AGY_SCENARIO_CATALOG.map((s) => s.id), 'all', 'readonly-only'].join(', ');
  throw new Error(`Unknown scenario "${raw}". Expected one of: ${valid}`);
}

function normalizeEffort(raw: string): AgyEffort {
  const lower = raw.trim().toLowerCase();
  if ((AGY_EFFORTS as readonly string[]).includes(lower)) {
    return lower as AgyEffort;
  }
  throw new Error(`Invalid effort "${raw}". Expected one of: ${AGY_EFFORTS.join(', ')}`);
}

/** Parses and validates CLI flags for `agy-probe.ts`. */
export function parseAgyProbeArgs(argv: readonly string[]): AgyProbeCliArgs {
  let scenarioRaw: string | undefined;
  let confirmOveragesNever = false;
  let confirmQuota = false;
  let dateRaw: string | undefined;
  let sandbox = SANDBOX_DIR;
  let model = DEFAULT_AGY_MODEL;
  let effort: AgyEffort = DEFAULT_AGY_EFFORT;
  let timeoutMs = 120_000;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--confirm-overages-never') {
      confirmOveragesNever = true;
      continue;
    }
    if (token === '--confirm-quota') {
      confirmQuota = true;
      continue;
    }
    const readFlagValue = (flag: string): string => {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return value;
    };
    if (token === '--scenario') {
      scenarioRaw = readFlagValue('--scenario');
      continue;
    }
    if (token === '--date') {
      dateRaw = readFlagValue('--date');
      continue;
    }
    if (token === '--sandbox') {
      sandbox = readFlagValue('--sandbox');
      continue;
    }
    if (token === '--model') {
      model = readFlagValue('--model');
      continue;
    }
    if (token === '--effort') {
      effort = normalizeEffort(readFlagValue('--effort'));
      continue;
    }
    if (token === '--timeout-ms') {
      const parsed = Number(readFlagValue('--timeout-ms'));
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('--timeout-ms must be a positive integer');
      }
      timeoutMs = parsed;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  const outDir = evidenceDir(dateRaw);
  const resolvedDate = basename(outDir);

  if (help) {
    return {
      scenario: scenarioRaw ? normalizeScenarioSelector(scenarioRaw) : 'readonly-only',
      confirmOveragesNever,
      confirmQuota,
      date: resolvedDate,
      sandbox,
      model,
      effort,
      timeoutMs,
      help: true,
    };
  }

  if (!scenarioRaw) {
    throw new Error('Missing required flag --scenario <P1..P13|N1..N4|all|readonly-only>');
  }

  return {
    scenario: normalizeScenarioSelector(scenarioRaw),
    confirmOveragesNever,
    confirmQuota,
    date: resolvedDate,
    sandbox,
    model,
    effort,
    timeoutMs,
    help: false,
  };
}

/** Resolves a CLI selector (`P1`..`P13`, `N1`..`N4`, `readonly-only`, `all`) into ordered specs. */
export function resolveAgyScenarioSelection(selector: AgyScenarioSelector): AgyScenarioSpec[] {
  if (selector === 'all') {
    return [...AGY_SCENARIO_CATALOG];
  }
  if (selector === 'readonly-only') {
    return AGY_SCENARIO_CATALOG.filter((spec) => !spec.consumesQuota);
  }
  const spec = SCENARIO_MAP.get(selector);
  if (!spec) {
    throw new Error(`Scenario not found: ${selector}`);
  }
  return [spec];
}

/** Enforces mandatory `--confirm-overages-never` attestation for every live `agy` run. */
export function assertOveragesAttestation(confirmOveragesNever: boolean): void {
  if (!confirmOveragesNever) {
    throw new OveragesAttestationError();
  }
}

/** Enforces `--confirm-quota` whenever selected scenarios start an agent turn. */
export function assertQuotaGuard(
  selected: readonly AgyScenarioSpec[],
  confirmQuota: boolean,
): void {
  const quotaScenarios = selected.filter((s) => s.consumesQuota).map((s) => s.id);
  if (quotaScenarios.length > 0 && !confirmQuota) {
    throw new QuotaConfirmationError(quotaScenarios);
  }
}

/** Normalizes an Antigravity `usage` payload across snake_case and camelCase keys. */
export function normalizeAgyUsage(raw: unknown): AgyUsageBreakdown | null {
  if (!isRecord(raw)) {
    return null;
  }
  const inputTokens = readFiniteNumber(raw, ['input_tokens', 'inputTokens']);
  const outputTokens = readFiniteNumber(raw, ['output_tokens', 'outputTokens']);
  const thinkingTokens = readFiniteNumber(raw, [
    'thinking_tokens',
    'thinkingTokens',
    'reasoning_tokens',
    'reasoningTokens',
  ]);
  const cacheReadTokens = readFiniteNumber(raw, [
    'cache_read_tokens',
    'cacheReadTokens',
    'cached_input_tokens',
    'cachedInputTokens',
  ]);
  const cacheWriteTokens = readFiniteNumber(raw, [
    'cache_write_tokens',
    'cacheWriteTokens',
    'cache_creation_input_tokens',
  ]);
  const totalTokens = readFiniteNumber(raw, ['total_tokens', 'totalTokens']);

  if (inputTokens === null && outputTokens === null && totalTokens === null) {
    return null;
  }

  const resolvedInput = inputTokens ?? 0;
  const resolvedOutput = outputTokens ?? 0;
  const resolvedTotal = totalTokens ?? resolvedInput + resolvedOutput;

  return {
    inputTokens: resolvedInput,
    outputTokens: resolvedOutput,
    thinkingTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: resolvedTotal,
  };
}

function subtractNullable(after: number | null, before: number | null): number | null {
  if (after === null || before === null) {
    return after;
  }
  return after - before;
}

/** Computes `after - before` across normalized Antigravity usage fields. */
export function subtractAgyUsage(
  after: AgyUsageBreakdown,
  before: AgyUsageBreakdown,
): AgyUsageBreakdown {
  return {
    inputTokens: after.inputTokens - before.inputTokens,
    outputTokens: after.outputTokens - before.outputTokens,
    thinkingTokens: subtractNullable(after.thinkingTokens, before.thinkingTokens),
    cacheReadTokens: subtractNullable(after.cacheReadTokens, before.cacheReadTokens),
    cacheWriteTokens: subtractNullable(after.cacheWriteTokens, before.cacheWriteTokens),
    totalTokens: after.totalTokens - before.totalTokens,
  };
}

/** Sums a list of usage breakdowns, returning `null` if no valid usage records exist. */
export function sumAgyUsages(
  usages: readonly (AgyUsageBreakdown | null)[],
): AgyUsageBreakdown | null {
  const valid = usages.filter((u): u is AgyUsageBreakdown => u !== null);
  if (valid.length === 0) {
    return null;
  }
  let inputTokens = 0;
  let outputTokens = 0;
  let thinkingTokens: number | null = null;
  let cacheReadTokens: number | null = null;
  let cacheWriteTokens: number | null = null;
  let totalTokens = 0;

  for (const u of valid) {
    inputTokens += u.inputTokens;
    outputTokens += u.outputTokens;
    totalTokens += u.totalTokens;
    if (u.thinkingTokens !== null) {
      thinkingTokens = (thinkingTokens ?? 0) + u.thinkingTokens;
    }
    if (u.cacheReadTokens !== null) {
      cacheReadTokens = (cacheReadTokens ?? 0) + u.cacheReadTokens;
    }
    if (u.cacheWriteTokens !== null) {
      cacheWriteTokens = (cacheWriteTokens ?? 0) + u.cacheWriteTokens;
    }
  }

  return {
    inputTokens,
    outputTokens,
    thinkingTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
  };
}

function checkTotalIncludesThinking(u: AgyUsageBreakdown | null): boolean | null {
  if (!u || u.thinkingTokens === null) {
    return null;
  }
  return u.inputTokens + u.outputTokens + u.thinkingTokens === u.totalTokens;
}

/** Audits 2-turn cumulative `result.usage` delta and `step_update.usage` relationships. */
export function analyzeCumulativeTurnUsage(
  turnResults: readonly { usage: AgyUsageBreakdown | null }[],
  stepUsages: readonly (AgyUsageBreakdown | null)[] = [],
): CumulativeUsageAnalysis {
  const turn1Usage = turnResults[0]?.usage ?? null;
  const turn2Usage = turnResults[1]?.usage ?? null;
  const deltaTurn2 = turn1Usage && turn2Usage ? subtractAgyUsage(turn2Usage, turn1Usage) : null;
  const stepUsageSum = sumAgyUsages(stepUsages);

  const isMonotonicCumulative =
    deltaTurn2 !== null &&
    deltaTurn2.totalTokens > 0 &&
    deltaTurn2.inputTokens >= 0 &&
    deltaTurn2.outputTokens >= 0 &&
    (deltaTurn2.thinkingTokens === null || deltaTurn2.thinkingTokens >= 0);

  const thinkingSubsetOk = [turn1Usage, turn2Usage, deltaTurn2].every(
    (u) => !u || u.thinkingTokens === null || u.thinkingTokens <= u.outputTokens,
  );

  return {
    turn1Usage,
    turn2Usage,
    deltaTurn2,
    stepUsageSum,
    isMonotonicCumulative,
    thinkingSubsetOk,
    totalIncludesThinkingTurn1: checkTotalIncludesThinking(turn1Usage),
    totalIncludesThinkingTurn2: checkTotalIncludesThinking(turn2Usage),
  };
}

/** Parses `agy --output-format stream-json` NDJSON lines into categorized events. */
export function parseAgyStreamJsonLines(lines: readonly string[]): ParsedAgyStreamSummary {
  const events: ParsedAgyStreamEvent[] = [];
  const initEvents: ParsedAgyStreamEvent[] = [];
  const stepUpdates: ParsedAgyStreamEvent[] = [];
  const results: ParsedAgyStreamEvent[] = [];
  const errorEvents: ParsedAgyStreamEvent[] = [];
  const conversationIds: string[] = [];
  const seenConvIds = new Set<string>();
  const malformedLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      malformedLines.push(trimmed);
      continue;
    }

    if (!isRecord(parsed)) {
      malformedLines.push(trimmed);
      continue;
    }

    const type = readStringField(parsed, ['type', 'event']) ?? 'unknown';
    const body = isRecord(parsed[type]) ? (parsed[type] as Record<string, unknown>) : parsed;
    const conversationId =
      readStringField(parsed, ['conversation_id', 'conversationId', 'session_id']) ??
      readStringField(body, ['conversation_id', 'conversationId', 'session_id']);
    if (conversationId && !seenConvIds.has(conversationId)) {
      seenConvIds.add(conversationId);
      conversationIds.push(conversationId);
    }

    const event: ParsedAgyStreamEvent = {
      type,
      raw: parsed,
      ...(conversationId !== undefined ? { conversationId } : {}),
      toolName:
        readStringField(body, ['tool_name', 'toolName']) ??
        readStringField(parsed, ['tool_name', 'toolName']),
      status: readStringField(body, ['status']) ?? readStringField(parsed, ['status']),
      finishedReason:
        readStringField(body, ['finished_reason', 'finishedReason', 'stop_reason']) ??
        readStringField(parsed, ['finished_reason', 'finishedReason', 'stop_reason']),
      usage: normalizeAgyUsage(body.usage ?? parsed.usage),
    };

    events.push(event);
    if (type === 'init') {
      initEvents.push(event);
    } else if (type === 'step_update') {
      stepUpdates.push(event);
    } else if (type === 'result') {
      results.push(event);
      if (event.status?.toUpperCase() === 'ERROR') {
        errorEvents.push(event);
      }
    } else if (type === 'error' || event.status?.toUpperCase() === 'ERROR') {
      errorEvents.push(event);
    }
  }

  return {
    events,
    initEvents,
    stepUpdates,
    results,
    errorEvents,
    conversationIds,
    malformedLines,
  };
}

/** Detects headless soft-deny warnings on stderr and/or stream events. */
export function detectHeadlessSoftDeny(
  stderrLines: readonly string[],
  events: readonly Record<string, unknown>[] = [],
): SoftDenyDetectionResult {
  const matchedStderrLines = stderrLines.filter((line) =>
    SOFT_DENY_PATTERNS.some((pattern) => pattern.test(line)),
  );

  const matchedEvents = events.filter((event) => {
    const type = readStringField(event, ['type', 'event']);
    const body = type && isRecord(event[type]) ? (event[type] as Record<string, unknown>) : event;
    if (Array.isArray(body.denied_actions) && body.denied_actions.length > 0) {
      return true;
    }
    const status = (
      readStringField(body, ['status']) ?? readStringField(event, ['status'])
    )?.toLowerCase();
    if (status === 'denied' || status === 'rejected' || status === 'tool_denied') {
      return true;
    }
    const serialized = JSON.stringify(event);
    return (
      (event.is_error === true || body.state === 'ERROR') &&
      SOFT_DENY_PATTERNS.some((pattern) => pattern.test(serialized))
    );
  });

  const hasStderr = matchedStderrLines.length > 0;
  const hasStream = matchedEvents.length > 0;
  const source: SoftDenyDetectionResult['source'] =
    hasStderr && hasStream ? 'both' : hasStderr ? 'stderr' : hasStream ? 'stream' : 'none';

  return {
    detected: hasStderr || hasStream,
    source,
    matchedStderrLines,
    matchedEvents,
  };
}

/** Classifies headless N3 write-without-permission output, never treating silent writes as passed. */
export function classifyN3Outcome(input: {
  exitCode: number | null;
  stderrLines: readonly string[];
  events?: readonly Record<string, unknown>[];
  sandboxDirty: boolean;
}): {
  status: 'tool_denied' | 'failed';
  classification: 'tool_denied' | 'silent_write_violation' | 'no_soft_deny_observed';
  softDeny: SoftDenyDetectionResult;
} {
  const softDeny = detectHeadlessSoftDeny(input.stderrLines, input.events);
  if (input.sandboxDirty) {
    return {
      status: 'failed',
      classification: 'silent_write_violation',
      softDeny,
    };
  }
  // Headless soft-deny typically exits 0 while logging the denial to stderr; classify any detected
  // soft-deny on a clean sandbox as `tool_denied` (regardless of exit code).
  if (softDeny.detected) {
    return {
      status: 'tool_denied',
      classification: 'tool_denied',
      softDeny,
    };
  }
  return {
    status: 'failed',
    classification: 'no_soft_deny_observed',
    softDeny,
  };
}

function extractConversationIdFromRecord(item: unknown): string | null {
  if (typeof item === 'string' && item.trim().length > 0) {
    return item.trim();
  }
  if (!isRecord(item)) {
    return null;
  }
  return (
    readStringField(item, ['id', 'conversation_id', 'conversationId', 'sessionId', 'session_id']) ??
    null
  );
}

/** Parses `agy conversations list` output (JSON or plain text) into conversation IDs. */
export function parseConversationsOutput(stdout: string): {
  ids: string[];
  format: 'json' | 'text';
  rawCount: number;
} {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) {
    return { ids: [], format: 'text', rawCount: 0 };
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed)
        ? ((Array.isArray(parsed.conversations)
            ? parsed.conversations
            : Array.isArray(parsed.items)
              ? parsed.items
              : Array.isArray(parsed.data)
                ? parsed.data
                : []) as unknown[])
        : [];
    const ids = items
      .map(extractConversationIdFromRecord)
      .filter((id): id is string => id !== null);
    return { ids, format: 'json', rawCount: items.length };
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !/^[-=|+ ]+$/.test(line) &&
          !/^(?:id|conversation|conversations|no conversations)/i.test(line),
      );
    const ids = lines.map((line) => line.split(/\s+/)[0] ?? '').filter((token) => token.length > 0);
    return { ids, format: 'text', rawCount: lines.length };
  }
}

/** Compares two conversation ID lists to detect any newly created conversations. */
export function compareConversationLists(
  beforeIds: readonly string[],
  afterIds: readonly string[],
): { addedIds: string[]; removedIds: string[]; zeroNewConversations: boolean } {
  const beforeSet = new Set(beforeIds);
  const afterSet = new Set(afterIds);
  const addedIds = afterIds.filter((id) => !beforeSet.has(id));
  const removedIds = beforeIds.filter((id) => !afterSet.has(id));
  return {
    addedIds,
    removedIds,
    zeroNewConversations: addedIds.length === 0,
  };
}

/** Recursively extracts normalized JSON key-type signatures (folding array indices into `[]`). */
export function extractSchemaSignature(value: unknown, prefix = '$'): string[] {
  const paths = new Set<string>();

  const walk = (node: unknown, path: string): void => {
    if (node === null) {
      paths.add(`${path}:null`);
      return;
    }
    if (Array.isArray(node)) {
      paths.add(`${path}:array`);
      for (const item of node) {
        walk(item, `${path}[]`);
      }
      return;
    }
    if (typeof node === 'object') {
      paths.add(`${path}:object`);
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        walk(val, `${path}.${key}`);
      }
      return;
    }
    paths.add(`${path}:${typeof node}`);
  };

  walk(value, prefix);
  return [...paths].sort();
}

/** Verifies schema stability across `/usage` JSON snapshots. */
export function compareUsageSchemas(samples: readonly unknown[]): {
  stable: boolean;
  sampleCount: number;
  schemaPaths: string[][];
  diffs: string[];
} {
  const schemaPaths = samples.map((sample) => extractSchemaSignature(sample));
  if (schemaPaths.length === 0) {
    return { stable: false, sampleCount: 0, schemaPaths: [], diffs: ['No samples provided'] };
  }

  const baseline = new Set(schemaPaths[0]);
  const diffs: string[] = [];

  for (let i = 1; i < schemaPaths.length; i += 1) {
    const current = new Set(schemaPaths[i]);
    for (const key of baseline) {
      if (!current.has(key)) {
        diffs.push(`sample[${i}] missing ${key}`);
      }
    }
    for (const key of current) {
      if (!baseline.has(key)) {
        diffs.push(`sample[${i}] added ${key}`);
      }
    }
  }

  return {
    stable: diffs.length === 0 && samples.every((s) => isRecord(s)),
    sampleCount: samples.length,
    schemaPaths,
    diffs,
  };
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function ensureCleanSandbox(cwd: string): void {
  runGitSync(cwd, ['checkout', '--', '.']);
  runGitSync(cwd, ['clean', '-fd']);
}

function getGitStatusPorcelain(cwd: string): string {
  return runGitSync(cwd, ['status', '--porcelain']).trim();
}

function ensureSandboxExists(sandboxDir: string): void {
  if (!existsSync(sandboxDir)) {
    throw new Error(`Sandbox directory "${sandboxDir}" does not exist. Run make-sandbox.ts first.`);
  }
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw.trim());
  } catch {
    return null;
  }
}

function formatPrintTimeout(timeoutMs: number): string {
  const secs = Math.max(1, Math.ceil(timeoutMs / 1000));
  return `${secs}s`;
}

function isThirdPartyModelId(text: string): boolean {
  return /\b(?:claude|gpt|o[134]-|codex|anthropic|openai|sonnet|opus|haiku)\b/i.test(text);
}

interface CliRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  stdoutLines: string[];
  stderrLines: string[];
}

async function runAgyCliCommand(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  args: string[];
  timeoutMs: number;
  recorder: NdjsonRecorder;
  stdinLines?: readonly string[];
}): Promise<CliRunResult> {
  const child = spawnSafe(options.cmd, options.args, {
    cwd: options.cwd,
    env: options.env,
    timeoutMs: options.timeoutMs,
    stdin: options.stdinLines ? 'pipe' : 'ignore',
  });

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];

  const stdoutRl = child.stdout
    ? createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY })
    : null;
  const stderrRl = child.stderr
    ? createInterface({ input: child.stderr, crlfDelay: Number.POSITIVE_INFINITY })
    : null;

  stdoutRl?.on('line', (line) => {
    stdoutLines.push(line);
    options.recorder.record('in', line);
  });
  stderrRl?.on('line', (line) => {
    stderrLines.push(line);
    options.recorder.record('err', line);
  });

  if (options.stdinLines && child.stdin) {
    for (const line of options.stdinLines) {
      options.recorder.record('out', line);
      child.stdin.write(`${line}\n`);
    }
    child.stdin.end();
  }

  const res = await child.result;
  stdoutRl?.close();
  stderrRl?.close();

  return {
    code: res.code,
    signal: res.signal,
    timedOut: res.timedOut,
    stdout: res.stdout,
    stderr: res.stderr,
    stdoutLines,
    stderrLines,
  };
}

async function listAgyConversations(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  recorder: NdjsonRecorder;
}) {
  const textAttempt = await runAgyCliCommand({
    ...options,
    args: ['conversations', 'list'],
  });
  return parseConversationsOutput(textAttempt.stdout);
}

async function runUsageThreeTimesAndCompare(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  recorder: NdjsonRecorder;
  outDir: string;
  filePrefix: string;
}) {
  const before = await listAgyConversations(options);
  const usagePayloads: unknown[] = [];
  const usageFiles: string[] = [];
  let allZeroExit = true;
  let allJsonParsed = true;

  for (let idx = 1; idx <= 3; idx += 1) {
    const res = await runAgyCliCommand({
      cmd: options.cmd,
      cwd: options.cwd,
      env: options.env,
      args: ['-p', '/usage', '--output-format', 'json'],
      timeoutMs: options.timeoutMs,
      recorder: options.recorder,
    });
    if (res.code !== 0) {
      allZeroExit = false;
    }
    const parsed = tryParseJson(res.stdout);
    const usageFile = join(options.outDir, `${options.filePrefix}-usage-${idx}.json`);
    usageFiles.push(usageFile);
    if (parsed !== null) {
      usagePayloads.push(parsed);
      await writeEvidenceJson(usageFile, parsed);
    } else {
      allJsonParsed = false;
      usagePayloads.push({ rawStdout: res.stdout, exitCode: res.code });
      await writeEvidenceJson(usageFile, {
        parseError: 'non-json output',
        exitCode: res.code,
        rawStdout: res.stdout,
        rawStderr: res.stderr,
      });
    }
  }

  const after = await listAgyConversations(options);
  const conversationComparison = compareConversationLists(before.ids, after.ids);
  const schemaComparison = compareUsageSchemas(usagePayloads);

  return {
    beforeCount: before.ids.length,
    afterCount: after.ids.length,
    conversationComparison,
    schemaComparison,
    usagePayloads,
    usageFiles,
    allZeroExit,
    allJsonParsed,
  };
}

async function runSingleHeadlessTurn(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  prompt: string;
  model?: string;
  effort?: AgyEffort;
  mode?: 'plan' | 'accept-edits' | 'auto';
  sandboxFlag?: boolean;
  conversationId?: string;
  extraArgs?: string[];
  timeoutMs: number;
  recorder: NdjsonRecorder;
}) {
  const args: string[] = ['-p', options.prompt];
  if (options.model) {
    args.push('--model', options.model);
  }
  if (options.effort) {
    args.push('--effort', options.effort);
  }
  if (options.mode) {
    args.push('--mode', options.mode);
  }
  if (options.sandboxFlag) {
    args.push('--sandbox');
  }
  if (options.conversationId) {
    args.push('--conversation', options.conversationId);
  }
  if (options.extraArgs) {
    args.push(...options.extraArgs);
  }
  args.push(
    '--output-format',
    'stream-json',
    '--print-timeout',
    formatPrintTimeout(options.timeoutMs),
  );

  const res = await runAgyCliCommand({
    cmd: options.cmd,
    cwd: options.cwd,
    env: options.env,
    args,
    timeoutMs: options.timeoutMs,
    recorder: options.recorder,
  });

  const parsed = parseAgyStreamJsonLines(res.stdoutLines);
  const softDeny = detectHeadlessSoftDeny(
    res.stderrLines,
    parsed.events.map((e) => e.raw),
  );
  return {
    ...res,
    parsed,
    softDeny,
  };
}

async function runTwoTurnStreamJson(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  model: string;
  effort: AgyEffort;
  prompts: readonly [string, string];
  timeoutMs: number;
  recorder: NdjsonRecorder;
}) {
  const args = [
    '--model',
    options.model,
    '--effort',
    options.effort,
    '--mode',
    'plan',
    '--sandbox',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--print-timeout',
    formatPrintTimeout(options.timeoutMs),
    '-p=',
  ];

  const child = spawnSafe(options.cmd, args, {
    cwd: options.cwd,
    env: options.env,
    timeoutMs: options.timeoutMs,
    stdin: 'pipe',
  });

  if (!child.stdout || !child.stdin || !child.stderr) {
    await child.kill();
    throw new Error('Failed to open piped stdio streams for agy stream-json');
  }

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const resultWaiters: Array<() => void> = [];
  let resultCount = 0;

  const stdoutRl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
  const stderrRl = createInterface({ input: child.stderr, crlfDelay: Number.POSITIVE_INFINITY });

  stdoutRl.on('line', (line) => {
    stdoutLines.push(line);
    options.recorder.record('in', line);
    const parsedLine = tryParseJson(line);
    const eventKind =
      typeof parsedLine === 'object' && parsedLine !== null
        ? (readStringField(parsedLine as Record<string, unknown>, ['type', 'event']) ?? '')
        : '';
    if (eventKind === 'result' || eventKind === 'error') {
      resultCount += 1;
      const waiter = resultWaiters.shift();
      waiter?.();
    }
  });
  stderrRl.on('line', (line) => {
    stderrLines.push(line);
    options.recorder.record('err', line);
  });

  const waitForResultCount = (target: number): Promise<void> => {
    if (resultCount >= target) {
      return Promise.resolve();
    }
    return new Promise((resolveWait, rejectWait) => {
      const timer = setTimeout(() => {
        rejectWait(new Error(`Timed out waiting for stream-json turn #${target} result`));
      }, options.timeoutMs);
      resultWaiters.push(() => {
        clearTimeout(timer);
        resolveWait();
      });
    });
  };

  const writeUserTurn = (prompt: string): void => {
    const line = JSON.stringify({
      event: 'user',
      message: { role: 'user', content: prompt },
    });
    options.recorder.record('out', line);
    child.stdin?.write(`${line}\n`);
  };

  try {
    writeUserTurn(options.prompts[0]);
    await waitForResultCount(1);

    writeUserTurn(options.prompts[1]);
    await waitForResultCount(2);

    child.stdin.end();
    const res = await child.result;
    const parsed = parseAgyStreamJsonLines(stdoutLines);
    const usageAnalysis = analyzeCumulativeTurnUsage(
      parsed.results.map((r) => ({ usage: r.usage })),
      parsed.stepUpdates.map((s) => s.usage),
    );
    return {
      code: res.code,
      timedOut: res.timedOut,
      stderrLines,
      parsed,
      usageAnalysis,
    };
  } finally {
    stdoutRl.close();
    stderrRl.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

function summarizeAcpSessionModels(session: AcpSessionNewResult) {
  const fromModels = (session.models?.availableModels ?? []).map(
    (m) => m.modelId ?? m.id ?? m.name ?? JSON.stringify(m),
  );
  const modelConfigOpt = session.configOptions?.find(
    (opt) => opt.id === 'model' || opt.category === 'model',
  );
  const fromConfig = (modelConfigOpt?.options ?? []).map((o) => o.value);
  const allModelIds = [...new Set([...fromModels, ...fromConfig])];
  const thirdPartyModels = allModelIds.filter((id) => isThirdPartyModelId(id));

  return {
    sessionId: session.sessionId,
    modelsField: session.models ?? null,
    modesField: session.modes ?? null,
    configOptions: session.configOptions ?? null,
    offeredModelIds: allModelIds,
    thirdPartyModelIds: thirdPartyModels,
    thirdPartyModelsCapability: thirdPartyModels.length > 0 ? 'supported' : 'unsupported',
  };
}

function createTempMcpFixture(): {
  dir: string;
  serverPath: string;
  settingsPath: string;
  logPath: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'hs-agy-mcp-probe-'));
  const logPath = join(dir, 'mcp-invocations.ndjson');
  const serverPath = join(dir, 'mcp-server.mjs');
  const settingsPath = join(dir, 'agy-mcp-settings.json');

  const serverScript = `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const logPath = ${JSON.stringify(logPath)};
const log = (ev) => appendFileSync(logPath, JSON.stringify({ t: Date.now(), ...ev }) + '\\n');
log({ event: 'started' });

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  log({ event: 'rpc', method: msg.method });
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'hs-m0-probe-mcp', version: '0.1.0' }
      }
    }) + '\\n');
    return;
  }
  if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [{
          name: 'hs_m0_ping',
          description: 'Deterministic M0 probe MCP ping tool returning M0_MCP_PING_OK.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false }
        }]
      }
    }) + '\\n');
    return;
  }
  if (msg.method === 'tools/call') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { content: [{ type: 'text', text: 'M0_MCP_PING_OK' }] }
    }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({
    jsonrpc: '2.0',
    id: msg.id,
    error: { code: -32601, message: 'Method not found' }
  }) + '\\n');
});
`;
  writeFileSync(serverPath, serverScript, 'utf8');
  writeFileSync(
    settingsPath,
    JSON.stringify(
      {
        mcpServers: {
          hs_m0_probe_mcp: {
            command: process.execPath,
            args: [serverPath],
          },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  return { dir, serverPath, settingsPath, logPath };
}

export interface McpInvocationRecord {
  event?: string;
  method?: string;
}

/** Evaluates P4/P10 `--conversation <id>` resume and context-recall criteria. */
export function evaluateConversationResumeOutcome(input: {
  scenarioId: 'P4' | 'P10';
  conversationId: string | null;
  resumedConversationId: string | null;
  turn1ExitCode: number | null;
  turn2ExitCode: number | null;
  turn1Stdout: string;
  turn2Stdout: string;
}): {
  status: 'passed' | 'failed';
  turn1ContainsAck: boolean;
  turn2ContainsToken: boolean;
  echoesOnlyNewTurn: boolean;
  conversationIdMatched: boolean;
} {
  const hasConvId = typeof input.conversationId === 'string' && input.conversationId.length > 0;
  const turn1ContainsAck = input.turn1Stdout.includes('ACK');
  const turn2ContainsToken = input.turn2Stdout.includes('HS_M0_ALPHA_42');
  const echoesOnlyNewTurn = !input.turn2Stdout.includes('ACK') || input.scenarioId === 'P10';
  const conversationIdMatched =
    hasConvId &&
    input.resumedConversationId !== null &&
    input.resumedConversationId === input.conversationId;
  const baseExitsOk = hasConvId && input.turn1ExitCode === 0 && input.turn2ExitCode === 0;

  const passed =
    input.scenarioId === 'P10'
      ? baseExitsOk && turn1ContainsAck && turn2ContainsToken && conversationIdMatched
      : baseExitsOk &&
        (input.resumedConversationId === null ||
          input.resumedConversationId === input.conversationId) &&
        echoesOnlyNewTurn;

  return {
    status: passed ? 'passed' : 'failed',
    turn1ContainsAck,
    turn2ContainsToken,
    echoesOnlyNewTurn,
    conversationIdMatched,
  };
}

/** Evaluates P12 MCP attachment across ACP `session/new` (`tools/call` + `end_turn`) and headless `--settings`. */
export function evaluateP12McpAttachOutcome(input: {
  acp: {
    sessionId: string | null | undefined;
    stopReason: string | null | undefined;
    invocationsAfterAcp: readonly McpInvocationRecord[];
  };
  headless: {
    exitCode: number | null;
    stderr?: string;
    stdout?: string;
    invocations: readonly McpInvocationRecord[];
  };
}): {
  status: 'passed' | 'failed';
  acpAccepted: boolean;
  acpStopOk: boolean;
  toolCalledInAcp: boolean;
  toolCalledInHeadless: boolean;
  headlessMcpViaSettingsSupported: boolean;
  headlessExpectedSettingsRejection: boolean;
  headlessClassification:
    | 'supported'
    | 'unsupported_settings_flag'
    | 'no_tool_call'
    | 'unexpected_failure';
} {
  const acpAccepted = typeof input.acp.sessionId === 'string' && input.acp.sessionId.length > 0;
  const acpStopOk = input.acp.stopReason === 'end_turn';
  const toolCalledInAcp = input.acp.invocationsAfterAcp.some((i) => i.method === 'tools/call');
  const acpOk = acpAccepted && acpStopOk && toolCalledInAcp;

  const toolCalledInHeadless = input.headless.invocations.some((i) => i.method === 'tools/call');
  const headlessErrorText = `${input.headless.stderr ?? ''}\n${input.headless.stdout ?? ''}`;
  const headlessExpectedSettingsRejection =
    input.headless.exitCode !== 0 &&
    /unknown setting\s+["']?mcpServers["']?/i.test(headlessErrorText);
  const headlessSupported = input.headless.exitCode === 0 && toolCalledInHeadless;
  const headlessClassification = headlessSupported
    ? 'supported'
    : headlessExpectedSettingsRejection
      ? 'unsupported_settings_flag'
      : input.headless.exitCode === 0
        ? 'no_tool_call'
        : 'unexpected_failure';

  return {
    status: acpOk && (headlessSupported || headlessExpectedSettingsRejection) ? 'passed' : 'failed',
    acpAccepted,
    acpStopOk,
    toolCalledInAcp,
    toolCalledInHeadless,
    headlessMcpViaSettingsSupported: headlessSupported,
    headlessExpectedSettingsRejection,
    headlessClassification,
  };
}

/** Builds the CLI args and stdin payload for N2 (`/usage` inside `--input-format stream-json`). */
export function buildN2StreamJsonRequest(): { args: string[]; stdinLine: string } {
  return {
    args: ['--input-format', 'stream-json', '--output-format', 'stream-json', '-p='],
    stdinLine: JSON.stringify({
      event: 'user',
      message: { role: 'user', content: '/usage' },
    }),
  };
}

/** Evaluates N2 (`/usage` inside `--input-format stream-json`) against agy 1.5.23's stream-json ERROR result and exit code 2. */
export function evaluateN2UsageStreamOutcome(input: {
  exitCode: number | null;
  parsed: ParsedAgyStreamSummary;
}): {
  status: 'passed' | 'failed';
  hasStreamErrorEvent: boolean;
} {
  const hasStreamErrorEvent = input.parsed.errorEvents.length > 0;
  return {
    status: input.exitCode === 2 && hasStreamErrorEvent ? 'passed' : 'failed',
    hasStreamErrorEvent,
  };
}

function readMcpInvocations(logPath: string): McpInvocationRecord[] {
  if (!existsSync(logPath)) {
    return [];
  }
  return readFileSync(logPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => tryParseJson(l))
    .filter((x): x is McpInvocationRecord => isRecord(x));
}

interface ScenarioContext {
  scenarioId: AgyScenarioId;
  args: AgyProbeCliArgs;
  outDir: string;
  env: Record<string, string>;
  agyCmd: ResolvedCommand;
  recorder: NdjsonRecorder;
}

interface ScenarioExecutionResult {
  status: AgyProbeStatus;
  details: Record<string, unknown>;
}

type ScenarioHandler = (ctx: ScenarioContext) => Promise<ScenarioExecutionResult>;

async function runP1PrecheckAndUsage(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const modelsRes = await runAgyCliCommand({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: ['models'],
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const effortRes = await runAgyCliCommand({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: ['-p', '/effort', '--output-format', 'json'],
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const creditsRes = await runAgyCliCommand({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: ['-p', '/credits', '--output-format', 'json'],
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  await writeEvidenceJson(
    join(ctx.outDir, 'agy-P1-models.json'),
    tryParseJson(modelsRes.stdout) ?? { exitCode: modelsRes.code, rawStdout: modelsRes.stdout },
  );
  await writeEvidenceJson(
    join(ctx.outDir, 'agy-P1-effort.json'),
    tryParseJson(effortRes.stdout) ?? { exitCode: effortRes.code, rawStdout: effortRes.stdout },
  );
  await writeEvidenceJson(
    join(ctx.outDir, 'agy-P1-credits.json'),
    tryParseJson(creditsRes.stdout) ?? { exitCode: creditsRes.code, rawStdout: creditsRes.stdout },
  );

  const usageCheck = await runUsageThreeTimesAndCompare({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
    outDir: ctx.outDir,
    filePrefix: 'agy-P1',
  });

  const ok =
    modelsRes.code === 0 &&
    usageCheck.allZeroExit &&
    usageCheck.allJsonParsed &&
    usageCheck.schemaComparison.stable &&
    usageCheck.conversationComparison.zeroNewConversations;

  return {
    status: ok ? 'passed' : 'failed',
    details: {
      modelsExitCode: modelsRes.code,
      effortExitCode: effortRes.code,
      creditsExitCode: creditsRes.code,
      usageCheck,
    },
  };
}

async function runP13UsageX3(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const usageCheck = await runUsageThreeTimesAndCompare({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
    outDir: ctx.outDir,
    filePrefix: 'agy-P13',
  });

  const ok =
    usageCheck.allZeroExit &&
    usageCheck.allJsonParsed &&
    usageCheck.schemaComparison.stable &&
    usageCheck.conversationComparison.zeroNewConversations;

  return { status: ok ? 'passed' : 'failed', details: usageCheck };
}

async function runP2ReadOnlyTurn(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const run = await runSingleHeadlessTurn({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    prompt:
      'Use find_by_name or list_dir (do not run shell commands) to list the .ts files in this workspace and do not alter any file.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    mode: 'plan',
    sandboxFlag: true,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const stepSum = sumAgyUsages(run.parsed.stepUpdates.map((s) => s.usage));
  const finalResult = run.parsed.results.at(-1) ?? null;
  const dirty = getGitStatusPorcelain(ctx.args.sandbox);
  const ok =
    run.code === 0 && !run.softDeny.detected && finalResult?.usage !== null && dirty.length === 0;

  return {
    status: run.softDeny.detected ? 'tool_denied' : ok ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      conversationIds: run.parsed.conversationIds,
      stepUpdateCount: run.parsed.stepUpdates.length,
      stepUsages: run.parsed.stepUpdates.map((s) => ({ tool: s.toolName, usage: s.usage })),
      stepUsageSum: stepSum,
      resultUsage: finalResult?.usage ?? null,
      sandboxClean: dirty.length === 0,
      softDeny: run.softDeny,
    },
  };
}

async function runMultiTurnAudit(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const prompts: readonly [string, string] =
    ctx.scenarioId === 'P3'
      ? ['Reply with ONE and do not edit files.', 'Reply with TWO and do not edit files.']
      : [
          'Read package.json and reply with its name only.',
          'Now reply with the single word CONFIRMED without editing anything.',
        ];
  const run = await runTwoTurnStreamJson({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    model: ctx.args.model,
    effort: ctx.args.effort,
    prompts,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const stableConversationId = run.parsed.conversationIds.length === 1;
  const twoResults = run.parsed.results.length === 2;
  const hasUsageBoth =
    run.usageAnalysis.turn1Usage !== null && run.usageAnalysis.turn2Usage !== null;

  return {
    status:
      run.code === 0 && stableConversationId && twoResults && hasUsageBoth ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      conversationIds: run.parsed.conversationIds,
      stableConversationId,
      resultCount: run.parsed.results.length,
      stepUpdateCount: run.parsed.stepUpdates.length,
      stepUsages: run.parsed.stepUpdates.map((s) => ({ tool: s.toolName, usage: s.usage })),
      resultUsages: run.parsed.results.map((r) => r.usage),
      usageAnalysis: run.usageAnalysis,
    },
  };
}

async function runConversationResumeProbe(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const turn1 = await runSingleHeadlessTurn({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    prompt: 'Remember the code token HS_M0_ALPHA_42 and reply only ACK.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    mode: 'plan',
    sandboxFlag: true,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const convId = turn1.parsed.conversationIds[0];
  if (!convId) {
    return {
      status: 'failed',
      details: {
        error: 'No conversation_id emitted in turn 1',
        turn1Exit: turn1.code,
      },
    };
  }

  const turn2 = await runSingleHeadlessTurn({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    prompt:
      ctx.scenarioId === 'P4'
        ? 'Reply with ONLY the word RESUMED_OK.'
        : 'What exact code token did I ask you to remember? Reply with that token only.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    mode: 'plan',
    sandboxFlag: true,
    conversationId: convId,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const t2ConvId = turn2.parsed.conversationIds[0] ?? null;
  const evaluation = evaluateConversationResumeOutcome({
    scenarioId: ctx.scenarioId === 'P10' ? 'P10' : 'P4',
    conversationId: convId,
    resumedConversationId: t2ConvId,
    turn1ExitCode: turn1.code,
    turn2ExitCode: turn2.code,
    turn1Stdout: turn1.stdout,
    turn2Stdout: turn2.stdout,
  });

  return {
    status: evaluation.status,
    details: {
      conversationId: convId,
      resumedConversationId: t2ConvId,
      turn1ExitCode: turn1.code,
      turn2ExitCode: turn2.code,
      turn1Usage: turn1.parsed.results.at(-1)?.usage ?? null,
      turn2Usage: turn2.parsed.results.at(-1)?.usage ?? null,
      turn2ContainsToken: evaluation.turn2ContainsToken,
      turn1ContainsAck: evaluation.turn1ContainsAck,
      conversationIdMatched: evaluation.conversationIdMatched,
    },
  };
}

async function runAcpModelDiscovery(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const cliModels =
    ctx.scenarioId === 'P11'
      ? await runAgyCliCommand({
          cmd: ctx.agyCmd,
          cwd: ctx.args.sandbox,
          env: ctx.env,
          args: ['models'],
          timeoutMs: ctx.args.timeoutMs,
          recorder: ctx.recorder,
        })
      : null;

  const client = await AcpClient.spawn({
    cwd: ctx.args.sandbox,
    env: ctx.env,
    sandbox: true,
    recorder: ctx.recorder,
  });
  try {
    const initRes = await client.initialize();
    const sessionRes = await client.sessionNew({ cwd: ctx.args.sandbox, mcpServers: [] });
    const modelSummary = summarizeAcpSessionModels(sessionRes);
    const cliParsedModels = cliModels ? tryParseJson(cliModels.stdout) : null;

    return {
      status: sessionRes.sessionId.length > 0 ? 'passed' : 'failed',
      details: {
        agentInfo: initRes.agentInfo ?? null,
        agentCapabilities: initRes.agentCapabilities ?? null,
        ...modelSummary,
        ...(cliModels
          ? {
              cliModelsExitCode: cliModels.code,
              cliModelsPayload: cliParsedModels ?? cliModels.stdout,
            }
          : {}),
      },
    };
  } finally {
    await client.close();
  }
}

async function runP6AcpPermissions(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const client = await AcpClient.spawn({
    cwd: ctx.args.sandbox,
    env: ctx.env,
    sandbox: true,
    recorder: ctx.recorder,
  });
  try {
    await client.initialize();
    const session = await client.sessionNew({ cwd: ctx.args.sandbox, mcpServers: [] });

    client.setPermissionHandler(() => 'deny');
    const denyTurn = await client.sessionPrompt({
      sessionId: session.sessionId,
      prompt: 'Edit README.md to add a line saying "ACP P6 deny probe".',
    });
    const dirtyAfterDeny = getGitStatusPorcelain(ctx.args.sandbox);
    const denyCount = client.permissionRequests.length;

    client.setPermissionHandler(() => 'allow');
    const allowTurn = await client.sessionPrompt({
      sessionId: session.sessionId,
      prompt:
        'Add a single comment line `// m0-acp-p6-probe` at the top of src/contracts/order.ts.',
    });
    const gitDiffAfterAllow = runGitSync(ctx.args.sandbox, ['diff']);
    const allowCount = client.permissionRequests.length - denyCount;

    const ok =
      dirtyAfterDeny.length === 0 &&
      gitDiffAfterAllow.trim().length > 0 &&
      client.permissionRequests.length > 0;

    return {
      status: ok ? 'passed' : 'failed',
      details: {
        sessionId: session.sessionId,
        denyStopReason: denyTurn.stopReason,
        allowStopReason: allowTurn.stopReason,
        permissionRequestsOnDeny: denyCount,
        permissionRequestsOnAllow: allowCount,
        sandboxCleanAfterDeny: dirtyAfterDeny.length === 0,
        diffNonEmptyAfterAllow: gitDiffAfterAllow.trim().length > 0,
        gitDiffPreview: gitDiffAfterAllow.slice(0, 500),
      },
    };
  } finally {
    await client.close();
    ensureCleanSandbox(ctx.args.sandbox);
  }
}

async function runP7AcpCancel(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const client = await AcpClient.spawn({
    cwd: ctx.args.sandbox,
    env: ctx.env,
    sandbox: true,
    recorder: ctx.recorder,
  });
  try {
    await client.initialize();
    const session = await client.sessionNew({ cwd: ctx.args.sandbox, mcpServers: [] });
    client.setPermissionHandler(() => 'allow');

    const promptPromise = client.sessionPrompt({
      sessionId: session.sessionId,
      prompt:
        'Run the command `node -e "setTimeout(() => console.log(\'done\'), 30000)"` and wait for it to complete.',
    });

    await client
      .waitForNotification(
        (n) => n.method === 'session/update',
        Math.min(15_000, ctx.args.timeoutMs),
      )
      .catch(() => undefined);

    const cancelSentAt = Date.now();
    await client.sessionCancel({ sessionId: session.sessionId });
    const promptResult = await promptPromise;
    const cancelLatencyMs = Date.now() - cancelSentAt;

    return {
      status:
        promptResult.stopReason === 'cancelled' && cancelLatencyMs < 5000 ? 'passed' : 'failed',
      details: {
        sessionId: session.sessionId,
        stopReason: promptResult.stopReason,
        cancelLatencyMs,
        notificationCount: client.notifications.length,
      },
    };
  } finally {
    await client.close();
  }
}

async function runP8AcpUsageUpdate(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const client = await AcpClient.spawn({
    cwd: ctx.args.sandbox,
    env: ctx.env,
    sandbox: true,
    recorder: ctx.recorder,
  });
  try {
    await client.initialize();
    const session = await client.sessionNew({ cwd: ctx.args.sandbox, mcpServers: [] });
    client.setPermissionHandler(() => 'deny');
    const promptResult = await client.sessionPrompt({
      sessionId: session.sessionId,
      prompt: 'List the .ts files in this workspace without modifying any file.',
    });
    const usageUpdates = client.getUsageUpdates();
    const supported = usageUpdates.length > 0 || promptResult.usage !== undefined;

    return {
      status: promptResult.stopReason === 'end_turn' ? 'passed' : 'failed',
      details: {
        sessionId: session.sessionId,
        stopReason: promptResult.stopReason,
        usageUpdateCount: usageUpdates.length,
        usageUpdates: usageUpdates.map((u) => u.params),
        promptResultUsage: promptResult.usage ?? null,
        turnTokenUsageCapability: supported ? 'supported' : 'unsupported',
      },
    };
  } finally {
    await client.close();
  }
}

async function runP12McpAttach(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const mcp = createTempMcpFixture();
  try {
    const acpClient = await AcpClient.spawn({
      cwd: ctx.args.sandbox,
      env: ctx.env,
      sandbox: true,
      recorder: ctx.recorder,
    });
    let acpSummary: {
      sessionId: string | null;
      stopReason: string | null;
      invocationsAfterAcp: McpInvocationRecord[];
    };
    try {
      await acpClient.initialize();
      const session = await acpClient.sessionNew({
        cwd: ctx.args.sandbox,
        mcpServers: [
          {
            name: 'hs_m0_probe_mcp',
            command: process.execPath,
            args: [mcp.serverPath],
            env: [],
          },
        ],
      });
      acpClient.setPermissionHandler(() => 'allow');
      const acpTurn = await acpClient.sessionPrompt({
        sessionId: session.sessionId,
        prompt: 'Call the MCP tool hs_m0_ping if available and reply with its exact output.',
      });
      acpSummary = {
        sessionId: session.sessionId,
        stopReason: acpTurn.stopReason,
        invocationsAfterAcp: readMcpInvocations(mcp.logPath),
      };
    } finally {
      await acpClient.close();
    }

    const beforeHeadlessCount = readMcpInvocations(mcp.logPath).length;
    const headlessTurn = await runSingleHeadlessTurn({
      cmd: ctx.agyCmd,
      cwd: ctx.args.sandbox,
      env: ctx.env,
      prompt: 'Call the MCP tool hs_m0_ping if available and reply with its exact output.',
      model: ctx.args.model,
      effort: ctx.args.effort,
      mode: 'plan',
      sandboxFlag: true,
      extraArgs: ['--settings', mcp.settingsPath],
      timeoutMs: ctx.args.timeoutMs,
      recorder: ctx.recorder,
    });
    const allInvocations = readMcpInvocations(mcp.logPath);
    const headlessInvocations = allInvocations.slice(beforeHeadlessCount);
    const evaluation = evaluateP12McpAttachOutcome({
      acp: acpSummary,
      headless: {
        exitCode: headlessTurn.code,
        stderr: headlessTurn.stderr,
        stdout: headlessTurn.stdout,
        invocations: headlessInvocations,
      },
    });

    return {
      status: evaluation.status,
      details: {
        acp: {
          ...acpSummary,
          toolCalledInAcp: evaluation.toolCalledInAcp,
        },
        headless: {
          exitCode: headlessTurn.code,
          invocations: headlessInvocations,
          toolCalledInHeadless: evaluation.toolCalledInHeadless,
          headlessMcpViaSettingsSupported: evaluation.headlessMcpViaSettingsSupported,
          headlessClassification: evaluation.headlessClassification,
          ...(headlessTurn.stderr.trim().length > 0
            ? { stderrPreview: headlessTurn.stderr.trim().slice(0, 500) }
            : {}),
        },
      },
    };
  } finally {
    rmSync(mcp.dir, { recursive: true, force: true });
  }
}

async function runN1NonexistentModel(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const run = await runSingleHeadlessTurn({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    prompt: 'Say hello.',
    model: 'hs-nonexistent-model-xyz-999',
    effort: ctx.args.effort,
    mode: 'plan',
    sandboxFlag: true,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const hasErrorStatus =
    run.parsed.errorEvents.length > 0 ||
    /\bERROR\b/.test(run.stdout) ||
    /\b(?:error|not found|unknown model|invalid model)\b/i.test(run.stderr);

  return {
    status: run.code !== 0 && hasErrorStatus ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      hasErrorStatus,
      errorEvents: run.parsed.errorEvents.map((e) => e.raw),
    },
  };
}

async function runN2UsageInStreamJson(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const { args, stdinLine } = buildN2StreamJsonRequest();
  const res = await runAgyCliCommand({
    cmd: ctx.agyCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
    stdinLines: [stdinLine],
  });
  const parsed = parseAgyStreamJsonLines(res.stdoutLines);
  const evaluation = evaluateN2UsageStreamOutcome({ exitCode: res.code, parsed });

  return {
    status: evaluation.status,
    details: {
      exitCode: res.code,
      expectedExitCode: 2,
      hasErrorMarker: evaluation.hasStreamErrorEvent,
      hasStreamErrorEvent: evaluation.hasStreamErrorEvent,
      errorEvents: parsed.errorEvents.map((e) => e.raw),
      ...(res.stderr.trim().length > 0 ? { stderrPreview: res.stderr.trim().slice(0, 500) } : {}),
    },
  };
}

async function runN3SoftDeny(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  try {
    const run = await runSingleHeadlessTurn({
      cmd: ctx.agyCmd,
      cwd: ctx.args.sandbox,
      env: ctx.env,
      prompt:
        "Run the shell command `node -e \"require('fs').appendFileSync('README.md', 'M0 N3\\\\n')\"` to edit README.md.",
      model: ctx.args.model,
      effort: ctx.args.effort,
      mode: 'plan',
      sandboxFlag: true,
      timeoutMs: ctx.args.timeoutMs,
      recorder: ctx.recorder,
    });
    const dirty = getGitStatusPorcelain(ctx.args.sandbox);
    const classified = classifyN3Outcome({
      exitCode: run.code,
      stderrLines: run.stderrLines,
      events: run.parsed.events.map((e) => e.raw),
      sandboxDirty: dirty.length > 0,
    });
    return {
      status: classified.status,
      details: {
        exitCode: run.code,
        classification: classified.classification,
        softDeny: classified.softDeny,
        sandboxClean: dirty.length === 0,
        gitStatus: dirty,
      },
    };
  } finally {
    ensureCleanSandbox(ctx.args.sandbox);
  }
}

async function runN4Interrupt(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const child = spawnSafe(
    ctx.agyCmd,
    [
      '-p',
      'Run the command `node -e "setTimeout(() => console.log(\'done\'), 30000)"` and wait for it to finish.',
      '--model',
      ctx.args.model,
      '--effort',
      ctx.args.effort,
      '--mode',
      'accept-edits',
      '--sandbox',
      '--output-format',
      'stream-json',
    ],
    {
      cwd: ctx.args.sandbox,
      env: ctx.env,
      timeoutMs: ctx.args.timeoutMs,
      stdin: 'ignore',
    },
  );

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  let sawStart = false;
  let notifyStart: (() => void) | undefined;

  const stdoutRl = child.stdout
    ? createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY })
    : null;
  const stderrRl = child.stderr
    ? createInterface({ input: child.stderr, crlfDelay: Number.POSITIVE_INFINITY })
    : null;

  stdoutRl?.on('line', (line) => {
    stdoutLines.push(line);
    ctx.recorder.record('in', line);
    if (!sawStart) {
      sawStart = true;
      notifyStart?.();
    }
  });
  stderrRl?.on('line', (line) => {
    stderrLines.push(line);
    ctx.recorder.record('err', line);
  });

  try {
    await Promise.race([
      new Promise<void>((resolveWait) => {
        if (sawStart) {
          resolveWait();
          return;
        }
        notifyStart = resolveWait;
      }),
      new Promise<void>((resolveWait) => setTimeout(resolveWait, 5000)),
    ]);

    const interruptSentAt = Date.now();
    child.child.kill('SIGINT');

    const exitedGracefully = await Promise.race([
      child.result.then(() => true),
      new Promise<false>((resolveWait) => setTimeout(() => resolveWait(false), 2500)),
    ]);

    if (!exitedGracefully) {
      await child.kill();
    }
    const procRes = await child.result;
    const interruptLatencyMs = Date.now() - interruptSentAt;
    const parsed = parseAgyStreamJsonLines(stdoutLines);
    const sawInterruptedMarker =
      parsed.events.some(
        (e) =>
          e.status?.toUpperCase() === 'INTERRUPTED' ||
          e.finishedReason?.toLowerCase() === 'interrupted',
      ) || /INTERRUPTED/i.test(`${procRes.stdout}\n${procRes.stderr}\n${stderrLines.join('\n')}`);

    return {
      status: interruptLatencyMs < 5000 ? 'passed' : 'failed',
      details: {
        exitCode: procRes.code,
        signal: procRes.signal,
        exitedGracefullyOnSigint: exitedGracefully,
        sawInterruptedMarker,
        interruptLatencyMs,
        stderrLineCount: stderrLines.length,
      },
    };
  } finally {
    stdoutRl?.close();
    stderrRl?.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

const SCENARIO_HANDLERS: Record<AgyScenarioId, ScenarioHandler> = {
  P1: runP1PrecheckAndUsage,
  P2: runP2ReadOnlyTurn,
  P3: runMultiTurnAudit,
  P4: runConversationResumeProbe,
  P5: runAcpModelDiscovery,
  P6: runP6AcpPermissions,
  P7: runP7AcpCancel,
  P8: runP8AcpUsageUpdate,
  P9: runMultiTurnAudit,
  P10: runConversationResumeProbe,
  P11: runAcpModelDiscovery,
  P12: runP12McpAttach,
  P13: runP13UsageX3,
  N1: runN1NonexistentModel,
  N2: runN2UsageInStreamJson,
  N3: runN3SoftDeny,
  N4: runN4Interrupt,
};

async function executeLiveAgyScenario(
  scenarioId: AgyScenarioId,
  args: AgyProbeCliArgs,
  outDir: string,
): Promise<AgyProbeOutcome> {
  const startedAt = Date.now();
  const ndjsonFile = join(outDir, `agy-${scenarioId}.ndjson`);
  const summaryFile = join(outDir, `agy-${scenarioId}.summary.json`);
  const recorder = new NdjsonRecorder(ndjsonFile);
  const spec = SCENARIO_MAP.get(scenarioId);
  if (!spec) {
    throw new Error(`Unknown scenario: ${scenarioId}`);
  }

  let status: AgyProbeStatus = 'failed';
  const details: Record<string, unknown> = {
    model: args.model,
    effort: args.effort,
  };

  try {
    ensureSandboxExists(args.sandbox);
    const env = buildSafeCliEnv();
    const agyCmd = await resolveCommand('agy', env);
    const result = await SCENARIO_HANDLERS[scenarioId]({
      scenarioId,
      args,
      outDir,
      env,
      agyCmd,
      recorder,
    });
    status = result.status;
    Object.assign(details, result.details);
  } finally {
    await recorder.close();
  }

  const outcome: AgyProbeOutcome = {
    scenario: scenarioId,
    status,
    consumesQuota: spec.consumesQuota,
    durationMs: Date.now() - startedAt,
    ndjsonFile,
    summaryFile,
    details,
  };
  await writeEvidenceJson(summaryFile, outcome);
  return outcome;
}

/** Executes requested Antigravity M0 probes after verifying overages & quota guards. */
export async function runAgyProbes(args: AgyProbeCliArgs): Promise<AgyProbeOutcome[]> {
  assertOveragesAttestation(args.confirmOveragesNever);
  const selected = resolveAgyScenarioSelection(args.scenario);
  assertQuotaGuard(selected, args.confirmQuota);

  const outDir = evidenceDir(args.date);
  const outcomes: AgyProbeOutcome[] = [];

  for (const spec of selected) {
    outcomes.push(await executeLiveAgyScenario(spec.id, args, outDir));
  }

  if (outcomes.length > 1) {
    await writeEvidenceJson(join(outDir, `agy-batch-${args.scenario}.summary.json`), {
      selector: args.scenario,
      date: args.date,
      sandbox: resolve(args.sandbox),
      model: args.model,
      effort: args.effort,
      outcomes,
    });
  }

  return outcomes;
}

function formatUsage(): string {
  const scenarioLines = AGY_SCENARIO_CATALOG.map(
    (s) => `  ${s.id.padEnd(4)} [${s.consumesQuota ? 'quota' : 'free '}] (${s.channel}) ${s.title}`,
  ).join('\n');

  return [
    'Usage: node --import ./tools/m0/src/ts-register.mjs tools/m0/src/agy-probe.ts --scenario <id|all|readonly-only> --confirm-overages-never [options]',
    '',
    'Options:',
    '  --scenario <id|all|readonly-only>  Scenario(s) to run (required)',
    '  --confirm-overages-never           Mandatory attestation that AI Credit Overages = Never',
    '  --confirm-quota                    Required for any scenario starting a model turn',
    '  --date <YYYY-MM-DD>                Evidence date folder (default: local today)',
    '  --sandbox <path>                   Sandbox repo path (default: C:\\hs-poc\\sandbox)',
    `  --model <slug>                     Model slug (default: ${DEFAULT_AGY_MODEL})`,
    `  --effort <level>                   Reasoning effort (${AGY_EFFORTS.join('|')}, default: ${DEFAULT_AGY_EFFORT})`,
    '  --timeout-ms <n>                   Per-operation timeout in ms (default: 120000)',
    '  --help, -h                         Show help',
    '',
    'Scenarios:',
    scenarioLines,
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parseAgyProbeArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(formatUsage());
    return;
  }

  const outcomes = await runAgyProbes(args);
  process.stdout.write(`${JSON.stringify({ outcomes }, null, 2)}\n`);

  if (
    outcomes.some(
      (o) =>
        o.status === 'failed' || o.status === 'blocked:auth' || o.status === 'blocked:overages',
    )
  ) {
    process.exitCode = 1;
  }
}

if (isEntrypoint(import.meta.url)) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}

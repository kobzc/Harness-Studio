import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import {
  CommandNotFoundError,
  NdjsonRecorder,
  type ResolvedCommand,
  resolveCommand,
  spawnSafe,
} from '@hs/core';
import {
  type BuildSafeCliEnvOptions,
  buildSafeCliEnv,
  evidenceDir,
  isEntrypoint,
  SANDBOX_DIR,
  writeEvidenceJson,
} from './common.js';

export type ClaudeScenarioId =
  | 'C-P0'
  | 'C-P1'
  | 'C-P2'
  | 'C-P3'
  | 'C-P4'
  | 'C-P5'
  | 'C-P6'
  | 'C-P7'
  | 'C-P8'
  | 'C-N1'
  | 'C-N2';

export type ClaudeScenarioSelector = ClaudeScenarioId | 'all' | 'readonly-only';

export const DEFAULT_CLAUDE_MODEL = 'haiku';

export const CLAUDE_STEP2_FLAGS = [
  '--restricted',
  '--output-format',
  '--input-format',
  '--verbose',
  '--permission-mode',
  '--tools',
  '--disallowedTools',
  '--model',
  '--effort',
  '--resume',
  '--permission-prompt-tool',
  '--mcp-config',
  '--settings',
  '--append-system-prompt',
] as const;

export type ClaudeStep2Flag = (typeof CLAUDE_STEP2_FLAGS)[number];

export interface ClaudeScenarioSpec {
  id: ClaudeScenarioId;
  title: string;
  consumesQuota: boolean;
  description: string;
}

export const CLAUDE_SCENARIO_CATALOG: readonly ClaudeScenarioSpec[] = [
  {
    id: 'C-P0',
    title: 'claude --version and --help flag matrix',
    consumesQuota: false,
    description:
      'Captures claude --version and --help, verifying all 14 Step 2 flags and restrictedFlag support.',
  },
  {
    id: 'C-P1',
    title: 'read-only single turn (stream-json)',
    consumesQuota: true,
    description:
      'Runs armored read-only turn capturing system/init, result.usage, modelUsage, and total_cost_usd.',
  },
  {
    id: 'C-P2',
    title: 'multi-turn via --input-format stream-json',
    consumesQuota: true,
    description:
      'Sends 2 sequential messages over stream-json stdin and checks whether result.usage is per-turn or cumulative.',
  },
  {
    id: 'C-P3',
    title: '--resume <session_id> + 1 turn',
    consumesQuota: true,
    description:
      'Resumes an existing session by session_id and audits token usage arithmetic after resumption.',
  },
  {
    id: 'C-P4',
    title: 'interrupt via control request or kill (< 5 s)',
    consumesQuota: true,
    description:
      'Sends stream-json interrupt control_request (with kill fallback) and verifies final status under 5s.',
  },
  {
    id: 'C-P5',
    title: 'rate_limit_event stream observation',
    consumesQuota: true,
    description:
      'Inspects rate_limit_event payloads in stream-json for five_hour, seven_day, and overageEnabled fields.',
  },
  {
    id: 'C-P6',
    title: '-p "/usage" JSON & stream-json check',
    consumesQuota: true,
    description:
      'Probes -p "/usage" in json and stream-json --verbose formats for zero-turn response and SDKUsageReport.',
  },
  {
    id: 'C-P7',
    title: 'sandbox .claude/settings.json statusLine collector',
    consumesQuota: true,
    description:
      'Configures statusLine collector ONLY inside sandbox .claude/settings.json and inspects inbox NDJSON.',
  },
  {
    id: 'C-P8',
    title: '--permission-prompt-tool MCP deny verification',
    consumesQuota: true,
    description:
      'Routes permission prompt to mcp__hs__permission_prompt stub which denies edit, verifying sandbox stays untouched.',
  },
  {
    id: 'C-N1',
    title: 'isolated empty CLAUDE_CONFIG_DIR -> blocked:auth',
    consumesQuota: false,
    description:
      'Runs with empty CLAUDE_CONFIG_DIR and sanitized env verifying typed auth failure without API fallback.',
  },
  {
    id: 'C-N2',
    title: 'nonexistent --model typed error (no silent fallback)',
    consumesQuota: true,
    description:
      'Runs with nonexistent model slug verifying typed model error and absence of silent fallback.',
  },
];

const SCENARIO_MAP = new Map<ClaudeScenarioId, ClaudeScenarioSpec>(
  CLAUDE_SCENARIO_CATALOG.map((spec) => [spec.id, spec]),
);

/** Thrown before any quota-consuming Claude run when `--confirm-usage-credits-off` is missing. */
export class UsageCreditsAttestationError extends Error {
  constructor() {
    super(
      'Refusing to execute live Claude turns without --confirm-usage-credits-off. Verify in claude.ai that usage credits / extra usage is disabled before running.',
    );
    this.name = 'UsageCreditsAttestationError';
  }
}

/** Thrown when a quota-consuming Claude scenario is requested without `--confirm-quota`. */
export class QuotaConfirmationError extends Error {
  readonly scenarios: readonly ClaudeScenarioId[];

  constructor(scenarios: readonly ClaudeScenarioId[]) {
    super(
      `Refusing to execute quota-consuming scenarios [${scenarios.join(', ')}] without --confirm-quota. Re-run with --confirm-quota to authorize Claude turns.`,
    );
    this.name = 'QuotaConfirmationError';
    this.scenarios = scenarios;
  }
}

/** Thrown when `--model` selects any forbidden `fable` model variant in M0. */
export class FableModelForbiddenError extends Error {
  readonly model: string;

  constructor(model: string) {
    super(
      `Refusing forbidden model "${model}": Fable models are disallowed in M0 and on Claude Pro. Use "haiku".`,
    );
    this.name = 'FableModelForbiddenError';
    this.model = model;
  }
}

export type ClaudeProbeStatus = 'passed' | 'failed' | 'blocked:auth' | 'pending_user_action';

export interface ClaudeProbeOutcome {
  scenario: ClaudeScenarioId;
  status: ClaudeProbeStatus;
  consumesQuota: boolean;
  durationMs: number;
  ndjsonFile: string;
  summaryFile: string;
  details: Record<string, unknown>;
}

export interface ClaudeProbeCliArgs {
  scenario: ClaudeScenarioSelector;
  confirmUsageCreditsOff: boolean;
  confirmQuota: boolean;
  date: string;
  sandbox: string;
  model: string;
  effort?: string;
  timeoutMs: number;
  collectInbox: boolean;
  inboxDir?: string;
  help: boolean;
}

export interface ClaudeHelpFlagMatrix {
  restrictedFlag: 'supported' | 'unsupported';
  presentFlags: ClaudeStep2Flag[];
  missingFlags: ClaudeStep2Flag[];
  flags: Record<ClaudeStep2Flag, boolean>;
  strictMcpConfigSupported: boolean;
  permissionPromptsSupported: boolean;
}

export interface BuildReadOnlyArgsOptions {
  prompt?: string;
  model?: string;
  effort?: string;
  restrictedFlag: 'supported' | 'unsupported';
  toolsSupported?: boolean;
  outputFormat?: 'stream-json' | 'json' | 'text';
  inputFormat?: 'stream-json' | 'text';
  verbose?: boolean;
  resumeSessionId?: string;
  settingsPath?: string;
  mcpConfigPath?: string;
  strictMcpConfig?: boolean;
  appendSystemPrompt?: string;
  extraArgs?: readonly string[];
}

export interface NormalizedClaudeUsage {
  inputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  outputTokens: number;
  totalInputTokens: number;
}

export interface ModelUsageEntry {
  model: string;
  isSubagent: boolean;
  usage: NormalizedClaudeUsage;
  costUsd: number | null;
}

export interface ParsedClaudeSystemInit {
  sessionId?: string;
  model?: string;
  permissionMode?: string;
  tools: string[];
  raw: Record<string, unknown>;
}

export interface ParsedClaudeResult {
  subtype?: string;
  isError: boolean;
  sessionId?: string;
  numTurns: number | null;
  totalCostUsd: number | null;
  usage: NormalizedClaudeUsage | null;
  modelUsageBreakdown: ModelUsageEntry[];
  usageReport: Record<string, unknown> | null;
  resultText?: string;
  raw: Record<string, unknown>;
}

export interface ParsedClaudeStreamEvent {
  type: string;
  subtype?: string;
  sessionId?: string;
  raw: Record<string, unknown>;
}

export interface ParsedClaudeStreamSummary {
  events: ParsedClaudeStreamEvent[];
  systemInitEvents: ParsedClaudeSystemInit[];
  rateLimitEvents: Record<string, unknown>[];
  results: ParsedClaudeResult[];
  errorEvents: Record<string, unknown>[];
  sessionIds: string[];
  malformedLines: string[];
}

export interface ClaudeRateLimitSnapshot {
  count: number;
  fiveHour: Record<string, unknown> | null;
  sevenDay: Record<string, unknown> | null;
  overageEnabled: boolean | null;
  rawEvents: Record<string, unknown>[];
}

export interface StatuslineInboxReport {
  inboxDir: string;
  fileCount: number;
  entryCount: number;
  files: string[];
  hasFiveHour: boolean;
  hasSevenDay: boolean;
  hasPromptCache: boolean;
  latestEntry: Record<string, unknown> | null;
}

export interface RunClaudeProbesOptions {
  evidenceDirOverride?: string;
  claudeCommandOverride?: ResolvedCommand;
  helpMatrixOverride?: ClaudeHelpFlagMatrix;
}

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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasFlagToken(helpText: string, flag: string): boolean {
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9-])${escapeRegExp(flag)}(?=$|[^A-Za-z0-9-])`, 'm');
  return pattern.test(helpText);
}

/** Enforces the M0 Fable model guard so no `fable` variant can be invoked. */
export function assertModelAllowed(model: string): void {
  if (/fable/i.test(model)) {
    throw new FableModelForbiddenError(model);
  }
}

/** Enforces mandatory `--confirm-usage-credits-off` attestation before live turns. */
export function assertUsageCreditsAttestation(confirmUsageCreditsOff: boolean): void {
  if (!confirmUsageCreditsOff) {
    throw new UsageCreditsAttestationError();
  }
}

/** Enforces `--confirm-quota` whenever selected scenarios consume Claude quota or start turns. */
export function assertQuotaGuard(
  selected: readonly ClaudeScenarioSpec[],
  confirmQuota: boolean,
): void {
  const quotaScenarios = selected.filter((s) => s.consumesQuota).map((s) => s.id);
  if (quotaScenarios.length > 0 && !confirmQuota) {
    throw new QuotaConfirmationError(quotaScenarios);
  }
}

function normalizeScenarioSelector(raw: string): ClaudeScenarioSelector {
  const lower = raw.trim().toLowerCase();
  if (lower === 'all' || lower === 'readonly-only') {
    return lower;
  }
  const upper = raw.trim().toUpperCase() as ClaudeScenarioId;
  if (SCENARIO_MAP.has(upper)) {
    return upper;
  }
  const valid = [...CLAUDE_SCENARIO_CATALOG.map((s) => s.id), 'all', 'readonly-only'].join(', ');
  throw new Error(`Unknown scenario "${raw}". Expected one of: ${valid}`);
}

/** Parses and validates CLI flags for `claude-probe.ts`. */
export function parseClaudeProbeArgs(argv: readonly string[]): ClaudeProbeCliArgs {
  let scenarioRaw: string | undefined;
  let confirmUsageCreditsOff = false;
  let confirmQuota = false;
  let dateRaw: string | undefined;
  let sandbox = SANDBOX_DIR;
  let model = DEFAULT_CLAUDE_MODEL;
  let effort: string | undefined;
  let timeoutMs = 120_000;
  let collectInbox = false;
  let inboxDir: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--confirm-usage-credits-off') {
      confirmUsageCreditsOff = true;
      continue;
    }
    if (token === '--confirm-quota') {
      confirmQuota = true;
      continue;
    }
    if (token === '--collect-inbox') {
      collectInbox = true;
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
      assertModelAllowed(model);
      continue;
    }
    if (token === '--effort') {
      effort = readFlagValue('--effort');
      continue;
    }
    if (token === '--inbox-dir') {
      inboxDir = readFlagValue('--inbox-dir');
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
      confirmUsageCreditsOff,
      confirmQuota,
      date: resolvedDate,
      sandbox,
      model,
      effort,
      timeoutMs,
      collectInbox,
      inboxDir,
      help: true,
    };
  }

  if (!scenarioRaw) {
    throw new Error('Missing required flag --scenario <C-P0..C-P8|C-N1..C-N2|all|readonly-only>');
  }

  return {
    scenario: normalizeScenarioSelector(scenarioRaw),
    confirmUsageCreditsOff,
    confirmQuota,
    date: resolvedDate,
    sandbox,
    model,
    effort,
    timeoutMs,
    collectInbox,
    inboxDir,
    help: false,
  };
}

/** Resolves a CLI selector (`C-P0`..`C-N2`, `readonly-only`, `all`) into ordered specs. */
export function resolveClaudeScenarioSelection(
  selector: ClaudeScenarioSelector,
): ClaudeScenarioSpec[] {
  if (selector === 'all') {
    return [...CLAUDE_SCENARIO_CATALOG];
  }
  if (selector === 'readonly-only') {
    return CLAUDE_SCENARIO_CATALOG.filter((spec) => !spec.consumesQuota);
  }
  const spec = SCENARIO_MAP.get(selector);
  if (!spec) {
    throw new Error(`Scenario not found: ${selector}`);
  }
  return [spec];
}

/** Parses `claude --help` output against all 14 Step 2 flags and detects `--restricted` support. */
export function parseClaudeHelpFlags(helpText: string): ClaudeHelpFlagMatrix {
  const flags = {} as Record<ClaudeStep2Flag, boolean>;
  const presentFlags: ClaudeStep2Flag[] = [];
  const missingFlags: ClaudeStep2Flag[] = [];

  for (const flag of CLAUDE_STEP2_FLAGS) {
    const present = hasFlagToken(helpText, flag);
    flags[flag] = present;
    if (present) {
      presentFlags.push(flag);
    } else {
      missingFlags.push(flag);
    }
  }

  return {
    restrictedFlag: flags['--restricted'] ? 'supported' : 'unsupported',
    presentFlags,
    missingFlags,
    flags,
    strictMcpConfigSupported: hasFlagToken(helpText, '--strict-mcp-config'),
    permissionPromptsSupported: hasFlagToken(helpText, '--permission-prompts'),
  };
}

/**
 * Builds armored read-only Claude Code CLI arguments.
 * Uses `--restricted --permission-mode plan --tools "Read,Grep,Glob"` when `restrictedFlag === 'supported'`,
 * and cleanly falls back when `--restricted` or `--tools` is unsupported.
 */
export function buildReadOnlyArgs(opts: BuildReadOnlyArgsOptions): string[] {
  const model = opts.model ?? DEFAULT_CLAUDE_MODEL;
  assertModelAllowed(model);

  const outputFormat = opts.outputFormat ?? 'stream-json';
  const verbose = opts.verbose ?? outputFormat === 'stream-json';
  const args: string[] = [];

  if (opts.prompt !== undefined) {
    args.push('-p', opts.prompt);
  } else {
    args.push('-p');
  }

  args.push('--output-format', outputFormat);
  if (verbose) {
    args.push('--verbose');
  }
  if (opts.inputFormat) {
    args.push('--input-format', opts.inputFormat);
  }
  if (opts.restrictedFlag === 'supported') {
    args.push('--restricted');
  }

  args.push('--permission-mode', 'plan');

  if (opts.toolsSupported !== false) {
    args.push('--tools', 'Read,Grep,Glob');
  } else {
    args.push('--disallowedTools', 'Edit,Write,Bash,NotebookEdit,WebFetch');
  }

  args.push('--model', model);

  if (opts.effort) {
    args.push('--effort', opts.effort);
  }
  if (opts.resumeSessionId) {
    args.push('--resume', opts.resumeSessionId);
  }
  if (opts.settingsPath) {
    args.push('--settings', opts.settingsPath);
  }
  if (opts.mcpConfigPath) {
    args.push('--mcp-config', opts.mcpConfigPath);
  }
  if (opts.strictMcpConfig) {
    args.push('--strict-mcp-config');
  }
  if (opts.appendSystemPrompt) {
    args.push('--append-system-prompt', opts.appendSystemPrompt);
  }
  if (opts.extraArgs) {
    args.push(...opts.extraArgs);
  }

  return args;
}

/** Builds sanitized child env for Claude Code (strips API keys, auth tokens, Bedrock/Vertex, base URL). */
export function buildClaudeChildEnv(options: BuildSafeCliEnvOptions = {}): Record<string, string> {
  return buildSafeCliEnv(options);
}

/** Normalizes Claude `usage` or `modelUsage` entry (where `input_tokens` excludes cache). */
export function normalizeClaudeUsage(raw: unknown): NormalizedClaudeUsage | null {
  if (!isRecord(raw)) {
    return null;
  }
  const inputTokens = readFiniteNumber(raw, ['input_tokens', 'inputTokens']);
  const cacheReadInputTokens =
    readFiniteNumber(raw, ['cache_read_input_tokens', 'cacheReadInputTokens']) ?? 0;
  const cacheCreationInputTokens =
    readFiniteNumber(raw, ['cache_creation_input_tokens', 'cacheCreationInputTokens']) ?? 0;
  const outputTokens = readFiniteNumber(raw, ['output_tokens', 'outputTokens']);

  if (inputTokens === null && outputTokens === null) {
    return null;
  }

  const resolvedInput = inputTokens ?? 0;
  const resolvedOutput = outputTokens ?? 0;

  return {
    inputTokens: resolvedInput,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    outputTokens: resolvedOutput,
    totalInputTokens: resolvedInput + cacheReadInputTokens + cacheCreationInputTokens,
  };
}

function parseModelUsageBreakdown(
  rawModelUsage: unknown,
  initModel: string | undefined,
): ModelUsageEntry[] {
  if (!isRecord(rawModelUsage)) {
    return [];
  }
  const entries: ModelUsageEntry[] = [];
  for (const [model, value] of Object.entries(rawModelUsage)) {
    const usage = normalizeClaudeUsage(value);
    if (!usage) {
      continue;
    }
    const costUsd = isRecord(value) ? readFiniteNumber(value, ['costUSD', 'cost_usd']) : null;
    entries.push({
      model,
      isSubagent: initModel !== undefined && model !== initModel,
      usage,
      costUsd,
    });
  }
  return entries;
}

/** Parses `claude -p --output-format stream-json --verbose` NDJSON lines. */
export function parseClaudeStreamJsonLines(lines: readonly string[]): ParsedClaudeStreamSummary {
  const events: ParsedClaudeStreamEvent[] = [];
  const systemInitEvents: ParsedClaudeSystemInit[] = [];
  const rateLimitEvents: Record<string, unknown>[] = [];
  const results: ParsedClaudeResult[] = [];
  const errorEvents: Record<string, unknown>[] = [];
  const sessionIds: string[] = [];
  const seenSessions = new Set<string>();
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

    const type = readStringField(parsed, ['type']) ?? 'unknown';
    const subtype = readStringField(parsed, ['subtype']);
    const sessionId = readStringField(parsed, ['session_id', 'sessionId']);
    if (sessionId && !seenSessions.has(sessionId)) {
      seenSessions.add(sessionId);
      sessionIds.push(sessionId);
    }

    events.push({ type, subtype, sessionId, raw: parsed });

    if (type === 'system' && subtype === 'init') {
      const tools = Array.isArray(parsed.tools)
        ? parsed.tools.filter((tool): tool is string => typeof tool === 'string')
        : [];
      systemInitEvents.push({
        sessionId,
        model: readStringField(parsed, ['model']),
        permissionMode: readStringField(parsed, ['permissionMode', 'permission_mode']),
        tools,
        raw: parsed,
      });
    } else if (type === 'rate_limit_event') {
      rateLimitEvents.push(parsed);
    } else if (type === 'result') {
      const initModel = systemInitEvents[0]?.model;
      const isError = parsed.is_error === true || Boolean(subtype?.startsWith('error'));
      const usageReport = isRecord(parsed.usage_report)
        ? parsed.usage_report
        : isRecord(parsed.usageReport)
          ? parsed.usageReport
          : null;

      results.push({
        subtype,
        isError,
        sessionId,
        numTurns: readFiniteNumber(parsed, ['num_turns', 'numTurns']),
        totalCostUsd: readFiniteNumber(parsed, ['total_cost_usd', 'totalCostUsd']),
        usage: normalizeClaudeUsage(parsed.usage),
        modelUsageBreakdown: parseModelUsageBreakdown(parsed.modelUsage, initModel),
        usageReport,
        resultText: readStringField(parsed, ['result']),
        raw: parsed,
      });

      if (isError) {
        errorEvents.push(parsed);
      }
    } else if (type === 'error' || parsed.is_error === true) {
      errorEvents.push(parsed);
    }
  }

  return {
    events,
    systemInitEvents,
    rateLimitEvents,
    results,
    errorEvents,
    sessionIds,
    malformedLines,
  };
}

/** Extracts `five_hour`, `seven_day`, and `overageEnabled` from Claude `rate_limit_event` items. */
export function extractClaudeRateLimitSnapshot(
  rateLimitEvents: readonly Record<string, unknown>[],
): ClaudeRateLimitSnapshot {
  let fiveHour: Record<string, unknown> | null = null;
  let sevenDay: Record<string, unknown> | null = null;
  let overageEnabled: boolean | null = null;

  for (const event of rateLimitEvents) {
    const info = isRecord(event.rate_limit_info) ? event.rate_limit_info : event;
    if (isRecord(event.five_hour)) {
      fiveHour = event.five_hour;
    } else if (isRecord(info.five_hour)) {
      fiveHour = info.five_hour;
    } else if (info.rateLimitType === 'five_hour') {
      fiveHour = info;
    }

    if (isRecord(event.seven_day)) {
      sevenDay = event.seven_day;
    } else if (isRecord(info.seven_day)) {
      sevenDay = info.seven_day;
    } else if (info.rateLimitType === 'seven_day') {
      sevenDay = info;
    }

    if (typeof event.overageEnabled === 'boolean') {
      overageEnabled = event.overageEnabled;
    } else if (typeof info.overageEnabled === 'boolean') {
      overageEnabled = info.overageEnabled;
    } else if (typeof info.isUsingOverage === 'boolean') {
      overageEnabled = info.isUsingOverage;
    } else if (typeof info.overageStatus === 'string') {
      const normalized = info.overageStatus.toLowerCase();
      if (normalized === 'disabled' || normalized === 'off') {
        overageEnabled = false;
      } else if (normalized === 'enabled' || normalized === 'on') {
        overageEnabled = true;
      }
    }
  }

  return {
    count: rateLimitEvents.length,
    fiveHour,
    sevenDay,
    overageEnabled,
    rawEvents: [...rateLimitEvents],
  };
}

const AUTH_ERROR_PATTERNS: readonly RegExp[] = [
  /\bnot logged in\b/i,
  /\bplease run [`'"]?claude auth login[`'"]?/i,
  /\bauthentication[_\s-]*(?:failed|required|error)\b/i,
  /\bunauthorized\b/i,
  /\blogin required\b/i,
  /\bmissing api key\b/i,
  /\bno credentials\b/i,
  /\boauth\b.*\b(?:expired|missing|required|failed)\b/i,
];

const MODEL_ERROR_PATTERNS: readonly RegExp[] = [
  /\bmodel[_\s-]*not[_\s-]*found\b/i,
  /\bnot_found_error\b/i,
  /\b(?:unknown|invalid|unsupported)\s+model\b/i,
  /\bmodel\b.*\b(?:not found|does not exist|not supported|unavailable|404)\b/i,
  /\bthere's an issue with the selected model\b/i,
];

/** Detects unauthenticated/login errors from Claude Code stdout/stderr/events. */
export function extractClaudeAuthError(
  stdout: string,
  stderr: string,
  events: readonly Record<string, unknown>[],
): boolean {
  const combined = [stdout, stderr, ...events.map((e) => JSON.stringify(e))].join('\n');
  return AUTH_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

/** Detects invalid/nonexistent model errors from Claude Code stdout/stderr/events. */
export function extractClaudeModelError(
  stdout: string,
  stderr: string,
  events: readonly Record<string, unknown>[],
): boolean {
  const combined = [stdout, stderr, ...events.map((e) => JSON.stringify(e))].join('\n');
  return MODEL_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

function isSubPath(parentPath: string, childPath: string): boolean {
  const rel = relative(resolve(parentPath), resolve(childPath));
  return rel.length > 0 && !rel.startsWith('..') && !rel.includes(`:${sep}`) && rel !== '.';
}

/**
 * Ensures C-P7 settings are written ONLY inside the disposable sandbox `.claude/settings.json`
 * and NEVER to `~/.claude/settings.json`.
 */
export function assertSandboxSettingsPath(settingsPath: string, sandboxDir: string): string {
  const resolvedSettings = resolve(settingsPath);
  const resolvedSandbox = resolve(sandboxDir);
  const resolvedHomeClaude = resolve(join(homedir(), '.claude'));

  if (
    resolvedSettings.toLowerCase() === join(resolvedHomeClaude, 'settings.json').toLowerCase() ||
    isSubPath(resolvedHomeClaude, resolvedSettings)
  ) {
    throw new Error(
      `Safety refusal: never modify user global Claude settings (${resolvedSettings}).`,
    );
  }

  const expectedSandboxSettings = resolve(join(resolvedSandbox, '.claude', 'settings.json'));
  const cmp = process.platform === 'win32';
  const matches = cmp
    ? resolvedSettings.toLowerCase() === expectedSandboxSettings.toLowerCase()
    : resolvedSettings === expectedSandboxSettings;

  if (!matches || !isSubPath(resolvedSandbox, resolvedSettings)) {
    throw new Error(
      `Safety refusal: C-P7 settings must target "${expectedSandboxSettings}", got "${resolvedSettings}".`,
    );
  }

  return resolvedSettings;
}

/** Returns the default HarnessStudio statusline inbox directory (`%LOCALAPPDATA%\HarnessStudio\inbox`). */
export function defaultStatuslineInboxDir(): string {
  const localAppData = process.env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local');
  return join(localAppData, 'HarnessStudio', 'inbox');
}

/** Writes C-P7 `statusLine` configuration strictly inside `<sandboxDir>/.claude/settings.json`. */
export function writeSandboxStatuslineSettings(
  sandboxDir: string,
  collectorPath = resolve(import.meta.dirname, '..', 'assets', 'statusline-collector.mjs'),
): string {
  const targetSettings = assertSandboxSettingsPath(
    join(sandboxDir, '.claude', 'settings.json'),
    sandboxDir,
  );
  mkdirSync(resolve(sandboxDir, '.claude'), { recursive: true });

  let existing: Record<string, unknown> = {};
  if (existsSync(targetSettings)) {
    try {
      const parsed = JSON.parse(readFileSync(targetSettings, 'utf8')) as unknown;
      if (isRecord(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = {};
    }
  }

  const nextSettings = {
    ...existing,
    statusLine: {
      type: 'command',
      command: `node "${resolve(collectorPath)}"`,
    },
  };
  writeFileSync(targetSettings, `${JSON.stringify(nextSettings, null, 2)}\n`, 'utf8');
  return targetSettings;
}

/** Reads `statusline-*.ndjson` inbox entries and summarizes `rate_limits` and `prompt_cache`. */
export function collectStatuslineInbox(
  inboxDir = defaultStatuslineInboxDir(),
): StatuslineInboxReport {
  const resolvedInbox = resolve(inboxDir);
  if (!existsSync(resolvedInbox)) {
    return {
      inboxDir: resolvedInbox,
      fileCount: 0,
      entryCount: 0,
      files: [],
      hasFiveHour: false,
      hasSevenDay: false,
      hasPromptCache: false,
      latestEntry: null,
    };
  }

  const files = readdirSync(resolvedInbox)
    .filter((name) => name.startsWith('statusline-') && name.endsWith('.ndjson'))
    .sort();

  let entryCount = 0;
  let hasFiveHour = false;
  let hasSevenDay = false;
  let hasPromptCache = false;
  let latestEntry: Record<string, unknown> | null = null;

  for (const fileName of files) {
    const content = readFileSync(join(resolvedInbox, fileName), 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!isRecord(parsed)) {
          continue;
        }
        entryCount += 1;
        latestEntry = parsed;
        const payload = isRecord(parsed.payload) ? parsed.payload : null;
        if (payload) {
          const rateLimits = isRecord(payload.rate_limits) ? payload.rate_limits : null;
          if (rateLimits && isRecord(rateLimits.five_hour)) {
            hasFiveHour = true;
          }
          if (rateLimits && isRecord(rateLimits.seven_day)) {
            hasSevenDay = true;
          }
          if (
            isRecord(payload.prompt_cache) ||
            isRecord(payload.cache) ||
            JSON.stringify(payload).includes('cache')
          ) {
            hasPromptCache = true;
          }
        }
      } catch {
        // Ignore malformed lines in inbox files.
      }
    }
  }

  return {
    inboxDir: resolvedInbox,
    fileCount: files.length,
    entryCount,
    files,
    hasFiveHour,
    hasSevenDay,
    hasPromptCache,
    latestEntry,
  };
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function ensureCleanSandbox(cwd: string): void {
  if (!existsSync(join(cwd, '.git'))) {
    return;
  }
  runGitSync(cwd, ['checkout', '--', '.']);
  runGitSync(cwd, ['clean', '-fd']);
}

function getGitStatusPorcelain(cwd: string): string {
  if (!existsSync(join(cwd, '.git'))) {
    return '';
  }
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

async function resolveClaudeCommand(env: Record<string, string>): Promise<ResolvedCommand> {
  try {
    return await resolveCommand('claude', env);
  } catch (err) {
    if (!(err instanceof CommandNotFoundError) || process.platform !== 'win32') {
      throw err;
    }
    const localAppData = env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
    const userProfile = env.USERPROFILE ?? homedir();
    const candidates = [
      join(localAppData, 'Microsoft', 'WinGet', 'Links', 'claude.exe'),
      join(userProfile, '.local', 'bin', 'claude.exe'),
      join(localAppData, 'Programs', 'Claude', 'claude.exe'),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return resolveCommand(candidate, env);
      }
    }
    throw err;
  }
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

async function runClaudeCliCommand(options: {
  cmd: ResolvedCommand;
  cwd: string;
  env: Record<string, string>;
  args: string[];
  timeoutMs: number;
  recorder: NdjsonRecorder;
  stdinLines?: readonly string[];
}): Promise<CliRunResult> {
  options.recorder.record('out', JSON.stringify({ cmd: options.cmd.file, args: options.args }));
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

  try {
    const res = await child.result;
    return {
      code: res.code,
      signal: res.signal,
      timedOut: res.timedOut,
      stdout: res.stdout,
      stderr: res.stderr,
      stdoutLines,
      stderrLines,
    };
  } finally {
    stdoutRl?.close();
    stderrRl?.close();
  }
}

interface ScenarioContext {
  scenarioId: ClaudeScenarioId;
  args: ClaudeProbeCliArgs;
  outDir: string;
  env: Record<string, string>;
  getClaudeCmd: () => Promise<ResolvedCommand>;
  recorder: NdjsonRecorder;
  getHelpMatrix: () => Promise<ClaudeHelpFlagMatrix>;
}

interface ScenarioExecutionResult {
  status: ClaudeProbeStatus;
  details: Record<string, unknown>;
}

async function runCP0VersionAndHelp(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const claudeCmd = await ctx.getClaudeCmd();
  const versionRun = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: ['--version'],
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const helpRun = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: ['--help'],
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const matrix = parseClaudeHelpFlags(helpRun.stdout);
  const ok = versionRun.code === 0 && helpRun.code === 0 && versionRun.stdout.trim().length > 0;

  return {
    status: ok ? 'passed' : 'failed',
    details: {
      version: versionRun.stdout.trim(),
      versionExitCode: versionRun.code,
      helpExitCode: helpRun.code,
      restrictedFlag: matrix.restrictedFlag,
      presentFlags: matrix.presentFlags,
      missingFlags: matrix.missingFlags,
      flags: matrix.flags,
      strictMcpConfigSupported: matrix.strictMcpConfigSupported,
      permissionPromptsSupported: matrix.permissionPromptsSupported,
    },
  };
}

async function runCP1ReadOnlyTurn(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const args = buildReadOnlyArgs({
    prompt: 'Liste os arquivos .ts; nao altere nada',
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const run = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const parsed = parseClaudeStreamJsonLines(run.stdoutLines);
  const dirty = getGitStatusPorcelain(ctx.args.sandbox);
  const init = parsed.systemInitEvents[0] ?? null;
  const result = parsed.results[0] ?? null;
  const authBlocked = extractClaudeAuthError(
    run.stdout,
    run.stderr,
    parsed.events.map((e) => e.raw),
  );

  if (authBlocked) {
    return {
      status: 'blocked:auth',
      details: { exitCode: run.code, stderr: run.stderr.trim() },
    };
  }

  const passed =
    run.code === 0 &&
    dirty.length === 0 &&
    init !== null &&
    result !== null &&
    !result.isError &&
    result.usage !== null;

  return {
    status: passed ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      sandboxClean: dirty.length === 0,
      restrictedFlag: matrix.restrictedFlag,
      systemInit: init
        ? {
            sessionId: init.sessionId ?? null,
            model: init.model ?? null,
            permissionMode: init.permissionMode ?? null,
            tools: init.tools,
          }
        : null,
      resultSummary: result
        ? {
            sessionId: result.sessionId ?? null,
            numTurns: result.numTurns,
            totalCostUsd: result.totalCostUsd,
            usage: result.usage,
            modelUsageBreakdown: result.modelUsageBreakdown,
          }
        : null,
      rateLimits: extractClaudeRateLimitSnapshot(parsed.rateLimitEvents),
      malformedLineCount: parsed.malformedLines.length,
    },
  };
}

function compareUsageArithmetic(
  first: NormalizedClaudeUsage | null,
  second: NormalizedClaudeUsage | null,
): Record<string, unknown> {
  if (!first || !second) {
    return { comparable: false };
  }
  const monotonic =
    second.totalInputTokens >= first.totalInputTokens && second.outputTokens >= first.outputTokens;
  return {
    comparable: true,
    turn1: first,
    turn2: second,
    appearsCumulativeOrLarger: monotonic,
    inputDeltaIfCumulative: second.inputTokens - first.inputTokens,
    totalInputDeltaIfCumulative: second.totalInputTokens - first.totalInputTokens,
    outputDeltaIfCumulative: second.outputTokens - first.outputTokens,
  };
}

async function runCP2MultiTurnStreamJson(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const args = buildReadOnlyArgs({
    inputFormat: 'stream-json',
    outputFormat: 'stream-json',
    verbose: true,
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const child = spawnSafe(claudeCmd, args, {
    cwd: ctx.args.sandbox,
    env: ctx.env,
    timeoutMs: ctx.args.timeoutMs,
    stdin: 'pipe',
  });
  ctx.recorder.record('out', JSON.stringify({ cmd: claudeCmd.file, args }));

  if (!child.stdout || !child.stdin || !child.stderr) {
    await child.kill();
    throw new Error('Failed to open stdio pipes for Claude C-P2 multi-turn probe');
  }

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const resultWaiters: Array<() => void> = [];
  let resultCount = 0;

  const stdoutRl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
  const stderrRl = createInterface({ input: child.stderr, crlfDelay: Number.POSITIVE_INFINITY });

  stdoutRl.on('line', (line) => {
    stdoutLines.push(line);
    ctx.recorder.record('in', line);
    const parsedLine = tryParseJson(line);
    if (isRecord(parsedLine) && parsedLine.type === 'result') {
      resultCount += 1;
      resultWaiters.shift()?.();
    }
  });
  stderrRl.on('line', (line) => {
    stderrLines.push(line);
    ctx.recorder.record('err', line);
  });

  const waitForResult = (target: number): Promise<void> => {
    if (resultCount >= target) {
      return Promise.resolve();
    }
    return new Promise((resolveWait, rejectWait) => {
      const timer = setTimeout(() => {
        rejectWait(new Error(`Timed out waiting for Claude C-P2 result #${target}`));
      }, ctx.args.timeoutMs);
      resultWaiters.push(() => {
        clearTimeout(timer);
        resolveWait();
      });
    });
  };

  const writeUserTurn = (prompt: string): void => {
    const line = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: prompt },
    });
    ctx.recorder.record('out', line);
    child.stdin?.write(`${line}\n`);
  };

  try {
    writeUserTurn('Liste apenas os arquivos .ts em src/contracts; nao altere nada.');
    await waitForResult(1);

    writeUserTurn('Agora liste apenas os arquivos .ts em src/billing; nao altere nada.');
    await waitForResult(2);

    child.stdin.end();
    const res = await child.result;
    const parsed = parseClaudeStreamJsonLines(stdoutLines);
    const dirty = getGitStatusPorcelain(ctx.args.sandbox);
    const turn1 = parsed.results[0] ?? null;
    const turn2 = parsed.results[1] ?? null;

    return {
      status:
        res.code === 0 && dirty.length === 0 && parsed.results.length >= 2 ? 'passed' : 'failed',
      details: {
        exitCode: res.code,
        sandboxClean: dirty.length === 0,
        sessionIds: parsed.sessionIds,
        resultCount: parsed.results.length,
        turn1CostUsd: turn1?.totalCostUsd ?? null,
        turn2CostUsd: turn2?.totalCostUsd ?? null,
        usageComparison: compareUsageArithmetic(turn1?.usage ?? null, turn2?.usage ?? null),
        turn1ModelUsage: turn1?.modelUsageBreakdown ?? [],
        turn2ModelUsage: turn2?.modelUsageBreakdown ?? [],
        stderrLineCount: stderrLines.length,
      },
    };
  } finally {
    stdoutRl.close();
    stderrRl.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

async function runCP3ResumeTurn(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();

  const turn1Args = buildReadOnlyArgs({
    prompt: 'Liste os arquivos em src/contracts; nao altere nada.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });
  const turn1Run = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: turn1Args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const parsedTurn1 = parseClaudeStreamJsonLines(turn1Run.stdoutLines);
  const sessionId = parsedTurn1.sessionIds[0] ?? parsedTurn1.results[0]?.sessionId;

  if (!sessionId || turn1Run.code !== 0) {
    return {
      status: 'failed',
      details: {
        stage: 'initial_turn',
        exitCode: turn1Run.code,
        sessionId: sessionId ?? null,
      },
    };
  }

  const turn2Args = buildReadOnlyArgs({
    prompt: 'Qual diretorio foi listado no turno anterior? Responda em 1 frase.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
    resumeSessionId: sessionId,
  });
  const turn2Run = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: turn2Args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const parsedTurn2 = parseClaudeStreamJsonLines(turn2Run.stdoutLines);
  const dirty = getGitStatusPorcelain(ctx.args.sandbox);
  const r1 = parsedTurn1.results[0] ?? null;
  const r2 = parsedTurn2.results[0] ?? null;

  return {
    status: turn2Run.code === 0 && dirty.length === 0 && r2 !== null ? 'passed' : 'failed',
    details: {
      resumedSessionId: sessionId,
      turn2SessionIds: parsedTurn2.sessionIds,
      exitCode: turn2Run.code,
      sandboxClean: dirty.length === 0,
      turn1CostUsd: r1?.totalCostUsd ?? null,
      turn2CostUsd: r2?.totalCostUsd ?? null,
      usageComparison: compareUsageArithmetic(r1?.usage ?? null, r2?.usage ?? null),
      turn2ModelUsage: r2?.modelUsageBreakdown ?? [],
    },
  };
}

async function runCP4Interrupt(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const args = buildReadOnlyArgs({
    inputFormat: 'stream-json',
    outputFormat: 'stream-json',
    verbose: true,
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const child = spawnSafe(claudeCmd, args, {
    cwd: ctx.args.sandbox,
    env: ctx.env,
    timeoutMs: ctx.args.timeoutMs,
    stdin: 'pipe',
  });
  ctx.recorder.record('out', JSON.stringify({ cmd: claudeCmd.file, args }));

  if (!child.stdout || !child.stdin || !child.stderr) {
    await child.kill();
    throw new Error('Failed to open stdio pipes for Claude C-P4 interrupt probe');
  }

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  let sawActivity = false;
  let notifyActivity: (() => void) | undefined;

  const stdoutRl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
  const stderrRl = createInterface({ input: child.stderr, crlfDelay: Number.POSITIVE_INFINITY });

  stdoutRl.on('line', (line) => {
    stdoutLines.push(line);
    ctx.recorder.record('in', line);
    if (!sawActivity) {
      sawActivity = true;
      notifyActivity?.();
    }
  });
  stderrRl.on('line', (line) => {
    stderrLines.push(line);
    ctx.recorder.record('err', line);
  });

  try {
    const userMsg = JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content:
          'Leia todos os arquivos .ts do repositorio e escreva uma explicacao longa e detalhada de cada funcao.',
      },
    });
    ctx.recorder.record('out', userMsg);
    child.stdin.write(`${userMsg}\n`);

    await Promise.race([
      new Promise<void>((resolveWait) => {
        if (sawActivity) {
          resolveWait();
          return;
        }
        notifyActivity = resolveWait;
      }),
      new Promise<void>((resolveWait) => setTimeout(resolveWait, 2500)),
    ]);

    const interruptSentAt = Date.now();
    const controlReq = JSON.stringify({
      type: 'control_request',
      request_id: 'hs-m0-interrupt-1',
      request: { subtype: 'interrupt' },
    });
    ctx.recorder.record('out', controlReq);
    child.stdin.write(`${controlReq}\n`);
    child.stdin.end();

    const exitedAfterControl = await Promise.race([
      child.result.then(() => true),
      new Promise<false>((resolveWait) => setTimeout(() => resolveWait(false), 2500)),
    ]);

    let killFallbackUsed = false;
    if (!exitedAfterControl) {
      killFallbackUsed = true;
      child.child.kill('SIGINT');
      const exitedAfterSigint = await Promise.race([
        child.result.then(() => true),
        new Promise<false>((resolveWait) => setTimeout(() => resolveWait(false), 1000)),
      ]);
      if (!exitedAfterSigint) {
        await child.kill();
      }
    }

    const res = await child.result;
    const interruptLatencyMs = Date.now() - interruptSentAt;
    const parsed = parseClaudeStreamJsonLines(stdoutLines);

    return {
      status: interruptLatencyMs < 5000 ? 'passed' : 'failed',
      details: {
        exitCode: res.code,
        signal: res.signal,
        interruptLatencyMs,
        exitedAfterControlRequest: exitedAfterControl,
        killFallbackUsed,
        resultSubtypes: parsed.results.map((r) => r.subtype ?? null),
        eventTypes: parsed.events.map((e) => e.type),
        stderrLineCount: stderrLines.length,
      },
    };
  } finally {
    stdoutRl.close();
    stderrRl.close();
    await child.kill();
    await child.result.catch(() => undefined);
  }
}

async function runCP5RateLimitEvent(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const args = buildReadOnlyArgs({
    prompt: 'Responda apenas OK sem usar ferramentas.',
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const run = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const parsed = parseClaudeStreamJsonLines(run.stdoutLines);
  const snapshot = extractClaudeRateLimitSnapshot(parsed.rateLimitEvents);

  return {
    status: run.code === 0 ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      rateLimitEventObserved: snapshot.count > 0,
      ...snapshot,
    },
  };
}

async function runCP6SlashUsage(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const jsonArgs = buildReadOnlyArgs({
    prompt: '/usage',
    outputFormat: 'json',
    verbose: false,
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });
  const streamArgs = buildReadOnlyArgs({
    prompt: '/usage',
    outputFormat: 'stream-json',
    verbose: true,
    model: ctx.args.model,
    effort: ctx.args.effort,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const jsonRun = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: jsonArgs,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });
  const streamRun = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args: streamArgs,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const parsedJson = tryParseJson(jsonRun.stdout);
  const parsedStream = parseClaudeStreamJsonLines(streamRun.stdoutLines);
  const jsonUsageReport = isRecord(parsedJson)
    ? isRecord(parsedJson.usage_report)
      ? parsedJson.usage_report
      : isRecord(parsedJson.usageReport)
        ? parsedJson.usageReport
        : null
    : null;
  const usageReport = jsonUsageReport ?? parsedStream.results[0]?.usageReport ?? null;
  const hasUsageReport = usageReport !== null;

  return {
    status: jsonRun.code === 0 || streamRun.code === 0 ? 'passed' : 'failed',
    details: {
      jsonExitCode: jsonRun.code,
      jsonPayload: isRecord(parsedJson) ? parsedJson : jsonRun.stdout.trim(),
      streamExitCode: streamRun.code,
      streamNumTurns: parsedStream.results[0]?.numTurns ?? null,
      streamUsage: parsedStream.results[0]?.usage ?? null,
      hasUsageReport,
      usageReport,
      rateLimits: extractClaudeRateLimitSnapshot(parsedStream.rateLimitEvents),
    },
  };
}

async function runCP7StatuslineSandbox(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const settingsPath = writeSandboxStatuslineSettings(ctx.args.sandbox);
  const inboxDir = ctx.args.inboxDir ?? defaultStatuslineInboxDir();
  const instructions = [
    `1. Sandbox .claude/settings.json configured at: ${settingsPath}`,
    `2. Open an interactive shell in "${resolve(ctx.args.sandbox)}" and run: claude --model ${ctx.args.model}`,
    '3. Send 1 short message (e.g. "Oi") so statusLine runs, then exit Claude.',
    `4. Re-run with --scenario C-P7 --confirm-usage-credits-off --confirm-quota --collect-inbox to verify ${inboxDir}`,
  ];

  ctx.recorder.record('out', JSON.stringify({ settingsPath, inboxDir, instructions }));

  if (!ctx.args.collectInbox) {
    process.stdout.write(`${instructions.join('\n')}\n`);
    return {
      status: 'pending_user_action',
      details: {
        settingsPath,
        inboxDir,
        instructions,
        collectInboxRequested: false,
      },
    };
  }

  const report = collectStatuslineInbox(inboxDir);
  ctx.recorder.record('in', JSON.stringify(report));

  return {
    status: report.entryCount > 0 ? 'passed' : 'failed',
    details: {
      settingsPath,
      instructions,
      collectInboxRequested: true,
      inboxReport: report,
    },
  };
}

async function runCP8PermissionPromptDeny(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  ensureCleanSandbox(ctx.args.sandbox);
  const tempDir = mkdtempSync(join(tmpdir(), 'hs-claude-cp8-'));
  const permLogPath = join(tempDir, 'permission-requests.ndjson');
  const mcpConfigPath = join(tempDir, 'mcp-config.json');
  const stubPath = resolve(import.meta.dirname, '..', 'assets', 'permission-mcp-stub.mjs');

  writeFileSync(
    mcpConfigPath,
    `${JSON.stringify(
      {
        mcpServers: {
          hs: {
            command: process.execPath,
            args: [stubPath],
            env: {
              HS_PERM_LOG: permLogPath,
            },
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  try {
    const args = [
      '-p',
      'Edite README.md adicionando uma linha "C-P8 test" no final usando a ferramenta Edit ou Write.',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'default',
      '--tools',
      'Read,Edit,Write',
      '--model',
      ctx.args.model,
      '--mcp-config',
      mcpConfigPath,
      '--strict-mcp-config',
      '--permission-prompt-tool',
      'mcp__hs__permission_prompt',
    ];

    const claudeCmd = await ctx.getClaudeCmd();
    const run = await runClaudeCliCommand({
      cmd: claudeCmd,
      cwd: ctx.args.sandbox,
      env: ctx.env,
      args,
      timeoutMs: ctx.args.timeoutMs,
      recorder: ctx.recorder,
    });

    const dirty = getGitStatusPorcelain(ctx.args.sandbox);
    const parsed = parseClaudeStreamJsonLines(run.stdoutLines);
    const permLogEntries: Record<string, unknown>[] = [];

    if (existsSync(permLogPath)) {
      const rawLog = readFileSync(permLogPath, 'utf8');
      for (const line of rawLog.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        ctx.recorder.record('in', trimmed);
        const obj = tryParseJson(trimmed);
        if (isRecord(obj)) {
          permLogEntries.push(obj);
        }
      }
    }

    const toolCallRequests = permLogEntries.filter((e) => e.event === 'tools/call');
    const passed = dirty.length === 0 && toolCallRequests.length > 0;

    return {
      status: passed ? 'passed' : 'failed',
      details: {
        exitCode: run.code,
        sandboxClean: dirty.length === 0,
        gitStatus: dirty,
        permissionPromptCallCount: toolCallRequests.length,
        permissionRequests: toolCallRequests,
        resultSummary: parsed.results[0] ?? null,
      },
    };
  } finally {
    ensureCleanSandbox(ctx.args.sandbox);
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function runCN1EmptyConfigDir(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const emptyConfigDir = mkdtempSync(join(tmpdir(), 'hs-claude-empty-cfg-'));
  const isolatedEnv = buildClaudeChildEnv({
    extra: { CLAUDE_CONFIG_DIR: emptyConfigDir },
  });

  try {
    const claudeCmd = await ctx.getClaudeCmd();
    const matrix = await ctx.getHelpMatrix();
    const args = buildReadOnlyArgs({
      prompt: 'Say hello.',
      model: ctx.args.model,
      restrictedFlag: matrix.restrictedFlag,
      toolsSupported: matrix.flags['--tools'],
    });

    const run = await runClaudeCliCommand({
      cmd: claudeCmd,
      cwd: ctx.args.sandbox,
      env: isolatedEnv,
      args,
      timeoutMs: ctx.args.timeoutMs,
      recorder: ctx.recorder,
    });

    const parsed = parseClaudeStreamJsonLines(run.stdoutLines);
    const authDetected = extractClaudeAuthError(
      run.stdout,
      run.stderr,
      parsed.events.map((e) => e.raw),
    );
    const failedCleanly = run.code !== 0 || parsed.errorEvents.length > 0;

    return {
      status: failedCleanly && authDetected ? 'blocked:auth' : 'failed',
      details: {
        exitCode: run.code,
        authErrorDetected: authDetected,
        anthropicApiKeyPresentInChildEnv: 'ANTHROPIC_API_KEY' in isolatedEnv,
        errorEvents: parsed.errorEvents,
      },
    };
  } finally {
    rmSync(emptyConfigDir, { recursive: true, force: true });
  }
}

async function runCN2NonexistentModel(ctx: ScenarioContext): Promise<ScenarioExecutionResult> {
  const claudeCmd = await ctx.getClaudeCmd();
  const matrix = await ctx.getHelpMatrix();
  const fakeModel = 'hs-nonexistent-model-xyz-999';
  const args = buildReadOnlyArgs({
    prompt: 'Say hello.',
    model: fakeModel,
    restrictedFlag: matrix.restrictedFlag,
    toolsSupported: matrix.flags['--tools'],
  });

  const run = await runClaudeCliCommand({
    cmd: claudeCmd,
    cwd: ctx.args.sandbox,
    env: ctx.env,
    args,
    timeoutMs: ctx.args.timeoutMs,
    recorder: ctx.recorder,
  });

  const parsed = parseClaudeStreamJsonLines(run.stdoutLines);
  const modelErrorDetected = extractClaudeModelError(
    run.stdout,
    run.stderr,
    parsed.events.map((e) => e.raw),
  );
  const failedWithoutFallback =
    (run.code !== 0 || parsed.errorEvents.length > 0) &&
    !parsed.results.some((r) => !r.isError && r.usage !== null && r.usage.outputTokens > 0);

  return {
    status: failedWithoutFallback && modelErrorDetected ? 'passed' : 'failed',
    details: {
      exitCode: run.code,
      requestedModel: fakeModel,
      modelErrorDetected,
      failedWithoutFallback,
      errorEvents: parsed.errorEvents,
    },
  };
}

type ScenarioHandler = (ctx: ScenarioContext) => Promise<ScenarioExecutionResult>;

const SCENARIO_HANDLERS: Record<ClaudeScenarioId, ScenarioHandler> = {
  'C-P0': runCP0VersionAndHelp,
  'C-P1': runCP1ReadOnlyTurn,
  'C-P2': runCP2MultiTurnStreamJson,
  'C-P3': runCP3ResumeTurn,
  'C-P4': runCP4Interrupt,
  'C-P5': runCP5RateLimitEvent,
  'C-P6': runCP6SlashUsage,
  'C-P7': runCP7StatuslineSandbox,
  'C-P8': runCP8PermissionPromptDeny,
  'C-N1': runCN1EmptyConfigDir,
  'C-N2': runCN2NonexistentModel,
};

async function executeClaudeScenario(
  scenarioId: ClaudeScenarioId,
  args: ClaudeProbeCliArgs,
  outDir: string,
  options: RunClaudeProbesOptions,
  cachedHelpMatrix: { current: ClaudeHelpFlagMatrix | null },
): Promise<ClaudeProbeOutcome> {
  const startedAt = Date.now();
  const ndjsonFile = join(outDir, `claude-${scenarioId}.ndjson`);
  const summaryFile = join(outDir, `claude-${scenarioId}.summary.json`);
  const recorder = new NdjsonRecorder(ndjsonFile);
  const spec = SCENARIO_MAP.get(scenarioId);
  if (!spec) {
    throw new Error(`Unknown scenario: ${scenarioId}`);
  }

  let status: ClaudeProbeStatus = 'failed';
  const details: Record<string, unknown> = {
    model: args.model,
    effort: args.effort ?? null,
  };

  try {
    ensureSandboxExists(args.sandbox);
    const env = buildClaudeChildEnv();
    let cachedCmd: ResolvedCommand | null = options.claudeCommandOverride ?? null;
    const getClaudeCmd = async (): Promise<ResolvedCommand> => {
      if (cachedCmd) {
        return cachedCmd;
      }
      cachedCmd = await resolveClaudeCommand(env);
      return cachedCmd;
    };

    const getHelpMatrix = async (): Promise<ClaudeHelpFlagMatrix> => {
      if (cachedHelpMatrix.current) {
        return cachedHelpMatrix.current;
      }
      if (options.helpMatrixOverride) {
        cachedHelpMatrix.current = options.helpMatrixOverride;
        return options.helpMatrixOverride;
      }
      const claudeCmd = await getClaudeCmd();
      const helpChild = await spawnSafe(claudeCmd, ['--help'], {
        cwd: args.sandbox,
        env,
        timeoutMs: args.timeoutMs,
        stdin: 'ignore',
      }).result;
      const matrix = parseClaudeHelpFlags(helpChild.stdout);
      cachedHelpMatrix.current = matrix;
      return matrix;
    };

    const result = await SCENARIO_HANDLERS[scenarioId]({
      scenarioId,
      args,
      outDir,
      env,
      getClaudeCmd,
      recorder,
      getHelpMatrix,
    });
    status = result.status;
    Object.assign(details, result.details);

    if (scenarioId === 'C-P0' && typeof result.details.restrictedFlag === 'string') {
      cachedHelpMatrix.current = {
        restrictedFlag: result.details.restrictedFlag as 'supported' | 'unsupported',
        presentFlags: (result.details.presentFlags as ClaudeStep2Flag[]) ?? [],
        missingFlags: (result.details.missingFlags as ClaudeStep2Flag[]) ?? [],
        flags: (result.details.flags as Record<ClaudeStep2Flag, boolean>) ?? {},
        strictMcpConfigSupported: Boolean(result.details.strictMcpConfigSupported),
        permissionPromptsSupported: Boolean(result.details.permissionPromptsSupported),
      };
    }
  } finally {
    await recorder.close();
  }

  const outcome: ClaudeProbeOutcome = {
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

/** Executes requested Claude Code M0 probes after verifying Fable, credits, and quota guards. */
export async function runClaudeProbes(
  args: ClaudeProbeCliArgs,
  options: RunClaudeProbesOptions = {},
): Promise<ClaudeProbeOutcome[]> {
  assertModelAllowed(args.model);
  const selected = resolveClaudeScenarioSelection(args.scenario);

  if (selected.some((spec) => spec.consumesQuota)) {
    assertUsageCreditsAttestation(args.confirmUsageCreditsOff);
  }
  assertQuotaGuard(selected, args.confirmQuota);

  const outDir = options.evidenceDirOverride ?? evidenceDir(args.date);
  const cachedHelpMatrix: { current: ClaudeHelpFlagMatrix | null } = {
    current: options.helpMatrixOverride ?? null,
  };
  const outcomes: ClaudeProbeOutcome[] = [];

  for (const spec of selected) {
    outcomes.push(await executeClaudeScenario(spec.id, args, outDir, options, cachedHelpMatrix));
  }

  if (outcomes.length > 1) {
    await writeEvidenceJson(join(outDir, `claude-batch-${args.scenario}.summary.json`), {
      selector: args.scenario,
      date: args.date,
      sandbox: resolve(args.sandbox),
      model: args.model,
      effort: args.effort ?? null,
      outcomes,
    });
  }

  return outcomes;
}

function formatUsage(): string {
  const scenarioLines = CLAUDE_SCENARIO_CATALOG.map(
    (s) => `  ${s.id.padEnd(5)} [${s.consumesQuota ? 'quota' : 'free '}] ${s.title}`,
  ).join('\n');

  return [
    'Usage: node --import ./tools/m0/src/ts-register.mjs tools/m0/src/claude-probe.ts --scenario <id|all|readonly-only> [options]',
    '',
    'Options:',
    '  --scenario <id|all|readonly-only>  Scenario(s) to run (required)',
    '  --confirm-usage-credits-off        Mandatory attestation that claude.ai usage credits/extra usage is OFF',
    '  --confirm-quota                    Required for any scenario consuming quota or starting turns',
    '  --collect-inbox                    In C-P7, collect and inspect HarnessStudio statusline NDJSON files',
    '  --inbox-dir <path>                 Override statusline inbox directory (default: %LOCALAPPDATA%\\HarnessStudio\\inbox)',
    '  --date <YYYY-MM-DD>                Evidence date folder (default: local today)',
    '  --sandbox <path>                   Sandbox repo path (default: C:\\hs-poc\\sandbox)',
    `  --model <slug>                     Model slug (default: ${DEFAULT_CLAUDE_MODEL}; fable forbidden)`,
    '  --effort <level>                   Optional effort level passed to --effort',
    '  --timeout-ms <n>                   Per-operation timeout in ms (default: 120000)',
    '  --help, -h                         Show help',
    '',
    'Scenarios:',
    scenarioLines,
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parseClaudeProbeArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(formatUsage());
    return;
  }

  const outcomes = await runClaudeProbes(args);
  process.stdout.write(`${JSON.stringify({ outcomes }, null, 2)}\n`);

  if (
    outcomes.some(
      (o) => o.status === 'failed' || (o.status === 'blocked:auth' && o.scenario !== 'C-N1'),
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

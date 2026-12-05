import type { PlanId, QuotaWindow } from '@hs/protocol';
import { buildChildEnv } from '../../proc/env.js';
import { CommandNotFoundError, resolveCommand } from '../../proc/resolve-command.js';
import { spawnSafe } from '../../proc/run.js';
import { readStatusLineInbox } from '../inbox.js';
import { isPlainObject, readFiniteNumber, readString } from '../shared.js';
import {
  applyLastValidToWindows,
  buildUnavailableWindows,
  epochSecondsToIso,
  normalizeQuotaWindow,
  normalizeResetIso,
  type UnavailableWindowSpec,
} from './normalize.js';
import {
  buildLastValidLookup,
  type QuotaReader,
  type QuotaReaderContext,
  type QuotaReadOptions,
  type QuotaReadResult,
  saveDriftRawRef,
} from './reader.js';

export const CLAUDE_USAGE_SOURCE = 'claude-usage-cli';
export const CLAUDE_RATE_LIMIT_SOURCE = 'claude-rate-limit-event';
export const CLAUDE_STATUSLINE_SOURCE = 'claude-statusline-inbox';

const DEFAULT_CLAUDE_TIMEOUT_MS = 20_000;
const CLAUDE_BUCKET = 'claude';

const DEFAULT_CLAUDE_SPECS: readonly UnavailableWindowSpec[] = [
  { bucket: CLAUDE_BUCKET, window: '5h' },
  { bucket: CLAUDE_BUCKET, window: '7d' },
];

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const SESSION_LINE_RE =
  /Current session:\s*([0-9]+(?:\.[0-9]+)?)%\s*used(?:\s*[·•|-]\s*resets\s+([^\r\n]+))?/i;
const WEEKLY_LINE_RE =
  /Current week(?:\s*\([^)]*\))?:\s*([0-9]+(?:\.[0-9]+)?)%\s*used(?:\s*[·•|-]\s*resets\s+([^\r\n]+))?/i;
const RESET_WITH_DATE_RE =
  /^([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]+)\))?$/i;
const RESET_TIME_ONLY_RE = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]+)\))?$/i;

export interface ClaudeCommandContext {
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
}

export type ClaudeUsageRunner = (ctx: ClaudeCommandContext) => Promise<string | unknown>;

export interface ClaudeQuotaReaderOptions extends QuotaReaderContext {
  command?: string;
  inboxDir?: string;
  runUsageCommand?: ClaudeUsageRunner;
}

export interface ClaudeRateLimitEventResult extends QuotaReadResult {
  overageStatus: string | null;
  isUsingOverage: boolean | null;
}

function parseJsonIfString(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof raw !== 'string') {
    return { ok: true, value: raw };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false };
  }
}

function to24Hour(hour12: number, meridiem: string): number | null {
  if (hour12 < 1 || hour12 > 12) {
    return null;
  }
  const lower = meridiem.toLowerCase();
  if (lower === 'am') {
    return hour12 === 12 ? 0 : hour12;
  }
  if (lower === 'pm') {
    return hour12 === 12 ? 12 : hour12 + 12;
  }
  return null;
}

function getZonedWallClockParts(
  utcMs: number,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(new Date(utcMs));
    const lookup = new Map<string, number>();
    for (const part of parts) {
      if (part.type !== 'literal') {
        lookup.set(part.type, Number.parseInt(part.value, 10));
      }
    }
    const year = lookup.get('year');
    const month = lookup.get('month');
    const day = lookup.get('day');
    const hour = lookup.get('hour');
    const minute = lookup.get('minute');
    const second = lookup.get('second');
    if (
      year === undefined ||
      month === undefined ||
      day === undefined ||
      hour === undefined ||
      minute === undefined ||
      second === undefined
    ) {
      return null;
    }
    return { year, month, day, hour: hour === 24 ? 0 : hour, minute, second };
  } catch {
    return null;
  }
}

function wallClockInTimeZoneToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number | null {
  const targetUtcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (timeZone.toUpperCase() === 'UTC' || timeZone.toUpperCase() === 'GMT') {
    return targetUtcGuess;
  }

  let candidate = targetUtcGuess;
  for (let pass = 0; pass < 2; pass += 1) {
    const observed = getZonedWallClockParts(candidate, timeZone);
    if (!observed) {
      return null;
    }
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0,
    );
    const diff = observedAsUtc - targetUtcGuess;
    candidate -= diff;
  }
  return candidate;
}

/** Parses Claude `/usage` human-readable reset text (e.g. `Dec 4, 9:39pm (America/Sao_Paulo)`) to UTC ISO-8601. */
export function parseClaudeUsageResetText(
  rawText: string | undefined,
  referenceDate: Date,
): string | null {
  if (!rawText) {
    return null;
  }
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const directIso = normalizeResetIso(trimmed);
  if (directIso !== null) {
    return directIso;
  }

  const withDate = RESET_WITH_DATE_RE.exec(trimmed);
  if (withDate) {
    const monthName = (withDate[1] ?? '').slice(0, 3).toLowerCase();
    const month = MONTHS[monthName];
    const day = Number.parseInt(withDate[2] ?? '', 10);
    const hour12 = Number.parseInt(withDate[3] ?? '', 10);
    const minute = withDate[4] ? Number.parseInt(withDate[4], 10) : 0;
    const meridiem = withDate[5] ?? '';
    const timeZone = (withDate[6] ?? 'UTC').trim();
    const hour24 = to24Hour(hour12, meridiem);

    if (!month || !Number.isFinite(day) || hour24 === null || !Number.isFinite(minute)) {
      return null;
    }

    const refParts = getZonedWallClockParts(referenceDate.getTime(), timeZone);
    const baseYear = refParts?.year ?? referenceDate.getUTCFullYear();
    let utcMs = wallClockInTimeZoneToUtcMs(baseYear, month, day, hour24, minute, timeZone);
    if (utcMs === null) {
      return null;
    }

    const halfYearMs = 180 * 24 * 60 * 60 * 1000;
    if (utcMs < referenceDate.getTime() - halfYearMs) {
      utcMs = wallClockInTimeZoneToUtcMs(baseYear + 1, month, day, hour24, minute, timeZone);
    } else if (utcMs > referenceDate.getTime() + halfYearMs) {
      utcMs = wallClockInTimeZoneToUtcMs(baseYear - 1, month, day, hour24, minute, timeZone);
    }
    return utcMs !== null ? new Date(utcMs).toISOString() : null;
  }

  const timeOnly = RESET_TIME_ONLY_RE.exec(trimmed);
  if (timeOnly) {
    const hour12 = Number.parseInt(timeOnly[1] ?? '', 10);
    const minute = timeOnly[2] ? Number.parseInt(timeOnly[2], 10) : 0;
    const meridiem = timeOnly[3] ?? '';
    const timeZone = (timeOnly[4] ?? 'UTC').trim();
    const hour24 = to24Hour(hour12, meridiem);
    const refParts = getZonedWallClockParts(referenceDate.getTime(), timeZone);
    if (hour24 === null || !refParts) {
      return null;
    }
    let utcMs = wallClockInTimeZoneToUtcMs(
      refParts.year,
      refParts.month,
      refParts.day,
      hour24,
      minute,
      timeZone,
    );
    if (utcMs !== null && utcMs < referenceDate.getTime() - 60_000) {
      utcMs += 24 * 60 * 60 * 1000;
    }
    return utcMs !== null ? new Date(utcMs).toISOString() : null;
  }

  return null;
}

function parseUsageReportLimits(
  root: Record<string, unknown>,
  plan: PlanId,
  readAt: string,
): QuotaWindow[] | null {
  const report = root.usage_report;
  if (!isPlainObject(report) || !isPlainObject(report.rate_limits)) {
    return null;
  }
  const limits = report.rate_limits.limits;
  if (!Array.isArray(limits) || limits.length === 0) {
    return null;
  }

  const windows: QuotaWindow[] = [];
  for (const item of limits) {
    if (!isPlainObject(item)) {
      return null;
    }
    const kind = readString(item.kind)?.toLowerCase() ?? readString(item.group)?.toLowerCase();
    const percent = readFiniteNumber(item.percent);
    if (!kind || percent === null || percent < 0 || percent > 100) {
      return null;
    }
    const windowName =
      kind === 'session' ? '5h' : kind === 'weekly_all' || kind === 'weekly' ? '7d' : null;
    if (!windowName) {
      continue;
    }
    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: windowName,
        state: 'observed',
        usedPct: percent,
        resetsAt: normalizeResetIso(item.resets_at),
        readAt,
        source: CLAUDE_USAGE_SOURCE,
      }),
    );
  }

  return windows.length > 0 ? windows : null;
}

/**
 * Parses `claude -p "/usage" --output-format json` (and stream-json `usage_report.rate_limits`)
 * into three-state `QuotaWindow[]`.
 */
export async function parseClaudeUsageOutput(
  raw: unknown,
  options: QuotaReadOptions = {},
): Promise<QuotaReadResult> {
  const plan: PlanId = options.plan ?? 'unknown';
  const now = options.now ?? new Date();
  const readAt = now.toISOString();
  const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);

  const buildDrift = async (): Promise<QuotaReadResult> => {
    const rawRef = await saveDriftRawRef(
      {
        rawDir: options.rawDir,
        providerId: 'claude',
        kind: 'usage-schema-drift',
        rawPayload: raw,
        env: options.env,
      },
      options.recordRawPayload,
    );
    return {
      providerId: 'claude',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'claude',
        plan,
        specs: DEFAULT_CLAUDE_SPECS,
        reason: 'schema_drift',
        source: CLAUDE_USAGE_SOURCE,
        readAt,
        rawRef,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef,
    };
  };

  const parsed = parseJsonIfString(raw);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return buildDrift();
  }

  const root = parsed.value;
  if (root.is_error === true) {
    const errText =
      `${readString(root.api_error) ?? ''} ${readString(root.result) ?? ''}`.toLowerCase();
    const reason =
      errText.includes('no_credential') ||
      errText.includes('not logged in') ||
      errText.includes('/login')
        ? 'auth_required'
        : 'cli_error';
    return {
      providerId: 'claude',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'claude',
        plan,
        specs: DEFAULT_CLAUDE_SPECS,
        reason,
        source: CLAUDE_USAGE_SOURCE,
        readAt,
        rawRef: null,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef: null,
    };
  }

  // Prefer structured usage_report.rate_limits when present (stream-json assistant event)
  const fromReport = parseUsageReportLimits(root, plan, readAt);
  if (fromReport) {
    return {
      providerId: 'claude',
      plan,
      windows: applyLastValidToWindows(fromReport, lookupLastValid),
      fromCache: false,
      rawRef: null,
    };
  }

  const text = readString(root.result);
  if (text === null) {
    return buildDrift();
  }

  const sessionMatch = SESSION_LINE_RE.exec(text);
  const weeklyMatch = WEEKLY_LINE_RE.exec(text);

  if (!sessionMatch && !weeklyMatch) {
    return buildDrift();
  }

  const windows: QuotaWindow[] = [];

  if (sessionMatch) {
    const pct = Number.parseFloat(sessionMatch[1] ?? '');
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return buildDrift();
    }
    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: '5h',
        state: 'observed',
        usedPct: pct,
        resetsAt: parseClaudeUsageResetText(sessionMatch[2], now),
        readAt,
        source: CLAUDE_USAGE_SOURCE,
      }),
    );
  } else {
    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: '5h',
        state: 'unavailable',
        reason: 'field_missing',
        readAt,
        source: CLAUDE_USAGE_SOURCE,
        lastValid: lookupLastValid('claude', CLAUDE_BUCKET, '5h'),
      }),
    );
  }

  if (weeklyMatch) {
    const pct = Number.parseFloat(weeklyMatch[1] ?? '');
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return buildDrift();
    }
    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: '7d',
        state: 'observed',
        usedPct: pct,
        resetsAt: parseClaudeUsageResetText(weeklyMatch[2], now),
        readAt,
        source: CLAUDE_USAGE_SOURCE,
      }),
    );
  } else {
    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: '7d',
        state: 'unavailable',
        reason: 'field_missing',
        readAt,
        source: CLAUDE_USAGE_SOURCE,
        lastValid: lookupLastValid('claude', CLAUDE_BUCKET, '7d'),
      }),
    );
  }

  return {
    providerId: 'claude',
    plan,
    windows: applyLastValidToWindows(windows, lookupLastValid),
    fromCache: false,
    rawRef: null,
  };
}

/**
 * Parses a Claude stream `rate_limit_event` (`rate_limit_info.unifiedWindows.{five_hour, seven_day}`)
 * into normalized three-state `QuotaWindow[]`.
 */
export async function parseClaudeRateLimitEvent(
  event: unknown,
  options: QuotaReadOptions = {},
): Promise<ClaudeRateLimitEventResult> {
  const plan: PlanId = options.plan ?? 'unknown';
  const readAt = (options.now ?? new Date()).toISOString();
  const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);

  const buildDrift = async (): Promise<ClaudeRateLimitEventResult> => {
    const rawRef = await saveDriftRawRef(
      {
        rawDir: options.rawDir,
        providerId: 'claude',
        kind: 'rate-limit-event-schema-drift',
        rawPayload: event,
        env: options.env,
      },
      options.recordRawPayload,
    );
    return {
      providerId: 'claude',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'claude',
        plan,
        specs: DEFAULT_CLAUDE_SPECS,
        reason: 'schema_drift',
        source: CLAUDE_RATE_LIMIT_SOURCE,
        readAt,
        rawRef,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef,
      overageStatus: null,
      isUsingOverage: null,
    };
  };

  if (!isPlainObject(event) || event.type !== 'rate_limit_event') {
    return buildDrift();
  }

  const info = event.rate_limit_info;
  if (!isPlainObject(info) || !isPlainObject(info.unifiedWindows)) {
    return buildDrift();
  }

  const overageStatus = readString(info.overageStatus);
  const isUsingOverage = typeof info.isUsingOverage === 'boolean' ? info.isUsingOverage : null;
  const unified = info.unifiedWindows;
  const slots: Array<{ key: 'five_hour' | 'seven_day'; window: '5h' | '7d' }> = [
    { key: 'five_hour', window: '5h' },
    { key: 'seven_day', window: '7d' },
  ];

  const windows: QuotaWindow[] = [];
  let observedAny = false;

  for (const slot of slots) {
    const rawSlot = unified[slot.key];
    if (rawSlot === null || rawSlot === undefined) {
      windows.push(
        normalizeQuotaWindow({
          providerId: 'claude',
          plan,
          bucket: CLAUDE_BUCKET,
          window: slot.window,
          state: 'unavailable',
          reason: 'field_missing',
          readAt,
          source: CLAUDE_RATE_LIMIT_SOURCE,
          lastValid: lookupLastValid('claude', CLAUDE_BUCKET, slot.window),
        }),
      );
      continue;
    }

    if (!isPlainObject(rawSlot)) {
      return buildDrift();
    }

    const utilization = readFiniteNumber(rawSlot.utilization);
    if (utilization === null || utilization < 0 || utilization > 1) {
      return buildDrift();
    }

    observedAny = true;
    const usedPct = Math.round(utilization * 10_000) / 100;
    const resetsAt =
      rawSlot.resetsAt !== undefined && rawSlot.resetsAt !== null
        ? epochSecondsToIso(rawSlot.resetsAt)
        : null;

    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: slot.window,
        state: 'observed',
        usedPct,
        resetsAt,
        readAt,
        source: CLAUDE_RATE_LIMIT_SOURCE,
      }),
    );
  }

  if (!observedAny) {
    return buildDrift();
  }

  return {
    providerId: 'claude',
    plan,
    windows: applyLastValidToWindows(windows, lookupLastValid),
    fromCache: false,
    rawRef: null,
    overageStatus,
    isUsingOverage,
  };
}

/**
 * Parses a Claude `statusLine` inbox payload (`rate_limits.{five_hour, seven_day}`)
 * into normalized three-state `QuotaWindow[]`.
 */
export async function parseClaudeStatusLinePayload(
  payload: unknown,
  options: QuotaReadOptions = {},
): Promise<QuotaReadResult> {
  const plan: PlanId = options.plan ?? 'unknown';
  const readAt = (options.now ?? new Date()).toISOString();
  const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);

  const buildDrift = async (): Promise<QuotaReadResult> => {
    const rawRef = await saveDriftRawRef(
      {
        rawDir: options.rawDir,
        providerId: 'claude',
        kind: 'statusline-schema-drift',
        rawPayload: payload,
        env: options.env,
      },
      options.recordRawPayload,
    );
    return {
      providerId: 'claude',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'claude',
        plan,
        specs: DEFAULT_CLAUDE_SPECS,
        reason: 'schema_drift',
        source: CLAUDE_STATUSLINE_SOURCE,
        readAt,
        rawRef,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef,
    };
  };

  if (!isPlainObject(payload) || !isPlainObject(payload.rate_limits)) {
    return buildDrift();
  }

  const rateLimits = payload.rate_limits;
  const slots: Array<{ key: 'five_hour' | 'seven_day'; window: '5h' | '7d' }> = [
    { key: 'five_hour', window: '5h' },
    { key: 'seven_day', window: '7d' },
  ];

  const windows: QuotaWindow[] = [];
  let observedAny = false;

  for (const slot of slots) {
    const rawSlot = rateLimits[slot.key];
    if (rawSlot === null || rawSlot === undefined) {
      windows.push(
        normalizeQuotaWindow({
          providerId: 'claude',
          plan,
          bucket: CLAUDE_BUCKET,
          window: slot.window,
          state: 'unavailable',
          reason: 'field_missing',
          readAt,
          source: CLAUDE_STATUSLINE_SOURCE,
          lastValid: lookupLastValid('claude', CLAUDE_BUCKET, slot.window),
        }),
      );
      continue;
    }

    if (!isPlainObject(rawSlot)) {
      return buildDrift();
    }

    let usedPct = readFiniteNumber(rawSlot.used_percentage);
    if (usedPct === null) {
      const util = readFiniteNumber(rawSlot.utilization);
      if (util !== null && util >= 0 && util <= 1) {
        usedPct = Math.round(util * 10_000) / 100;
      }
    }

    if (usedPct === null || usedPct < 0 || usedPct > 100) {
      return buildDrift();
    }

    observedAny = true;
    const resetsAt = normalizeResetIso(rawSlot.resets_at ?? rawSlot.resetsAt);

    windows.push(
      normalizeQuotaWindow({
        providerId: 'claude',
        plan,
        bucket: CLAUDE_BUCKET,
        window: slot.window,
        state: 'observed',
        usedPct,
        resetsAt,
        readAt,
        source: CLAUDE_STATUSLINE_SOURCE,
      }),
    );
  }

  if (!observedAny) {
    return buildDrift();
  }

  return {
    providerId: 'claude',
    plan,
    windows: applyLastValidToWindows(windows, lookupLastValid),
    fromCache: false,
    rawRef: null,
  };
}

function classifyClaudeError(error: unknown): string {
  if (error instanceof CommandNotFoundError) {
    return 'command_not_found';
  }
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (message.includes('timeout') || message.includes('timed out')) {
    return 'timeout';
  }
  if (message.includes('auth') || message.includes('login') || message.includes('credential')) {
    return 'auth_required';
  }
  return 'cli_error';
}

async function defaultRunClaudeUsage(
  commandName: string,
  ctx: ClaudeCommandContext,
): Promise<string> {
  const resolved = await resolveCommand(commandName, ctx.env);
  const args = [
    '-p',
    '/usage',
    '--output-format',
    'json',
    '--restricted',
    '--permission-mode',
    'plan',
    '--tools',
    'Read,Grep,Glob',
    '--model',
    'haiku',
  ];
  const child = spawnSafe(resolved, args, {
    cwd: ctx.cwd,
    env: ctx.env,
    stdin: 'ignore',
    timeoutMs: ctx.timeoutMs,
  });
  const res = await child.result;
  if (res.timedOut) {
    throw new Error(`claude /usage timed out after ${ctx.timeoutMs}ms`);
  }
  if (res.code !== 0 && res.stdout.trim().length === 0) {
    throw new Error(`claude /usage exited with code ${String(res.code)}: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

/**
 * Three-state quota reader for Claude supporting all 3 M0 sources:
 * 1) `claude -p "/usage" --output-format json` (`num_turns: 0`, `local_command: "usage"`),
 * 2) stream `rate_limit_event`,
 * 3) `statusLine` inbox NDJSON snapshots.
 */
export class ClaudeQuotaReader implements QuotaReader {
  readonly providerId = 'claude' as const;
  private readonly command: string;
  private readonly defaultPlan: PlanId;
  private readonly rawDir?: string;
  private readonly recordRawPayload?: QuotaReaderContext['recordRawPayload'];
  private readonly inboxDir?: string;
  private readonly cwd: string;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly runUsageCommand?: ClaudeUsageRunner;

  constructor(options: ClaudeQuotaReaderOptions = {}) {
    this.command = options.command ?? 'claude';
    this.defaultPlan = options.plan ?? 'unknown';
    this.rawDir = options.rawDir;
    this.recordRawPayload = options.recordRawPayload;
    this.inboxDir = options.inboxDir;
    this.cwd = options.cwd ?? process.cwd();
    this.baseEnv = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CLAUDE_TIMEOUT_MS;
    this.runUsageCommand = options.runUsageCommand;
  }

  async read(options: QuotaReadOptions = {}): Promise<QuotaReadResult> {
    const plan = options.plan ?? this.defaultPlan;
    const now = options.now ?? new Date();
    const readAt = now.toISOString();
    const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);
    const childEnv = buildChildEnv(options.env ?? this.baseEnv);

    try {
      const ctx: ClaudeCommandContext = {
        cwd: options.cwd ?? this.cwd,
        env: childEnv,
        timeoutMs: this.timeoutMs,
      };
      const rawOutput = this.runUsageCommand
        ? await this.runUsageCommand(ctx)
        : await defaultRunClaudeUsage(this.command, ctx);

      return await parseClaudeUsageOutput(rawOutput, {
        ...options,
        plan,
        now,
        rawDir: options.rawDir ?? this.rawDir,
        recordRawPayload: options.recordRawPayload ?? this.recordRawPayload,
        lookupLastValid,
      });
    } catch (error) {
      const reason = classifyClaudeError(error);
      return {
        providerId: 'claude',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'claude',
          plan,
          specs: DEFAULT_CLAUDE_SPECS,
          reason,
          source: CLAUDE_USAGE_SOURCE,
          readAt,
          rawRef: null,
          lookupLastValid,
        }),
        fromCache: false,
        rawRef: null,
      };
    }
  }

  async readFromInbox(options: QuotaReadOptions = {}): Promise<QuotaReadResult> {
    const plan = options.plan ?? this.defaultPlan;
    const now = options.now ?? new Date();
    const readAt = now.toISOString();
    const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);

    const inbox = await readStatusLineInbox({
      inboxDir: this.inboxDir,
      env: options.env ?? this.baseEnv,
    });

    if (inbox.entries.length === 0) {
      return {
        providerId: 'claude',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'claude',
          plan,
          specs: DEFAULT_CLAUDE_SPECS,
          reason: 'inbox_empty',
          source: CLAUDE_STATUSLINE_SOURCE,
          readAt,
          rawRef: null,
          lookupLastValid,
        }),
        fromCache: false,
        rawRef: null,
      };
    }

    const quotaEntry = inbox.latestWithRateLimits;
    if (!quotaEntry) {
      return {
        providerId: 'claude',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'claude',
          plan,
          specs: DEFAULT_CLAUDE_SPECS,
          reason: 'field_missing',
          source: CLAUDE_STATUSLINE_SOURCE,
          readAt,
          rawRef: null,
          lookupLastValid,
        }),
        fromCache: false,
        rawRef: null,
      };
    }

    return parseClaudeStatusLinePayload(quotaEntry.payload, {
      ...options,
      plan,
      now: new Date(quotaEntry.timestampMs),
      rawDir: options.rawDir ?? this.rawDir,
      recordRawPayload: options.recordRawPayload ?? this.recordRawPayload,
      lookupLastValid,
    });
  }

  ingestRateLimitEvent(
    event: unknown,
    options: QuotaReadOptions = {},
  ): Promise<ClaudeRateLimitEventResult> {
    return parseClaudeRateLimitEvent(event, {
      ...options,
      plan: options.plan ?? this.defaultPlan,
      rawDir: options.rawDir ?? this.rawDir,
      recordRawPayload: options.recordRawPayload ?? this.recordRawPayload,
    });
  }
}

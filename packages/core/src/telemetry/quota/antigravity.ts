import type { PlanId, QuotaWindow } from '@hs/protocol';
import { buildChildEnv } from '../../proc/env.js';
import { CommandNotFoundError, resolveCommand } from '../../proc/resolve-command.js';
import { spawnSafe } from '../../proc/run.js';
import { isPlainObject, readFiniteNumber, readString } from '../shared.js';
import {
  applyLastValidToWindows,
  buildUnavailableWindows,
  normalizeQuotaWindow,
  normalizeResetIso,
  remainingFractionToUsedPct,
  toCanonicalQuotaWindowName,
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

export const ANTIGRAVITY_QUOTA_SOURCE = 'agy-usage-cli';
export const ANTIGRAVITY_QUOTA_TTL_MS = 5 * 60 * 1000;
const DEFAULT_AGY_TIMEOUT_MS = 15_000;

const DEFAULT_ANTIGRAVITY_SPECS: readonly UnavailableWindowSpec[] = [
  { bucket: 'gemini', window: '5h' },
  { bucket: 'gemini', window: '7d' },
  { bucket: '3p', window: '5h' },
  { bucket: '3p', window: '7d' },
];

export interface AntigravityCommandContext {
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
}

export type AntigravityUsageRunner = (ctx: AntigravityCommandContext) => Promise<string | unknown>;

export interface AntigravityQuotaReaderOptions extends QuotaReaderContext {
  command?: string;
  ttlMs?: number;
  runUsageCommand?: AntigravityUsageRunner;
}

function deriveAntigravityBucketName(bucketId: string): string {
  const trimmed = bucketId.trim();
  const stripped = trimmed.replace(/-(?:5h|weekly|7d|five_hour|seven_day)$/i, '');
  return stripped.length > 0 ? stripped : trimmed;
}

function deriveAntigravityWindowName(rawWindow: string, bucketId: string): string | null {
  const fromWindow = toCanonicalQuotaWindowName(rawWindow);
  if (fromWindow) {
    return fromWindow;
  }
  const loweredId = bucketId.toLowerCase();
  if (loweredId.endsWith('-5h')) {
    return '5h';
  }
  if (loweredId.endsWith('-weekly') || loweredId.endsWith('-7d')) {
    return '7d';
  }
  return rawWindow.trim().length > 0 ? rawWindow.trim() : null;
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

/**
 * Parses `agy -p "/usage" --output-format json` output (`command.data.groups[*].buckets[*]`)
 * into three-state `QuotaWindow[]`, preserving readings that contradict the plan catalog
 * and mapping untouched epoch `1970-01-01T00:00:00Z` reset timestamps to `null`.
 */
export async function parseAntigravityUsagePayload(
  raw: unknown,
  options: QuotaReadOptions = {},
): Promise<QuotaReadResult> {
  const plan: PlanId = options.plan ?? 'unknown';
  const readAt = (options.now ?? new Date()).toISOString();
  const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);

  const buildDrift = async (): Promise<QuotaReadResult> => {
    const rawRef = await saveDriftRawRef(
      {
        rawDir: options.rawDir,
        providerId: 'antigravity',
        kind: 'schema-drift',
        rawPayload: raw,
        env: options.env,
      },
      options.recordRawPayload,
    );
    return {
      providerId: 'antigravity',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'antigravity',
        plan,
        specs: DEFAULT_ANTIGRAVITY_SPECS,
        reason: 'schema_drift',
        source: ANTIGRAVITY_QUOTA_SOURCE,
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
  if (root.status === 'ERROR') {
    const errText = readString(root.error)?.toLowerCase() ?? '';
    const reason =
      errText.includes('auth') || errText.includes('login') ? 'auth_required' : 'cli_error';
    return {
      providerId: 'antigravity',
      plan,
      windows: buildUnavailableWindows({
        providerId: 'antigravity',
        plan,
        specs: DEFAULT_ANTIGRAVITY_SPECS,
        reason,
        source: ANTIGRAVITY_QUOTA_SOURCE,
        readAt,
        rawRef: null,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef: null,
    };
  }

  const command = root.command;
  if (!isPlainObject(command) || command.name !== 'usage' || !isPlainObject(command.data)) {
    return buildDrift();
  }

  const groups = command.data.groups;
  if (!Array.isArray(groups) || groups.length === 0) {
    return buildDrift();
  }

  const windows: QuotaWindow[] = [];

  for (const group of groups) {
    if (!isPlainObject(group) || !Array.isArray(group.buckets)) {
      return buildDrift();
    }

    for (const bucketObj of group.buckets) {
      if (!isPlainObject(bucketObj)) {
        return buildDrift();
      }
      const id = readString(bucketObj.id);
      const rawWindow = readString(bucketObj.window);
      const remainingFraction = readFiniteNumber(bucketObj.remaining_fraction);

      if (
        id === null ||
        rawWindow === null ||
        remainingFraction === null ||
        remainingFraction < 0 ||
        remainingFraction > 1
      ) {
        return buildDrift();
      }

      const windowName = deriveAntigravityWindowName(rawWindow, id);
      if (windowName === null) {
        return buildDrift();
      }

      const bucketName = deriveAntigravityBucketName(id);
      const resetsAt = normalizeResetIso(bucketObj.reset_time);

      windows.push(
        normalizeQuotaWindow({
          providerId: 'antigravity',
          plan,
          bucket: bucketName,
          window: windowName,
          state: 'observed',
          usedPct: remainingFractionToUsedPct(remainingFraction),
          remainingFraction,
          resetsAt,
          readAt,
          source: ANTIGRAVITY_QUOTA_SOURCE,
        }),
      );
    }
  }

  if (windows.length === 0) {
    return buildDrift();
  }

  return {
    providerId: 'antigravity',
    plan,
    windows: applyLastValidToWindows(windows, lookupLastValid),
    fromCache: false,
    rawRef: null,
  };
}

function classifyAgyError(error: unknown): string {
  if (error instanceof CommandNotFoundError) {
    return 'command_not_found';
  }
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (message.includes('timeout') || message.includes('timed out')) {
    return 'timeout';
  }
  if (message.includes('auth') || message.includes('login')) {
    return 'auth_required';
  }
  return 'cli_error';
}

export const ANTIGRAVITY_USAGE_ARGS = ['usage', '--json'] as const;

async function defaultRunAntigravityUsage(
  commandName: string,
  ctx: AntigravityCommandContext,
): Promise<string> {
  const resolved = await resolveCommand(commandName, ctx.env);
  const child = spawnSafe(resolved, [...ANTIGRAVITY_USAGE_ARGS], {
    cwd: ctx.cwd,
    env: ctx.env,
    stdin: 'ignore',
    timeoutMs: ctx.timeoutMs,
  });
  const res = await child.result;
  if (res.timedOut) {
    throw new Error(`agy /usage timed out after ${ctx.timeoutMs}ms`);
  }
  if (res.code !== 0 && res.stdout.trim().length === 0) {
    throw new Error(`agy /usage exited with code ${String(res.code)}: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

interface AntigravityCacheEntry {
  readonly plan: PlanId;
  readonly cachedAtMs: number;
  readonly result: QuotaReadResult;
}

/**
 * Three-state quota reader for Antigravity (`agy usage --json`)
 * with a mandatory 5-minute TTL cache preventing duplicate CLI calls within TTL.
 */
export class AntigravityQuotaReader implements QuotaReader {
  readonly providerId = 'antigravity' as const;
  private readonly command: string;
  private readonly defaultPlan: PlanId;
  private readonly ttlMs: number;
  private readonly rawDir?: string;
  private readonly recordRawPayload?: QuotaReaderContext['recordRawPayload'];
  private readonly cwd: string;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly runUsageCommand?: AntigravityUsageRunner;
  private cache: AntigravityCacheEntry | null = null;

  constructor(options: AntigravityQuotaReaderOptions = {}) {
    this.command = options.command ?? 'agy';
    this.defaultPlan = options.plan ?? 'unknown';
    this.ttlMs = options.ttlMs ?? ANTIGRAVITY_QUOTA_TTL_MS;
    this.rawDir = options.rawDir;
    this.recordRawPayload = options.recordRawPayload;
    this.cwd = options.cwd ?? process.cwd();
    this.baseEnv = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AGY_TIMEOUT_MS;
    this.runUsageCommand = options.runUsageCommand;
  }

  invalidateCache(): void {
    this.cache = null;
  }

  async read(options: QuotaReadOptions = {}): Promise<QuotaReadResult> {
    const plan = options.plan ?? this.defaultPlan;
    const nowDate = options.now ?? new Date();
    const nowMs = nowDate.getTime();
    const readAt = nowDate.toISOString();

    if (
      !options.force &&
      this.cache !== null &&
      this.cache.plan === plan &&
      nowMs - this.cache.cachedAtMs < this.ttlMs
    ) {
      return {
        ...this.cache.result,
        fromCache: true,
      };
    }

    const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);
    const childEnv = buildChildEnv(options.env ?? this.baseEnv);

    try {
      const ctx: AntigravityCommandContext = {
        cwd: options.cwd ?? this.cwd,
        env: childEnv,
        timeoutMs: this.timeoutMs,
      };
      const rawOutput = this.runUsageCommand
        ? await this.runUsageCommand(ctx)
        : await defaultRunAntigravityUsage(this.command, ctx);

      const parsed = await parseAntigravityUsagePayload(rawOutput, {
        ...options,
        plan,
        now: nowDate,
        rawDir: options.rawDir ?? this.rawDir,
        recordRawPayload: options.recordRawPayload ?? this.recordRawPayload,
        lookupLastValid,
      });

      const hasObserved = parsed.windows.some((w) => w.state === 'observed');
      const hasDriftOrUnavailable = parsed.windows.some((w) => w.state === 'unavailable');
      if (hasObserved && !hasDriftOrUnavailable && parsed.rawRef === null) {
        this.cache = {
          plan,
          cachedAtMs: nowMs,
          result: parsed,
        };
      } else {
        this.cache = null;
      }

      return parsed;
    } catch (error) {
      this.cache = null;
      const reason = classifyAgyError(error);
      return {
        providerId: 'antigravity',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'antigravity',
          plan,
          specs: DEFAULT_ANTIGRAVITY_SPECS,
          reason,
          source: ANTIGRAVITY_QUOTA_SOURCE,
          readAt,
          rawRef: null,
          lookupLastValid,
        }),
        fromCache: false,
        rawRef: null,
      };
    }
  }
}

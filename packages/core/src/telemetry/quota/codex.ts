import type { PlanId, QuotaWindow } from '@hs/protocol';
import { buildChildEnv } from '../../proc/env.js';
import { JsonlPeer, JsonRpcRemoteError } from '../../proc/jsonl-peer.js';
import { CommandNotFoundError, resolveCommand } from '../../proc/resolve-command.js';
import { spawnSafe } from '../../proc/run.js';
import { isPlainObject, readFiniteNumber, readString } from '../shared.js';
import {
  applyLastValidToWindows,
  buildUnavailableWindows,
  epochSecondsToIso,
  normalizeQuotaWindow,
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

export const CODEX_QUOTA_SOURCE = 'codex-appserver';
export const CODEX_QUOTA_PUSH_SOURCE = 'codex-appserver-push';
const DEFAULT_CODEX_TIMEOUT_MS = 15_000;

const DEFAULT_CODEX_SPECS: readonly UnavailableWindowSpec[] = [
  { bucket: 'codex', window: '5h' },
  { bucket: 'codex', window: '7d' },
];

export interface CodexFetchContext {
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
}

export type CodexRateLimitsFetcher = (ctx: CodexFetchContext) => Promise<unknown>;

export interface CodexQuotaReaderOptions extends QuotaReaderContext {
  command?: string;
  fetchRateLimits?: CodexRateLimitsFetcher;
}

export interface ParseCodexRateLimitsOptions extends QuotaReadOptions {
  source?: string;
  isPushDelta?: boolean;
}

function mapCodexPlanType(rawPlanType: unknown): PlanId | null {
  const plan = readString(rawPlanType)?.trim().toLowerCase();
  if (plan === 'plus') {
    return 'codex:plus';
  }
  if (plan === 'pro') {
    return 'codex:pro';
  }
  if (plan === 'team' || plan === 'business') {
    return 'codex:team';
  }
  return null;
}

function resolveWindowName(slot: 'primary' | 'secondary', rawWindowObj: unknown): string {
  if (isPlainObject(rawWindowObj)) {
    const mins = readFiniteNumber(rawWindowObj.windowDurationMins);
    if (mins === 300) {
      return '5h';
    }
    if (mins === 10_080) {
      return '7d';
    }
  }
  return slot === 'primary' ? '5h' : '7d';
}

function validateWindowObject(
  rawWindow: unknown,
):
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'valid'; usedPct: number; resetsAt: string | null } {
  if (rawWindow === null || rawWindow === undefined) {
    return { kind: 'missing' };
  }
  if (!isPlainObject(rawWindow)) {
    return { kind: 'invalid' };
  }
  const usedPct = readFiniteNumber(rawWindow.usedPercent);
  if (usedPct === null || usedPct < 0 || usedPct > 100) {
    return { kind: 'invalid' };
  }
  const resetsAt =
    rawWindow.resetsAt === null || rawWindow.resetsAt === undefined
      ? null
      : epochSecondsToIso(rawWindow.resetsAt);
  if (rawWindow.resetsAt !== null && rawWindow.resetsAt !== undefined && resetsAt === null) {
    const rawReset = rawWindow.resetsAt;
    if (typeof rawReset !== 'number' || !Number.isFinite(rawReset) || rawReset < 0) {
      return { kind: 'invalid' };
    }
  }
  return { kind: 'valid', usedPct, resetsAt };
}

function extractBucketEntries(
  payload: unknown,
): Array<{ bucket: string; record: Record<string, unknown> }> | null {
  if (!isPlainObject(payload)) {
    return null;
  }

  const byLimit = payload.rateLimitsByLimitId;
  if (byLimit !== undefined && byLimit !== null) {
    if (!isPlainObject(byLimit)) {
      return null;
    }
    const entries: Array<{ bucket: string; record: Record<string, unknown> }> = [];
    for (const [key, value] of Object.entries(byLimit)) {
      if (!isPlainObject(value)) {
        return null;
      }
      const bucket = readString(value.limitId) ?? (key.trim().length > 0 ? key : 'codex');
      entries.push({ bucket, record: value });
    }
    if (entries.length > 0) {
      entries.sort((a, b) =>
        a.bucket === 'codex' ? -1 : b.bucket === 'codex' ? 1 : a.bucket.localeCompare(b.bucket),
      );
      return entries;
    }
  }

  const topLevel = payload.rateLimits;
  if (topLevel !== undefined && topLevel !== null) {
    if (!isPlainObject(topLevel)) {
      return null;
    }
    const bucket = readString(topLevel.limitId) ?? 'codex';
    return [{ bucket, record: topLevel }];
  }

  if (
    Object.hasOwn(payload, 'primary') ||
    Object.hasOwn(payload, 'secondary') ||
    typeof payload.limitId === 'string'
  ) {
    const bucket = readString(payload.limitId) ?? 'codex';
    return [{ bucket, record: payload }];
  }

  return null;
}

async function parseCodexPayloadInternal(
  payload: unknown,
  options: ParseCodexRateLimitsOptions,
): Promise<QuotaReadResult> {
  const source = options.source ?? CODEX_QUOTA_SOURCE;
  const isPushDelta = options.isPushDelta ?? false;
  const readAt = (options.now ?? new Date()).toISOString();
  const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);
  const fallbackPlan: PlanId = options.plan ?? 'unknown';

  const bucketEntries = extractBucketEntries(payload);
  if (!bucketEntries || bucketEntries.length === 0) {
    const rawRef = await saveDriftRawRef(
      {
        rawDir: options.rawDir,
        providerId: 'codex',
        kind: isPushDelta ? 'push-schema-drift' : 'schema-drift',
        rawPayload: payload,
        env: options.env,
      },
      options.recordRawPayload,
    );
    return {
      providerId: 'codex',
      plan: fallbackPlan,
      windows: buildUnavailableWindows({
        providerId: 'codex',
        plan: fallbackPlan,
        specs: DEFAULT_CODEX_SPECS,
        reason: 'schema_drift',
        source,
        readAt,
        rawRef,
        lookupLastValid,
      }),
      fromCache: false,
      rawRef,
    };
  }

  let detectedPlan: PlanId | undefined;
  const windows: QuotaWindow[] = [];

  for (const { bucket, record } of bucketEntries) {
    const plan =
      isPushDelta && !Object.hasOwn(record, 'planType')
        ? fallbackPlan
        : (mapCodexPlanType(record.planType) ?? 'unknown');
    // The Codex bucket is sorted first when present.
    detectedPlan ??= plan;

    const hasPrimaryKey = Object.hasOwn(record, 'primary') && record.primary !== undefined;
    const hasSecondaryKey = Object.hasOwn(record, 'secondary') && record.secondary !== undefined;

    const primaryParsed = validateWindowObject(record.primary);
    const secondaryParsed = validateWindowObject(record.secondary);

    if (primaryParsed.kind === 'invalid' || secondaryParsed.kind === 'invalid') {
      const rawRef = await saveDriftRawRef(
        {
          rawDir: options.rawDir,
          providerId: 'codex',
          kind: isPushDelta ? 'push-schema-drift' : 'schema-drift',
          rawPayload: payload,
          env: options.env,
        },
        options.recordRawPayload,
      );
      return {
        providerId: 'codex',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'codex',
          plan,
          specs: [
            { bucket, window: '5h' },
            { bucket, window: '7d' },
          ],
          reason: 'schema_drift',
          source,
          readAt,
          rawRef,
          lookupLastValid,
        }),
        fromCache: false,
        rawRef,
      };
    }

    const includePrimary = !isPushDelta || hasPrimaryKey || (!hasPrimaryKey && !hasSecondaryKey);
    const includeSecondary =
      !isPushDelta || hasSecondaryKey || (!hasPrimaryKey && !hasSecondaryKey);

    if (includePrimary) {
      const winName = resolveWindowName('primary', record.primary);
      if (primaryParsed.kind === 'valid') {
        windows.push(
          normalizeQuotaWindow({
            providerId: 'codex',
            plan,
            bucket,
            window: winName,
            state: 'observed',
            usedPct: primaryParsed.usedPct,
            resetsAt: primaryParsed.resetsAt,
            readAt,
            source,
          }),
        );
      } else {
        windows.push(
          normalizeQuotaWindow({
            providerId: 'codex',
            plan,
            bucket,
            window: winName,
            state: 'unavailable',
            reason: 'field_missing',
            readAt,
            source,
            lastValid: lookupLastValid('codex', bucket, winName),
          }),
        );
      }
    }

    if (includeSecondary) {
      const winName = resolveWindowName('secondary', record.secondary);
      if (secondaryParsed.kind === 'valid') {
        windows.push(
          normalizeQuotaWindow({
            providerId: 'codex',
            plan,
            bucket,
            window: winName,
            state: 'observed',
            usedPct: secondaryParsed.usedPct,
            resetsAt: secondaryParsed.resetsAt,
            readAt,
            source,
          }),
        );
      } else {
        windows.push(
          normalizeQuotaWindow({
            providerId: 'codex',
            plan,
            bucket,
            window: winName,
            state: 'unavailable',
            reason: 'field_missing',
            readAt,
            source,
            lastValid: lookupLastValid('codex', bucket, winName),
          }),
        );
      }
    }
  }

  return {
    providerId: 'codex',
    plan: detectedPlan ?? 'unknown',
    windows: applyLastValidToWindows(windows, lookupLastValid),
    fromCache: false,
    rawRef: null,
  };
}

/** Parses a Codex `account/rateLimits/read` response payload into normalized three-state `QuotaWindow[]`. */
export function parseCodexRateLimitsResponse(
  payload: unknown,
  options: ParseCodexRateLimitsOptions = {},
): Promise<QuotaReadResult> {
  return parseCodexPayloadInternal(payload, {
    ...options,
    source: options.source ?? CODEX_QUOTA_SOURCE,
    isPushDelta: false,
  });
}

/** Parses a Codex `account/rateLimits/updated` push notification into normalized three-state `QuotaWindow[]`. */
export function parseCodexRateLimitsNotification(
  params: unknown,
  options: ParseCodexRateLimitsOptions = {},
): Promise<QuotaReadResult> {
  return parseCodexPayloadInternal(params, {
    ...options,
    source: options.source ?? CODEX_QUOTA_PUSH_SOURCE,
    isPushDelta: true,
  });
}

function classifyCodexError(error: unknown): string {
  if (error instanceof CommandNotFoundError) {
    return 'command_not_found';
  }
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (message.includes('timeout') || message.includes('timed out')) {
    return 'timeout';
  }
  if (
    message.includes('auth') ||
    message.includes('login') ||
    message.includes('unauthorized') ||
    (error instanceof JsonRpcRemoteError && error.code === -32001)
  ) {
    return 'auth_required';
  }
  return 'cli_error';
}

async function defaultFetchCodexRateLimits(
  commandName: string,
  ctx: CodexFetchContext,
): Promise<unknown> {
  const resolved = await resolveCommand(commandName, ctx.env);
  const child = spawnSafe(resolved, ['app-server'], {
    cwd: ctx.cwd,
    env: ctx.env,
    stdin: 'pipe',
    timeoutMs: ctx.timeoutMs,
  });

  if (!child.stdout || !child.stdin) {
    await child.kill();
    throw new Error('codex app-server stdio pipes unavailable');
  }

  const peer = new JsonlPeer({
    input: child.stdout,
    output: child.stdin,
    omitJsonrpc: true,
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const withTimeout = <T>(promise: Promise<T>): Promise<T> =>
    new Promise<T>((resolvePromise, rejectPromise) => {
      timer = setTimeout(() => {
        rejectPromise(new Error(`Codex rateLimits read timed out after ${ctx.timeoutMs}ms`));
      }, ctx.timeoutMs);
      promise.then(
        (value) => {
          if (timer !== undefined) clearTimeout(timer);
          resolvePromise(value);
        },
        (err) => {
          if (timer !== undefined) clearTimeout(timer);
          rejectPromise(err);
        },
      );
    });

  try {
    await withTimeout(
      (async () => {
        await peer.request('initialize', {
          clientInfo: {
            name: 'harness-studio',
            title: 'Harness Studio',
            version: '0.1.0',
          },
          capabilities: {
            experimentalApi: false,
          },
        });
        peer.notify('initialized');
      })(),
    );
    return await withTimeout(peer.request('account/rateLimits/read', {}));
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    peer.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr?.destroy();
    await child.kill();
    let closeWaitTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        child.result.catch(() => undefined),
        new Promise<void>((resolveWait) => {
          closeWaitTimer = setTimeout(resolveWait, 250);
        }),
      ]);
    } finally {
      if (closeWaitTimer !== undefined) {
        clearTimeout(closeWaitTimer);
      }
    }
  }
}

/** Three-state quota reader for Codex (`codex app-server` `account/rateLimits/read`). */
export class CodexQuotaReader implements QuotaReader {
  readonly providerId = 'codex' as const;
  private readonly command: string;
  private readonly defaultPlan: PlanId;
  private readonly rawDir?: string;
  private readonly recordRawPayload?: QuotaReaderContext['recordRawPayload'];
  private readonly cwd: string;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly fetchRateLimits?: CodexRateLimitsFetcher;

  constructor(options: CodexQuotaReaderOptions = {}) {
    this.command = options.command ?? 'codex';
    this.defaultPlan = options.plan ?? 'unknown';
    this.rawDir = options.rawDir;
    this.recordRawPayload = options.recordRawPayload;
    this.cwd = options.cwd ?? process.cwd();
    this.baseEnv = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CODEX_TIMEOUT_MS;
    this.fetchRateLimits = options.fetchRateLimits;
  }

  async read(options: QuotaReadOptions = {}): Promise<QuotaReadResult> {
    const plan = options.plan ?? this.defaultPlan;
    const now = options.now ?? new Date();
    const readAt = now.toISOString();
    const lookupLastValid = buildLastValidLookup(options.previousWindows, options.lookupLastValid);
    const childEnv = buildChildEnv(options.env ?? this.baseEnv);

    try {
      const fetchCtx: CodexFetchContext = {
        cwd: options.cwd ?? this.cwd,
        env: childEnv,
        timeoutMs: this.timeoutMs,
      };
      const rawPayload = this.fetchRateLimits
        ? await this.fetchRateLimits(fetchCtx)
        : await defaultFetchCodexRateLimits(this.command, fetchCtx);

      return await parseCodexRateLimitsResponse(rawPayload, {
        ...options,
        plan,
        now,
        rawDir: options.rawDir ?? this.rawDir,
        recordRawPayload: options.recordRawPayload ?? this.recordRawPayload,
        lookupLastValid,
      });
    } catch (error) {
      const reason = classifyCodexError(error);
      return {
        providerId: 'codex',
        plan,
        windows: buildUnavailableWindows({
          providerId: 'codex',
          plan,
          specs: DEFAULT_CODEX_SPECS,
          reason,
          source: CODEX_QUOTA_SOURCE,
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

import {
  type PlanId,
  type ProviderSlug,
  type QuotaSnapshotValue,
  type QuotaWindow,
  QuotaWindowSchema,
  type RpcNotifications,
} from '@hs/protocol';
import type { QuotaRepo } from '../../db/repos/quota.js';
import type { JsonlPeerLike } from '../../proc/jsonl-peer.js';
import { ProviderRegistry } from '../../providers/registry.js';
import { parseClaudeRateLimitEvent } from './claude.js';
import { parseCodexRateLimitsNotification } from './codex.js';
import { applyLastValidToWindows, type LastValidLookup } from './normalize.js';
import type { QuotaReader, RawQuotaPayloadRecorder } from './reader.js';

export type QuotaUpdatedPayload = RpcNotifications['quota.updated'];
export type QuotaUpdatedListener = (payload: QuotaUpdatedPayload) => void;

export interface QuotaSchedulerOptions {
  quotaRepo: QuotaRepo;
  readers: Partial<Record<ProviderSlug, QuotaReader>>;
  registry?: ProviderRegistry;
  planByProvider?: Partial<Record<ProviderSlug, PlanId>>;
  rawDir?: string;
  recordRawPayload?: RawQuotaPayloadRecorder;
  pollIntervalMs?: number;
  onUpdated?: QuotaUpdatedListener;
  onError?: (providerId: ProviderSlug, error: Error) => void;
  now?: () => Date;
}

export interface QuotaRefreshOptions {
  force?: boolean;
}

const DEFAULT_POLL_INTERVAL_MS = 60_000;

/**
 * Coordinates three-state quota readers across Codex, Antigravity, and Claude:
 * - Persists every read and push notification into SQLite via `QuotaRepo`
 * - Preserves `lastValid` from `QuotaRepo` on failures/schema drift
 * - Wires Codex `account/rateLimits/updated` and Claude `rate_limit_event` push updates to `quota.updated`
 * - Manages a leak-free `start()` / `stop()` polling lifecycle
 */
export class QuotaScheduler {
  private readonly quotaRepo: QuotaRepo;
  readonly registry: ProviderRegistry;
  private readonly readers: ReadonlyMap<ProviderSlug, QuotaReader>;
  private readonly planByProvider: Partial<Record<ProviderSlug, PlanId>>;
  private readonly rawDir?: string;
  private recordRawPayload?: RawQuotaPayloadRecorder;
  private readonly pollIntervalMs: number;
  private readonly onError?: (providerId: ProviderSlug, error: Error) => void;
  private readonly now: () => Date;
  private readonly listeners = new Set<QuotaUpdatedListener>();
  private readonly unsubscribers: Array<() => void> = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollingInFlight = false;

  constructor(options: QuotaSchedulerOptions) {
    this.quotaRepo = options.quotaRepo;
    this.registry = options.registry ?? new ProviderRegistry(options.readers);
    this.readers = new Map(this.registry.readers());
    this.planByProvider = { ...options.planByProvider };
    this.rawDir = options.rawDir;
    this.recordRawPayload = options.recordRawPayload;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.onError = options.onError;
    this.now = options.now ?? (() => new Date());

    if (options.onUpdated) {
      this.listeners.add(options.onUpdated);
    }
  }

  onUpdated(listener: QuotaUpdatedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  attachRawRecorder(record: RawQuotaPayloadRecorder) {
    this.recordRawPayload ??= record;
  }

  list(provider?: ProviderSlug): QuotaWindow[] {
    return this.quotaRepo.listLatestWindows(provider, this.now().getTime());
  }

  async refresh(
    provider?: ProviderSlug,
    options: QuotaRefreshOptions = {},
  ): Promise<QuotaWindow[]> {
    const targets: ProviderSlug[] = provider ? [provider] : [...this.readers.keys()];

    const allUpdated: QuotaWindow[] = [];

    for (const providerId of targets) {
      const reader = this.readers.get(providerId);
      if (!reader) {
        continue;
      }

      try {
        const result = await reader.read({
          plan: this.planByProvider[providerId],
          force: options.force,
          now: this.now(),
          rawDir: this.rawDir,
          recordRawPayload: this.recordRawPayload,
          lookupLastValid: this.lookupLastValidFromRepo,
        });

        if (
          result.providerId !== providerId ||
          result.windows.some(
            (window) =>
              window.providerId !== providerId || !QuotaWindowSchema.safeParse(window).success,
          )
        )
          throw new Error('Quota reader returned an invalid provider or window.');
        if (providerId === 'codex' || result.plan !== 'unknown') {
          this.planByProvider[providerId] = result.plan;
        }

        const persisted = this.persistAndEmit(providerId, result.windows, result.fromCache);
        allUpdated.push(...persisted);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.onError?.(providerId, error);
      }
    }

    return allUpdated;
  }

  /** Handles an incoming Codex JSONL notification, emitting `quota.updated` on `account/rateLimits/updated`. */
  async handleCodexNotification(method: string, params: unknown): Promise<QuotaWindow[] | null> {
    if (method !== 'account/rateLimits/updated') {
      return null;
    }

    const parsed = await parseCodexRateLimitsNotification(params, {
      plan: this.planByProvider.codex,
      now: this.now(),
      rawDir: this.rawDir,
      recordRawPayload: this.recordRawPayload,
      lookupLastValid: this.lookupLastValidFromRepo,
    });

    this.planByProvider.codex = parsed.plan;

    return this.persistAndEmit('codex', parsed.windows, false);
  }

  /** Attaches a Codex `JsonlPeer` so push notifications immediately update SQLite and emit `quota.updated`. */
  attachCodexPeer(peer: Pick<JsonlPeerLike, 'onNotification'>): () => void {
    const unsubscribe = peer.onNotification((method, params) => {
      if (method !== 'account/rateLimits/updated') {
        return;
      }
      void this.handleCodexNotification(method, params).catch((err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        this.onError?.('codex', error);
      });
    });

    this.unsubscribers.push(unsubscribe);
    return () => {
      unsubscribe();
      const idx = this.unsubscribers.indexOf(unsubscribe);
      if (idx !== -1) {
        this.unsubscribers.splice(idx, 1);
      }
    };
  }

  /** Handles a passive Claude stream `rate_limit_event`, persisting and emitting `quota.updated`. */
  async handleClaudeRateLimitEvent(event: unknown): Promise<QuotaWindow[] | null> {
    const parsed = await parseClaudeRateLimitEvent(event, {
      plan: this.planByProvider.claude,
      now: this.now(),
      rawDir: this.rawDir,
      recordRawPayload: this.recordRawPayload,
      lookupLastValid: this.lookupLastValidFromRepo,
    });

    return this.persistAndEmit('claude', parsed.windows, false);
  }

  start(): void {
    if (this.pollTimer !== null) {
      return;
    }
    this.pollTimer = setInterval(() => {
      if (this.pollingInFlight) {
        return;
      }
      this.pollingInFlight = true;
      void this.refresh().finally(() => {
        this.pollingInFlight = false;
      });
    }, this.pollIntervalMs);
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    while (this.unsubscribers.length > 0) {
      const unsubscribe = this.unsubscribers.pop();
      unsubscribe?.();
    }
  }

  private readonly lookupLastValidFromRepo: LastValidLookup = (
    providerId: ProviderSlug,
    bucket: string,
    window: string,
  ): QuotaSnapshotValue | null => {
    const row = this.quotaRepo.lastValid(providerId, bucket, window);
    if (!row) {
      return null;
    }
    return {
      usedPct: row.usedPct,
      remainingFraction: row.remainingFraction,
      resetsAt: row.resetsAt,
      readAt: row.readAt,
    };
  };

  private persistAndEmit(
    providerId: ProviderSlug,
    windows: readonly QuotaWindow[],
    fromCache: boolean,
  ): QuotaWindow[] {
    const enriched = applyLastValidToWindows(windows, this.lookupLastValidFromRepo);

    if (!fromCache) {
      for (const window of enriched) {
        this.quotaRepo.insertSnapshot({
          providerId: window.providerId,
          plan: window.plan,
          bucket: window.bucket,
          window: window.window,
          state: window.state,
          usedPct: window.usedPct,
          remainingFraction: window.remainingFraction,
          resetsAt: window.resetsAt,
          readAt: window.readAt ?? this.now().toISOString(),
          reason: window.reason,
          source: window.source,
          rawRef: window.rawRef,
        });
      }
    }

    const payload: QuotaUpdatedPayload = {
      kind: 'delta',
      providerId,
      windows: enriched,
    };

    for (const listener of this.listeners) {
      listener(payload);
    }

    return enriched;
  }
}

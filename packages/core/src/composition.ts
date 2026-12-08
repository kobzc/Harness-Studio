import type { ProviderId } from '@hs/protocol';
import { ensureHarnessDirs, type HarnessPaths, resolveHarnessPaths } from './config/paths.js';
import type { Repositories } from './db/repos/index.js';
import { type DatabaseHandle, openDatabase } from './db/sqlite.js';
import { initializeCoreDatabase } from './rpc/methods.js';
import { AntigravityQuotaReader } from './telemetry/quota/antigravity.js';
import { ClaudeQuotaReader } from './telemetry/quota/claude.js';
import { CodexQuotaReader } from './telemetry/quota/codex.js';
import type { QuotaReader } from './telemetry/quota/reader.js';
import { QuotaScheduler } from './telemetry/quota/scheduler.js';

export type QuotaReaders = Partial<Record<ProviderId, QuotaReader>>;

/**
 * Background quota polling interval of the composed core (5 min). Every poll spawns the
 * zero-turn read CLIs, so it stays coarse; a manual `quota.refresh` is always immediate.
 */
export const DEFAULT_QUOTA_POLL_INTERVAL_MS = 300_000;

export interface CoreCompositionOptions {
  dataDir?: string;
  pipePath?: string;
  tokenPath?: string;
  /**
   * Quota readers to wire into the scheduler. When omitted, the three real M0 readers
   * (Codex app-server, Claude `/usage`, Antigravity `/usage`) are used. Tests and the
   * fixture-driven E2E must always inject readers; real CLIs only run under `HS_E2E_REAL_CLI=1`.
   */
  readers?: QuotaReaders;
  /** Background polling interval; defaults to {@link DEFAULT_QUOTA_POLL_INTERVAL_MS}. */
  pollIntervalMs?: number;
  /** Sink for diagnostic lines (newline-terminated). Defaults to `process.stderr`. */
  log?: (line: string) => void;
}

export interface CoreComposition {
  readonly paths: HarnessPaths;
  readonly db: DatabaseHandle;
  readonly repos: Repositories;
  readonly schemaVersion: number;
  readonly readers: QuotaReaders;
  readonly pollIntervalMs: number;
  readonly quotaScheduler: QuotaScheduler;
  /** Stops the scheduler and closes the database. Idempotent. */
  close(): void;
}

/** Builds the three real quota readers for the given Harness Studio paths. Spawns nothing. */
export function createDefaultQuotaReaders(paths: HarnessPaths): QuotaReaders {
  return {
    codex: new CodexQuotaReader({ rawDir: paths.rawDir }),
    claude: new ClaudeQuotaReader({ inboxDir: paths.inboxDir }),
    antigravity: new AntigravityQuotaReader(),
  };
}

/**
 * Composition root of the `@hs/core` daemon: opens and migrates the database, builds the
 * repositories and a `QuotaScheduler` wired to the quota readers. Reader failures are logged,
 * never thrown, so a broken CLI can never take the core down.
 */
export function createCoreComposition(options: CoreCompositionOptions = {}): CoreComposition {
  const log = options.log ?? ((line: string) => void process.stderr.write(line));
  const paths = resolveHarnessPaths({
    dataDir: options.dataDir,
    pipePath: options.pipePath,
    tokenPath: options.tokenPath,
  });
  ensureHarnessDirs(paths);

  const db = openDatabase(paths.dbPath);
  let init: ReturnType<typeof initializeCoreDatabase>;
  try {
    init = initializeCoreDatabase(db);
  } catch (err) {
    db.close();
    throw err;
  }

  const readers = options.readers ?? createDefaultQuotaReaders(paths);
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_QUOTA_POLL_INTERVAL_MS;
  const quotaScheduler = new QuotaScheduler({
    quotaRepo: init.repos.quota,
    readers,
    rawDir: paths.rawDir,
    pollIntervalMs,
    onError(providerId, error) {
      log(`[harness-core] quota ${providerId}: ${error.message}\n`);
    },
  });

  let closed = false;
  return {
    paths,
    db,
    repos: init.repos,
    schemaVersion: init.schemaVersion,
    readers,
    pollIntervalMs,
    quotaScheduler,
    close(): void {
      if (closed) {
        return;
      }
      closed = true;
      quotaScheduler.stop();
      db.close();
    },
  };
}

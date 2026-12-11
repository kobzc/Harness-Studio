import { join } from 'node:path';
import type { PlanId, ProviderSlug, QuotaSnapshotValue, QuotaWindow } from '@hs/protocol';
import { ulid } from 'ulid';
import { resolveHarnessPaths } from '../../config/paths.js';
import { NdjsonRecorder, type NdjsonRecorderOptions } from '../../raw/ndjson-recorder.js';
import { extractLastValid, type LastValidLookup } from './normalize.js';

export type RawQuotaPayloadRecorder = (params: RecordRawQuotaPayloadParams) => Promise<string>;

export interface RecordRawQuotaPayloadParams {
  rawDir?: string;
  providerId: ProviderSlug;
  kind: string;
  rawPayload: unknown;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => number;
}

export interface QuotaReadOptions {
  plan?: PlanId;
  force?: boolean;
  now?: Date;
  rawDir?: string;
  recordRawPayload?: RawQuotaPayloadRecorder;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  previousWindows?: readonly QuotaWindow[];
  lookupLastValid?: LastValidLookup;
}

export interface QuotaReadResult {
  providerId: ProviderSlug;
  plan: PlanId;
  windows: QuotaWindow[];
  fromCache: boolean;
  rawRef: string | null;
}

export interface QuotaReaderContext {
  plan?: PlanId;
  rawDir?: string;
  recordRawPayload?: RawQuotaPayloadRecorder;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface QuotaReader {
  readonly providerId: ProviderSlug;
  read(options?: QuotaReadOptions): Promise<QuotaReadResult>;
  invalidateCache?(): void;
}

function serializeRawPayload(rawPayload: unknown): string {
  if (typeof rawPayload === 'string') {
    return rawPayload;
  }
  try {
    return JSON.stringify(rawPayload);
  } catch {
    return String(rawPayload);
  }
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]+/g, '-');
  return cleaned.length > 0 ? cleaned : 'drift';
}

/**
 * Persists a raw quota payload (e.g. on `schema_drift`) as redacted D.6 NDJSON via `NdjsonRecorder`
 * and returns its file path as `rawRef`.
 */
export async function recordRawQuotaPayload(
  params: RecordRawQuotaPayloadParams,
  recording?: NdjsonRecorderOptions,
): Promise<string> {
  const baseDir =
    params.rawDir && params.rawDir.trim().length > 0
      ? params.rawDir
      : resolveHarnessPaths({ env: params.env }).rawDir;

  const fileName = `${sanitizeSegment(params.providerId)}-${sanitizeSegment(params.kind)}-${ulid()}.ndjson`;
  const filePath = join(baseDir, 'quota', fileName);
  const recorder = new NdjsonRecorder(filePath, { ...recording, now: params.now });

  const serialized = serializeRawPayload(params.rawPayload);
  const lines = serialized.split(/\r?\n/);
  if (lines.length === 0) {
    recorder.record('in', '');
  } else {
    for (const line of lines) {
      recorder.record('in', line);
    }
  }

  await recorder.close();
  return filePath;
}

/**
 * Builds a unified `LastValidLookup` that checks `previousWindows` first and falls back to `fallback`.
 */
export function buildLastValidLookup(
  previousWindows?: readonly QuotaWindow[],
  fallback?: LastValidLookup,
): LastValidLookup {
  const map = new Map<string, QuotaSnapshotValue>();

  if (previousWindows) {
    for (const window of previousWindows) {
      const valid = extractLastValid(window);
      if (valid) {
        map.set(`${window.providerId}\u0000${window.bucket}\u0000${window.window}`, valid);
      }
    }
  }

  return (providerId: ProviderSlug, bucket: string, window: string): QuotaSnapshotValue | null => {
    const key = `${providerId}\u0000${bucket}\u0000${window}`;
    const fromPrevious = map.get(key);
    if (fromPrevious) {
      return fromPrevious;
    }
    const fromFallback = fallback?.(providerId, bucket, window);
    return extractLastValid(fromFallback);
  };
}

/** Persists a drift/error payload using either an injected recorder or `recordRawQuotaPayload`. */
export async function saveDriftRawRef(
  params: RecordRawQuotaPayloadParams,
  injectedRecorder?: RawQuotaPayloadRecorder,
): Promise<string> {
  if (injectedRecorder) {
    return injectedRecorder(params);
  }
  return recordRawQuotaPayload(params);
}

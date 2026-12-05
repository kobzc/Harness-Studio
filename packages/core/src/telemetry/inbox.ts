import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveHarnessPaths } from '../config/paths.js';
import { isPlainObject, readString } from './shared.js';

const STATUSLINE_FILE_RE = /^statusline-.*\.ndjson$/i;

export interface StatusLineInboxEntry {
  readonly t: string;
  readonly timestampMs: number;
  readonly payload: Record<string, unknown>;
  readonly sessionId: string | null;
  readonly sourceFile: string;
  readonly lineNumber: number;
}

export interface ReadStatusLineInboxOptions {
  inboxDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

export interface StatusLineInboxReadResult {
  readonly inboxDir: string;
  readonly filesRead: number;
  readonly skippedLines: number;
  readonly entries: StatusLineInboxEntry[];
  readonly latest: StatusLineInboxEntry | null;
  readonly latestWithRateLimits: StatusLineInboxEntry | null;
  readonly latestBySession: Record<string, StatusLineInboxEntry>;
}

/** Returns true when a statusLine inbox entry carries a non-null `rate_limits` field. */
export function hasStatusLineRateLimits(entry: StatusLineInboxEntry): boolean {
  return (
    Object.hasOwn(entry.payload, 'rate_limits') &&
    entry.payload.rate_limits !== undefined &&
    entry.payload.rate_limits !== null
  );
}

function resolveInboxDirPath(options?: ReadStatusLineInboxOptions): string {
  const explicit = options?.inboxDir?.trim();
  if (explicit) {
    return explicit;
  }
  return resolveHarnessPaths({ env: options?.env }).inboxDir;
}

function parseEntryTimestamp(raw: unknown): { iso: string; ms: number } | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : { iso: date.toISOString(), ms: date.getTime() };
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) {
      return null;
    }
    return { iso: raw.trim(), ms };
  }
  return null;
}

function parseStatusLineRecord(
  rawLine: string,
  sourceFile: string,
  lineNumber: number,
): StatusLineInboxEntry | null {
  const trimmed = rawLine.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) {
    return null;
  }

  const ts = parseEntryTimestamp(parsed.t);
  if (!ts || !isPlainObject(parsed.payload)) {
    return null;
  }

  const sessionId =
    readString(parsed.payload.session_id) ?? readString(parsed.payload.sessionId) ?? null;

  return {
    t: ts.iso,
    timestampMs: ts.ms,
    payload: parsed.payload,
    sessionId,
    sourceFile,
    lineNumber,
  };
}

function compareEntries(a: StatusLineInboxEntry, b: StatusLineInboxEntry): number {
  if (a.timestampMs !== b.timestampMs) {
    return a.timestampMs - b.timestampMs;
  }
  if (a.sourceFile !== b.sourceFile) {
    return a.sourceFile.localeCompare(b.sourceFile);
  }
  return a.lineNumber - b.lineNumber;
}

/** Lists `statusline-*.ndjson` files in `inboxDir` sorted by filename. */
export async function listStatusLineFiles(inboxDir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(inboxDir);
  } catch {
    return [];
  }

  return entries
    .filter((name) => STATUSLINE_FILE_RE.test(name))
    .sort()
    .map((name) => join(inboxDir, name));
}

/** Parses raw NDJSON text from a `statusline-*.ndjson` file, skipping malformed or partial lines. */
export function parseStatusLineNdjson(
  content: string,
  sourceFile: string,
): { entries: StatusLineInboxEntry[]; skippedLines: number } {
  const entries: StatusLineInboxEntry[] = [];
  let skippedLines = 0;

  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    if (line.trim().length === 0) {
      continue;
    }
    const parsed = parseStatusLineRecord(line, sourceFile, idx + 1);
    if (parsed) {
      entries.push(parsed);
    } else {
      skippedLines += 1;
    }
  }

  return { entries, skippedLines };
}

/**
 * Reads all `statusline-*.ndjson` files from the Harness Studio inbox directory, ignoring malformed
 * or truncated lines and returning chronologically sorted entries plus latest snapshots globally and per session.
 */
export async function readStatusLineInbox(
  options?: ReadStatusLineInboxOptions,
): Promise<StatusLineInboxReadResult> {
  const inboxDir = resolveInboxDirPath(options);
  const files = await listStatusLineFiles(inboxDir);
  const allEntries: StatusLineInboxEntry[] = [];
  let skippedLines = 0;
  let filesRead = 0;

  for (const filePath of files) {
    let content: string;
    try {
      content = await readFile(filePath, 'utf8');
    } catch {
      continue;
    }
    filesRead += 1;
    const parsed = parseStatusLineNdjson(content, filePath);
    allEntries.push(...parsed.entries);
    skippedLines += parsed.skippedLines;
  }

  allEntries.sort(compareEntries);

  const latestBySession: Record<string, StatusLineInboxEntry> = {};
  for (const entry of allEntries) {
    if (entry.sessionId !== null) {
      latestBySession[entry.sessionId] = entry;
    }
  }

  let latestWithRateLimits: StatusLineInboxEntry | null = null;
  for (let idx = allEntries.length - 1; idx >= 0; idx -= 1) {
    const candidate = allEntries[idx];
    if (candidate && hasStatusLineRateLimits(candidate)) {
      latestWithRateLimits = candidate;
      break;
    }
  }

  return {
    inboxDir,
    filesRead,
    skippedLines,
    entries: allEntries,
    latest: allEntries.length > 0 ? (allEntries[allEntries.length - 1] ?? null) : null,
    latestWithRateLimits,
    latestBySession,
  };
}

interface TailFileState {
  offset: number;
  partial: string;
  lineNumber: number;
}

/**
 * Incrementally tails `statusline-*.ndjson` files in the Harness Studio inbox directory,
 * buffering incomplete trailing lines until a newline finishes the write and resetting cleanly on truncation.
 */
export class StatusLineInboxTailer {
  readonly inboxDir: string;
  private readonly fileStates = new Map<string, TailFileState>();
  private latestEntry: StatusLineInboxEntry | null = null;
  private readonly latestBySession = new Map<string, StatusLineInboxEntry>();

  constructor(options?: ReadStatusLineInboxOptions) {
    this.inboxDir = resolveInboxDirPath(options);
  }

  async poll(): Promise<StatusLineInboxEntry[]> {
    const files = await listStatusLineFiles(this.inboxDir);
    const activeFiles = new Set(files);
    for (const tracked of this.fileStates.keys()) {
      if (!activeFiles.has(tracked)) {
        this.fileStates.delete(tracked);
      }
    }

    const newlyRead: StatusLineInboxEntry[] = [];

    for (const filePath of files) {
      let info: Awaited<ReturnType<typeof stat>>;
      try {
        info = await stat(filePath);
      } catch {
        continue;
      }

      if (!info.isFile()) {
        continue;
      }

      let state = this.fileStates.get(filePath);
      if (!state || info.size < state.offset) {
        state = { offset: 0, partial: '', lineNumber: 0 };
        this.fileStates.set(filePath, state);
      }

      const bytesToRead = info.size - state.offset;
      if (bytesToRead <= 0) {
        continue;
      }

      let chunk = '';
      const fh = await open(filePath, 'r');
      try {
        const buffer = Buffer.alloc(bytesToRead);
        const { bytesRead } = await fh.read(buffer, 0, bytesToRead, state.offset);
        state.offset += bytesRead;
        chunk = buffer.subarray(0, bytesRead).toString('utf8');
      } finally {
        await fh.close();
      }

      const combined = state.partial + chunk;
      const lines = combined.split('\n');
      state.partial = lines.pop() ?? '';

      for (const rawLine of lines) {
        state.lineNumber += 1;
        const cleaned = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        const parsed = parseStatusLineRecord(cleaned, filePath, state.lineNumber);
        if (parsed) {
          newlyRead.push(parsed);
        }
      }
    }

    newlyRead.sort(compareEntries);
    for (const entry of newlyRead) {
      if (!this.latestEntry || compareEntries(this.latestEntry, entry) <= 0) {
        this.latestEntry = entry;
      }
      if (entry.sessionId !== null) {
        const prev = this.latestBySession.get(entry.sessionId);
        if (!prev || compareEntries(prev, entry) <= 0) {
          this.latestBySession.set(entry.sessionId, entry);
        }
      }
    }

    return newlyRead;
  }

  getLatest(sessionId?: string): StatusLineInboxEntry | null {
    if (sessionId !== undefined) {
      return this.latestBySession.get(sessionId) ?? null;
    }
    return this.latestEntry;
  }

  reset(): void {
    this.fileStates.clear();
    this.latestEntry = null;
    this.latestBySession.clear();
  }
}

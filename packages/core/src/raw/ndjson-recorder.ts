import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { redact } from './redact.js';

export type RecordingDirection = 'in' | 'out' | 'err';

export interface RecordedEntry {
  t: number;
  dir: RecordingDirection;
  line: string;
}

export interface NdjsonRecorderOptions {
  now?: () => number;
}

/**
 * Records raw stream lines to an NDJSON file in D.6 format (`{ t, dir, line }`)
 * after redacting secrets and PII via `redact()`.
 */
export class NdjsonRecorder {
  private readonly stream: WriteStream;
  private readonly now: () => number;
  private readonly startedAt: number;
  private closePromise: Promise<void> | null = null;
  private closed = false;

  constructor(filePath: string, opts?: NdjsonRecorderOptions) {
    mkdirSync(dirname(filePath), { recursive: true });
    this.now = opts?.now ?? Date.now;
    this.startedAt = this.now();
    this.stream = createWriteStream(filePath, {
      flags: 'w',
      encoding: 'utf8',
    });
  }

  record(dir: RecordingDirection, line: string): void {
    if (this.closed) {
      return;
    }
    const entry: RecordedEntry = {
      t: Math.max(0, Math.round(this.now() - this.startedAt)),
      dir,
      line: redact(line),
    };
    this.stream.write(`${JSON.stringify(entry)}\n`);
  }

  close(): Promise<void> {
    if (this.closePromise) {
      return this.closePromise;
    }
    this.closed = true;

    this.closePromise = new Promise<void>((resolve, reject) => {
      if (this.stream.closed) {
        resolve();
        return;
      }

      const onError = (err: Error): void => {
        this.stream.off('close', onClose);
        reject(err);
      };

      const onClose = (): void => {
        this.stream.off('error', onError);
        resolve();
      };

      this.stream.once('error', onError);
      this.stream.once('close', onClose);
      this.stream.end();
    });

    return this.closePromise;
  }
}

/** Reads and parses a D.6 NDJSON recording file back into typed entries. */
export async function readRecording(file: string): Promise<RecordedEntry[]> {
  const raw = await readFile(file, 'utf8');
  const entries: RecordedEntry[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    const parsed = JSON.parse(line) as Partial<RecordedEntry>;
    if (
      typeof parsed.t !== 'number' ||
      (parsed.dir !== 'in' && parsed.dir !== 'out' && parsed.dir !== 'err') ||
      typeof parsed.line !== 'string'
    ) {
      throw new Error(`Invalid NDJSON recording entry in ${file}`);
    }
    entries.push({
      t: parsed.t,
      dir: parsed.dir,
      line: parsed.line,
    });
  }

  return entries;
}

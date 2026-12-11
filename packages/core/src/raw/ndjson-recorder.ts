import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { redact } from './redact.js';

export type RecordingDirection = 'in' | 'out' | 'err';

export interface RecordedEntry {
  t: number;
  dir: RecordingDirection;
  line: string;
}

export interface NdjsonRecorderOptions {
  now?: () => number;
  segmentBytes?: number;
  recordingBytes?: number;
  queueBytes?: number;
  onPressure?: (code: string) => void;
  onSegment?: (path: string) => void;
  createStream?: (path: string) => WriteStream;
}

/** Redacted D.6 recorder with bounded backpressure and required-frame failure. */
export class NdjsonRecorder {
  private readonly base: string;
  private readonly options: NdjsonRecorderOptions;
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly queue: string[] = [];
  private queuedBytes = 0;
  private acceptedBytes = 0;
  private segmentSize = 0;
  private index = 0;
  private dropped = 0;
  private stream: WriteStream | null = null;
  private path = '';
  private blocked = false;
  private closing = false;
  private failure: Error | null = null;
  private completion?: Promise<void>;
  private settled?: () => void;

  constructor(filePath: string, options: NdjsonRecorderOptions = {}) {
    mkdirSync(dirname(filePath), { recursive: true });
    this.base = filePath;
    this.options = options;
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.openSegment();
  }

  private openSegment() {
    try {
      const path =
        this.index === 0 ? this.base : `${this.base}.part-${String(this.index).padStart(4, '0')}`;
      const stream =
        this.options.createStream?.(path) ??
        createWriteStream(path, { flags: 'wx', encoding: 'utf8' });
      this.path = path;
      this.stream = stream;
      stream.on('error', (error) => this.fail(error));
      stream.on('drain', () => {
        this.blocked = false;
        this.pump();
      });
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    this.queue.length = 0;
    const code = (error as NodeJS.ErrnoException).code ?? 'recording_failed';
    this.options.onPressure?.(code.toLowerCase());
    this.stream?.destroy();
    this.settled?.();
  }

  private wire(dir: RecordingDirection, line: string) {
    return `${JSON.stringify({ t: Math.max(0, Math.round(this.now() - this.startedAt)), dir, line: redact(line) })}\n`;
  }

  record(dir: RecordingDirection, line: string, verbose = false): void {
    if (this.closing || this.failure) return;
    const wire = this.wire(dir, line);
    const size = Buffer.byteLength(wire);
    const queueBound = this.options.queueBytes ?? 2_097_152;
    const recordingBound = this.options.recordingBytes ?? 100_000_000;
    if (
      size > (this.options.segmentBytes ?? 25_000_000) ||
      this.queuedBytes + size > queueBound ||
      this.acceptedBytes + size > recordingBound
    ) {
      if (verbose) {
        if (this.dropped++ === 0) this.options.onPressure?.('recording_partial');
        return;
      }
      this.fail(
        Object.assign(new Error('Required recording data exceeded the available budget.'), {
          code: 'RECORDING_REQUIRED',
        }),
      );
      return;
    }
    this.queue.push(wire);
    this.queuedBytes += size;
    this.acceptedBytes += size;
    this.pump();
  }

  private pump() {
    const stream = this.stream;
    if (!stream || this.blocked || this.failure) return;
    while (this.queue.length) {
      const next = this.queue[0] ?? '';
      const bytes = Buffer.byteLength(next);
      if (
        this.segmentSize > 0 &&
        this.segmentSize + bytes > (this.options.segmentBytes ?? 25_000_000)
      ) {
        this.closeSegment(true);
        return;
      }
      this.queue.shift();
      this.queuedBytes -= bytes;
      this.segmentSize += bytes;
      if (!stream.write(next)) {
        this.blocked = true;
        return;
      }
    }
    if (this.closing) this.closeSegment(false);
  }

  private closeSegment(rotate: boolean) {
    const stream = this.stream;
    const path = this.path;
    this.stream = null;
    stream?.once('close', () => {
      if (this.failure) return;
      try {
        this.options.onSegment?.(path);
        if (rotate) {
          this.index++;
          this.segmentSize = 0;
          this.openSegment();
          this.pump();
        } else {
          this.settled?.();
        }
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    stream?.end();
  }

  close(): Promise<void> {
    if (this.completion) return this.completion;
    if (this.dropped && !this.failure) {
      const marker = this.wire('err', JSON.stringify({ dropped_verbose_lines: this.dropped }));
      this.queue.push(marker);
      this.queuedBytes += Buffer.byteLength(marker);
    }
    this.closing = true;
    this.completion = new Promise<void>((resolve, reject) => {
      this.settled = () => (this.failure ? reject(this.failure) : resolve());
      if (this.failure) this.settled();
      else this.pump();
    });
    return this.completion;
  }
}

/** Reads D.6 entries from the original file and its contiguous, numbered segments. */
export async function readRecording(file: string): Promise<RecordedEntry[]> {
  const dir = dirname(file);
  const prefix = `${basename(file)}.part-`;
  const segments = (await readdir(dir))
    .filter((item) => item.startsWith(prefix) && /^\d{4}$/.test(item.slice(prefix.length)))
    .sort();
  const entries: RecordedEntry[] = [];
  for (const path of [file, ...segments.map((item) => join(dir, item))]) {
    const raw = await readFile(path, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parsed = JSON.parse(line) as Partial<RecordedEntry>;
      if (
        typeof parsed.t !== 'number' ||
        (parsed.dir !== 'in' && parsed.dir !== 'out' && parsed.dir !== 'err') ||
        typeof parsed.line !== 'string'
      )
        throw new Error(`Invalid NDJSON recording entry in ${path}`);
      entries.push({ t: parsed.t, dir: parsed.dir, line: parsed.line });
    }
  }
  return entries;
}

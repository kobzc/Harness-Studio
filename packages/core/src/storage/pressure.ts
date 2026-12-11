import { statfsSync } from 'node:fs';
import { OperationError } from '../runs/errors.js';

export interface StoragePressureSignal {
  code: string;
  at: string;
  freeBytes: number | null;
}

export class StoragePressure {
  private readonly root: string;
  private readonly notify: (signal: StoragePressureSignal) => void;
  private latest: StoragePressureSignal | null = null;

  constructor(root: string, notify: (signal: StoragePressureSignal) => void = () => undefined) {
    this.root = root;
    this.notify = notify;
  }

  report(code: string, freeBytes: number | null = null) {
    if (this.latest?.code === code && Date.now() - Date.parse(this.latest.at) < 15_000) return;
    this.latest = { code, at: new Date().toISOString(), freeBytes };
    this.notify(this.latest);
  }

  status() {
    return this.latest;
  }

  failure(error: unknown) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (
      code === 'ENOSPC' ||
      code === 'SQLITE_FULL' ||
      (error instanceof Error && /database or disk is full/i.test(error.message))
    )
      this.report('enospc');
  }

  assertWritable() {
    let freeBytes: number;
    try {
      const volume = statfsSync(this.root);
      freeBytes = volume.bavail * volume.bsize;
    } catch {
      throw new OperationError('STORAGE_UNAVAILABLE', 'Available storage could not be measured.');
    }
    if (freeBytes < 100_000_000) {
      this.report('enospc', freeBytes);
      throw new OperationError('STORAGE_DISK_PRESSURE', 'Free storage before starting new work.');
    }
  }
}

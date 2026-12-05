import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const STDIN_READ_TIMEOUT_MS = 100;
const HARD_EXIT_TIMEOUT_MS = 220;
const MAX_STDIN_BYTES = 1024 * 1024;

let finalized = false;
let stdoutWritten = false;

function resolveInboxDir() {
  const override = process.env.HS_INBOX_DIR?.trim();
  if (override) {
    return override;
  }
  const localAppData = process.env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local');
  return join(localAppData, 'HarnessStudio', 'inbox');
}

function parsePayload(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function formatRateLimitPart(label, entry) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  if (typeof entry.used_percentage === 'number' && Number.isFinite(entry.used_percentage)) {
    return `${label}:${Math.round(entry.used_percentage)}%`;
  }
  if (typeof entry.utilization === 'number' && Number.isFinite(entry.utilization)) {
    const pct = entry.utilization <= 1 ? entry.utilization * 100 : entry.utilization;
    return `${label}:${Math.round(pct)}%`;
  }
  return null;
}

function formatStatusLine(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'HS ok';
  }
  const parts = [];
  const model = payload.model;
  if (typeof model === 'string' && model.trim().length > 0) {
    parts.push(model.trim());
  } else if (model && typeof model === 'object') {
    const label =
      (typeof model.display_name === 'string' && model.display_name.trim()) ||
      (typeof model.id === 'string' && model.id.trim());
    if (label) {
      parts.push(label);
    }
  }

  const rateLimits = payload.rate_limits;
  if (rateLimits && typeof rateLimits === 'object') {
    const fiveHour = formatRateLimitPart('5h', rateLimits.five_hour);
    const sevenDay = formatRateLimitPart('7d', rateLimits.seven_day);
    if (fiveHour) {
      parts.push(fiveHour);
    }
    if (sevenDay) {
      parts.push(sevenDay);
    }
  }

  const ctxPct = payload.context_window?.used_percentage;
  if (typeof ctxPct === 'number' && Number.isFinite(ctxPct)) {
    parts.push(`ctx:${Math.round(ctxPct)}%`);
  }

  if (parts.length === 0) {
    return 'HS ok';
  }

  const line = `HS ${parts.join(' | ')}`.replace(/[\r\n]+/g, ' ');
  return line.length > 96 ? `${line.slice(0, 93)}...` : line;
}

function writeLineAndExit(line) {
  if (!stdoutWritten) {
    stdoutWritten = true;
    try {
      process.stdout.write(`${line}\n`, () => {
        process.exit(0);
      });
      return;
    } catch {
      // Fail-open below.
    }
  }
  process.exit(0);
}

function finalize(rawInput) {
  if (finalized) {
    return;
  }
  finalized = true;
  clearTimeout(readTimer);
  clearTimeout(hardExitTimer);

  try {
    process.stdin.destroy();
  } catch {
    // Ignore stdin destroy errors.
  }

  const payload = parsePayload(rawInput);
  try {
    const inboxDir = resolveInboxDir();
    mkdirSync(inboxDir, { recursive: true });
    const entry = {
      t: new Date().toISOString(),
      payload,
    };
    const filePath = join(inboxDir, `statusline-${process.pid}.ndjson`);
    appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Fail-open: never block Claude statusLine rendering on disk/env errors.
  }

  writeLineAndExit(formatStatusLine(payload));
}

const hardExitTimer = setTimeout(() => {
  writeLineAndExit('HS ok');
}, HARD_EXIT_TIMEOUT_MS);
hardExitTimer.unref();

const chunks = [];
let totalBytes = 0;

const readTimer = setTimeout(() => {
  finalize(Buffer.concat(chunks).toString('utf8'));
}, STDIN_READ_TIMEOUT_MS);
readTimer.unref();

if (process.stdin.isTTY) {
  finalize('');
} else {
  try {
    process.stdin.on('data', (chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      if (totalBytes < MAX_STDIN_BYTES) {
        const remaining = MAX_STDIN_BYTES - totalBytes;
        const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
        chunks.push(slice);
        totalBytes += slice.length;
      }
    });
    process.stdin.on('end', () => {
      finalize(Buffer.concat(chunks).toString('utf8'));
    });
    process.stdin.on('error', () => {
      finalize(Buffer.concat(chunks).toString('utf8'));
    });
    process.stdin.resume();
  } catch {
    finalize('');
  }
}

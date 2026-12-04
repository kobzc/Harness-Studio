import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChildEnv, getEnvValue, isDeniedEnvKey, redact } from '@hs/core';

export const SANDBOX_DIR = 'C:\\hs-poc\\sandbox';
export const EVIDENCE_ROOT = 'C:\\hs-poc\\evidence';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WIN_VAR_RE = /%([A-Za-z0-9_]+)%/g;

/** Returns the local calendar date formatted as `YYYY-MM-DD`. */
export function localIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Validates `YYYY-MM-DD` (defaulting to today's local date) and returns
 * the deterministic M0 evidence directory path (`C:\hs-poc\evidence\<date>`).
 */
export function evidenceDir(date?: string): string {
  const resolvedDate = date ?? localIsoDate();
  const match = DATE_RE.exec(resolvedDate);
  if (!match) {
    throw new Error(`Invalid evidence date "${resolvedDate}": expected YYYY-MM-DD`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${resolvedDate}"`);
  }

  return join(EVIDENCE_ROOT, resolvedDate);
}

/** Expands `%VAR%` placeholders using non-denied environment values. */
export function expandWindowsVars(
  value: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return value.replace(WIN_VAR_RE, (full, varName: string) => {
    if (isDeniedEnvKey(varName)) {
      return full;
    }
    const resolved = getEnvValue(env, varName);
    return resolved ?? full;
  });
}

function splitPathList(rawPath: string | undefined): string[] {
  if (!rawPath) {
    return [];
  }
  return rawPath
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0);
}

/** Reads and expands Windows User `PATH` entries from `HKCU\Environment` when available. */
export function readWindowsUserPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  if (process.platform !== 'win32') {
    return [];
  }

  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Environment', '/v', 'Path'], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
    });
    const match = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(output);
    if (!match?.[1]) {
      return [];
    }
    const expanded = expandWindowsVars(match[1].trim(), env);
    return splitPathList(expanded);
  } catch {
    return [];
  }
}

/** Merges PATH lists while preserving order and deduplicating entries. */
export function mergePathEntries(
  basePath: string | undefined,
  extraEntries: readonly string[],
): string {
  const caseInsensitive = process.platform === 'win32';
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const entry of [...splitPathList(basePath), ...extraEntries]) {
    const normalized = entry.trim().replace(/^"(.*)"$/, '$1');
    if (normalized.length === 0) {
      continue;
    }
    const key = caseInsensitive ? normalized.toLowerCase() : normalized;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(normalized);
    }
  }

  return merged.join(delimiter);
}

export interface BuildSafeCliEnvOptions {
  extra?: Record<string, string>;
  base?: NodeJS.ProcessEnv;
  userPathEntries?: readonly string[];
  includeUserPath?: boolean;
}

/**
 * Builds a sanitized child environment via `buildChildEnv` (allowlist + denylist)
 * and appends Windows User `PATH` directories unless `extra` overrides `PATH`.
 */
export function buildSafeCliEnv(options: BuildSafeCliEnvOptions = {}): Record<string, string> {
  const base = options.base ?? process.env;
  const result = buildChildEnv(base, options.extra);
  const explicitExtraPath = options.extra
    ? Object.keys(options.extra).some((key) => key.toLowerCase() === 'path')
    : false;

  if (options.includeUserPath === false || explicitExtraPath) {
    return result;
  }

  const userEntries = options.userPathEntries ?? readWindowsUserPath(base);
  if (userEntries.length === 0) {
    return result;
  }

  const currentPath = getEnvValue(result, 'PATH');
  const merged = mergePathEntries(currentPath, userEntries);
  if (merged.length === 0) {
    return result;
  }

  if (process.platform === 'win32') {
    for (const key of Object.keys(result)) {
      if (key.toLowerCase() === 'path' && key !== 'PATH') {
        delete result[key];
      }
    }
  }
  result.PATH = merged;
  return result;
}

/** Redacts every line of text and writes it atomically to an evidence file. */
export async function writeEvidenceText(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const redacted = content
    .split('\n')
    .map((line) => redact(line))
    .join('\n');
  await writeFile(filePath, redacted, 'utf8');
}

/** Serializes an object as pretty-printed redacted JSON in an evidence file. */
export async function writeEvidenceJson(filePath: string, payload: unknown): Promise<void> {
  await writeEvidenceText(filePath, `${JSON.stringify(payload, null, 2)}\n`);
}

/** Returns true when the given module URL is the active Node CLI entrypoint. */
export function isEntrypoint(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) {
    return false;
  }
  const modulePath = resolve(fileURLToPath(metaUrl));
  const entryPath = resolve(argv1);
  return process.platform === 'win32'
    ? modulePath.toLowerCase() === entryPath.toLowerCase()
    : modulePath === entryPath;
}

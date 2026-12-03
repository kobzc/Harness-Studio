import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { getEnvValue } from './env.js';

export type CommandVia = 'exe' | 'node-shim' | 'cmd';

export interface ResolvedCommand {
  file: string;
  prefixArgs: string[];
  via: CommandVia;
}

/** Thrown when a requested executable or script cannot be resolved via path or PATH. */
export class CommandNotFoundError extends Error {
  readonly commandName: string;

  constructor(commandName: string) {
    super(`Command not found: ${commandName}`);
    this.name = 'CommandNotFoundError';
    this.commandName = commandName;
  }
}

const NODE_SHIM_REGEX = /"%(?:dp0%|~dp0)\\([^"]+\.(?:js|mjs|cjs))"/i;
const DEFAULT_WIN32_PATHEXT = '.COM;.EXE;.BAT;.CMD';

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

function parsePathEntries(rawPath: string | undefined): string[] {
  if (!rawPath) {
    return [];
  }
  return rawPath
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0);
}

function parsePathext(rawPathext: string | undefined): string[] {
  const source =
    rawPathext && rawPathext.trim().length > 0
      ? rawPathext
      : process.platform === 'win32'
        ? DEFAULT_WIN32_PATHEXT
        : '';

  if (!source) {
    return [];
  }

  const seen = new Set<string>();
  const exts: string[] = [];
  for (const part of source.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const normalized = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
    const lower = normalized.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      exts.push(normalized);
    }
  }
  return exts;
}

function buildCandidateNames(baseName: string, exts: string[]): string[] {
  const lowerBase = baseName.toLowerCase();
  const hasKnownExt = exts.some((ext) => lowerBase.endsWith(ext.toLowerCase()));

  if (hasKnownExt || exts.length === 0) {
    return [baseName];
  }

  const withExts = exts.map((ext) => `${baseName}${ext}`);
  if (process.platform === 'win32') {
    // Prefer PATHEXT entries (e.g. .cmd/.exe) before extensionless POSIX shims in npm .bin
    return [...withExts, baseName];
  }
  return [baseName, ...withExts];
}

async function resolveInDirectory(
  dir: string,
  baseName: string,
  exts: string[],
): Promise<string | null> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return null;
  }

  const caseInsensitive = process.platform === 'win32';
  const entryMap = new Map<string, string>();
  for (const entry of entries) {
    const key = caseInsensitive ? entry.toLowerCase() : entry;
    if (!entryMap.has(key)) {
      entryMap.set(key, entry);
    }
  }

  for (const candidateName of buildCandidateNames(baseName, exts)) {
    const lookupKey = caseInsensitive ? candidateName.toLowerCase() : candidateName;
    const actualName = entryMap.get(lookupKey);
    if (!actualName) {
      continue;
    }
    const fullPath = join(dir, actualName);
    if (await isExistingFile(fullPath)) {
      return fullPath;
    }
  }

  return null;
}

async function classifyResolvedFile(filePath: string): Promise<ResolvedCommand> {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.cmd' || ext === '.bat') {
    const content = await readFile(filePath, 'utf8');
    const match = NODE_SHIM_REGEX.exec(content);
    if (match?.[1]) {
      return {
        file: process.execPath,
        prefixArgs: [resolve(dirname(filePath), match[1])],
        via: 'node-shim',
      };
    }
    return {
      file: filePath,
      prefixArgs: [],
      via: 'cmd',
    };
  }

  return {
    file: filePath,
    prefixArgs: [],
    via: 'exe',
  };
}

/**
 * Resolves a command name or path using `env.PATH` and `env.PATHEXT`,
 * unwrapping npm/pnpm `.cmd`/`.bat` node shims into direct `node <entry>` invocations.
 */
export async function resolveCommand(
  name: string,
  env: Record<string, string>,
): Promise<ResolvedCommand> {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new CommandNotFoundError(name);
  }

  const exts = parsePathext(getEnvValue(env, 'PATHEXT'));
  const hasPathSep = trimmed.includes('/') || trimmed.includes('\\') || /^[A-Za-z]:/.test(trimmed);

  const searchTargets = hasPathSep
    ? [{ dir: dirname(resolve(trimmed)), baseName: basename(resolve(trimmed)) }]
    : parsePathEntries(getEnvValue(env, 'PATH')).map((dir) => ({
        dir,
        baseName: trimmed,
      }));

  for (const target of searchTargets) {
    const found = await resolveInDirectory(target.dir, target.baseName, exts);
    if (found) {
      return classifyResolvedFile(found);
    }
  }

  throw new CommandNotFoundError(name);
}

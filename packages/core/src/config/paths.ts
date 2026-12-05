import { mkdirSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, win32 } from 'node:path';
import { getEnvValue } from '../proc/env.js';

export interface HarnessPaths {
  readonly dataDir: string;
  readonly dbPath: string;
  readonly tokenPath: string;
  readonly logsDir: string;
  readonly rawDir: string;
  readonly inboxDir: string;
  readonly pipePath: string;
}

export interface ResolvePathsOptions {
  dataDir?: string;
  pipePath?: string;
  tokenPath?: string;
  env?: Readonly<Record<string, string | undefined>>;
  username?: string;
  platform?: NodeJS.Platform;
}

const MAX_PIPE_SEGMENT_LENGTH = 64;

function readOsUsername(): string | undefined {
  try {
    const info = userInfo();
    return info.username.trim().length > 0 ? info.username : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sanitizes a username into a safe Windows named pipe segment containing only `[A-Za-z0-9._-]`.
 */
export function sanitizePipeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_PIPE_SEGMENT_LENGTH);

  return cleaned.length > 0 ? cleaned : 'user';
}

function joinForPlatform(platform: NodeJS.Platform, ...parts: string[]): string {
  return platform === 'win32' ? win32.join(...parts) : join(...parts);
}

/** Resolves the Harness Studio local data directory (`%LOCALAPPDATA%\HarnessStudio` on Windows). */
export function resolveDataDir(options?: ResolvePathsOptions): string {
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;

  const explicit = options?.dataDir?.trim();
  if (explicit) {
    return explicit;
  }

  const fromEnv = getEnvValue(env, 'HARNESS_STUDIO_DATA_DIR')?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  if (platform === 'win32') {
    const localAppData = getEnvValue(env, 'LOCALAPPDATA')?.trim();
    if (localAppData) {
      return joinForPlatform(platform, localAppData, 'HarnessStudio');
    }
    const userProfile = getEnvValue(env, 'USERPROFILE')?.trim() ?? homedir();
    return joinForPlatform(platform, userProfile, 'AppData', 'Local', 'HarnessStudio');
  }

  const xdgDataHome = getEnvValue(env, 'XDG_DATA_HOME')?.trim();
  if (xdgDataHome) {
    return joinForPlatform(platform, xdgDataHome, 'HarnessStudio');
  }

  return joinForPlatform(platform, homedir(), '.local', 'share', 'HarnessStudio');
}

/** Resolves the Harness Studio IPC named pipe path (`\\.\pipe\harness-studio-<username>`). */
export function resolvePipePath(options?: ResolvePathsOptions): string {
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;

  const explicit = options?.pipePath?.trim();
  if (explicit) {
    return explicit;
  }

  const fromEnv = getEnvValue(env, 'HARNESS_STUDIO_PIPE')?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  const rawUser =
    options?.username ??
    getEnvValue(env, 'USERNAME') ??
    getEnvValue(env, 'USER') ??
    readOsUsername() ??
    'user';
  const segment = sanitizePipeSegment(rawUser);

  if (platform === 'win32') {
    return `\\\\.\\pipe\\harness-studio-${segment}`;
  }

  const dataDir = resolveDataDir(options);
  return joinForPlatform(platform, dataDir, `harness-studio-${segment}.sock`);
}

/** Resolves all Harness Studio local data and IPC paths, honoring explicit and env overrides. */
export function resolveHarnessPaths(options?: ResolvePathsOptions): HarnessPaths {
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;
  const dataDir = resolveDataDir(options);
  const pipePath = resolvePipePath({ ...options, dataDir });
  const explicitToken =
    options?.tokenPath?.trim() || getEnvValue(env, 'HARNESS_STUDIO_TOKEN_FILE')?.trim();

  return {
    dataDir,
    dbPath: joinForPlatform(platform, dataDir, 'harness.db'),
    tokenPath: explicitToken || joinForPlatform(platform, dataDir, 'core.token'),
    logsDir: joinForPlatform(platform, dataDir, 'logs'),
    rawDir: joinForPlatform(platform, dataDir, 'raw'),
    inboxDir: joinForPlatform(platform, dataDir, 'inbox'),
    pipePath,
  };
}

/** Creates the local Harness Studio directory layout recursively. */
export function ensureHarnessDirs(paths: HarnessPaths): void {
  mkdirSync(paths.dataDir, { recursive: true });
  mkdirSync(paths.logsDir, { recursive: true });
  mkdirSync(paths.rawDir, { recursive: true });
  mkdirSync(paths.inboxDir, { recursive: true });
}

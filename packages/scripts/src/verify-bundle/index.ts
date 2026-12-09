import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import type { VerifyResult, VerifyStatus, VerifyStepResult, VerifyStepStatus } from '@hs/protocol';
import {
  canonicalizePath,
  isPathInsideRepo,
  loadVerifyConfig,
  VerifyConfigError,
  verifyConfigDigest,
} from './config.js';
import { type JunitTotals, mergeJunitTotals, parseJunitXml } from './junit.js';

const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const DEFAULT_GIT_TIMEOUT_MS = 15_000;
const TAIL_MAX_LINES = 40;
const TAIL_MAX_BYTES = 2048;
const GIT_SHA_REGEX = /^[0-9a-f]{40,64}$/i;
const NODE_SHIM_REGEX = /"%(?:dp0%|~dp0)\\([^"]+\.(?:js|mjs|cjs))"/i;
const DEFAULT_WIN32_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const SAFE_CMD_ARG_REGEX = /^[A-Za-z0-9_\-./:=@,+\\ ]*$/;
const UNSAFE_CMD_FILE_REGEX = /["%\r\n!]/;

const ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'ComSpec',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LC_ALL',
  'TERM',
  'NO_COLOR',
  'FORCE_COLOR',
] as const;

const ENV_DENIED_EXACT = new Set<string>([
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'OPENAI_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_GENAI_USE_VERTEXAI',
]);

const ENV_ALLOWLIST_EXACT = new Set<string>(ENV_ALLOWLIST);
const ENV_ALLOWLIST_LOWER = new Set<string>(ENV_ALLOWLIST.map((k) => k.toLowerCase()));

const REDACTED = '[REDACTED]';
const JSON_TOKEN_FIELD_RE =
  /"(access_token|refresh_token|id_token)"(\s*:\s*)"([^"\\]*(?:\\.[^"\\]*)*)"/gi;
const ESCAPED_JSON_TOKEN_FIELD_RE =
  /\\"(access_token|refresh_token|id_token)\\"(\s*:\s*)\\"([^"\\]*(?:\\\\.[^"\\]*)*)\\"/gi;
const ANTHROPIC_KEY_RE = /\bsk-ant-[A-Za-z0-9_-]+/g;
const OPENAI_PROJ_KEY_RE = /\bsk-proj-[A-Za-z0-9_-]+/g;
const OPENAI_GENERIC_KEY_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{6,}\b/g;
const GOOGLE_API_KEY_RE = /\bAIza[0-9A-Za-z_-]{6,}\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export interface VerifyCommandRunInput {
  cmd: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes?: number;
}

export interface VerifyCommandRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface VerifyBundleDeps {
  runCommand?: (input: VerifyCommandRunInput) => Promise<VerifyCommandRunResult>;
  getHeadSha?: (repoRoot: string, env: Record<string, string>) => Promise<string | null>;
  treeStateHash?: (repoRoot: string, env: Record<string, string>) => Promise<string>;
  listUntrackedFiles?: (repoRoot: string, env: Record<string, string>) => Promise<string[]>;
  writeRawLog?: (input: {
    runId: string;
    stepId: string;
    stdout: string;
    stderr: string;
  }) => Promise<string>;
  redact?: (text: string) => string;
  now?: () => Date;
  monotonicNow?: () => number;
}

export interface VerifyProgressEvent {
  stepId: string;
  status: 'running' | VerifyStepStatus;
}

export interface RunVerifyBundleOptions {
  expectedConfigDigest?: string;
  repoRoot: string;
  runId?: string;
  rawDir?: string;
  baseEnv?: NodeJS.ProcessEnv;
  onProgress?: (event: VerifyProgressEvent) => void;
  deps?: VerifyBundleDeps;
}

function compareCodePoints(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function defaultRedact(line: string): string {
  return line
    .replace(JSON_TOKEN_FIELD_RE, `"$1"$2"${REDACTED}"`)
    .replace(ESCAPED_JSON_TOKEN_FIELD_RE, `\\"$1\\"$2\\"${REDACTED}\\"`)
    .replace(ANTHROPIC_KEY_RE, REDACTED)
    .replace(OPENAI_PROJ_KEY_RE, REDACTED)
    .replace(OPENAI_GENERIC_KEY_RE, REDACTED)
    .replace(GITHUB_TOKEN_RE, REDACTED)
    .replace(AWS_KEY_RE, REDACTED)
    .replace(GOOGLE_API_KEY_RE, REDACTED)
    .replace(BEARER_TOKEN_RE, `Bearer ${REDACTED}`)
    .replace(EMAIL_RE, REDACTED);
}

function isDeniedEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return upper.endsWith('_API_KEY') || ENV_DENIED_EXACT.has(upper);
}

function getEnvValue(
  env: Readonly<Record<string, string | undefined>>,
  targetKey: string,
): string | undefined {
  if (Object.hasOwn(env, targetKey) && env[targetKey] !== undefined) {
    return env[targetKey];
  }
  const targetLower = targetKey.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && key.toLowerCase() === targetLower) {
      return value;
    }
  }
  return undefined;
}

function assignEnvKey(
  target: Record<string, string>,
  key: string,
  value: string,
  caseInsensitive: boolean,
): void {
  if (caseInsensitive) {
    const keyLower = key.toLowerCase();
    for (const existingKey of Object.keys(target)) {
      if (existingKey.toLowerCase() === keyLower && existingKey !== key) {
        delete target[existingKey];
      }
    }
  }
  target[key] = value;
}

/** Builds a sanitized child environment stripping billing/API keys while preserving allowlisted OS vars. */
export function buildSafeVerifyEnv(
  base: NodeJS.ProcessEnv,
  extra?: Record<string, string>,
): Record<string, string> {
  const caseInsensitive = process.platform === 'win32';
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || isDeniedEnvKey(key)) {
      continue;
    }
    const allowed = caseInsensitive
      ? ENV_ALLOWLIST_LOWER.has(key.toLowerCase())
      : ENV_ALLOWLIST_EXACT.has(key);
    if (allowed) {
      assignEnvKey(result, key, value, caseInsensitive);
    }
  }

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined || isDeniedEnvKey(key)) {
        continue;
      }
      assignEnvKey(result, key, value, caseInsensitive);
    }
  }

  return result;
}

function spawnTaskkill(command: string, pid: number): Promise<'done' | 'enoent'> {
  return new Promise((resolveDone) => {
    const killer = spawn(command, ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      shell: false,
      windowsHide: true,
    });

    let settled = false;
    killer.once('error', (err: NodeJS.ErrnoException) => {
      if (settled) {
        return;
      }
      settled = true;
      resolveDone(err.code === 'ENOENT' ? 'enoent' : 'done');
    });

    killer.once('close', () => {
      if (settled) {
        return;
      }
      settled = true;
      resolveDone('done');
    });
  });
}

async function killProcessTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }

  if (process.platform === 'win32') {
    const status = await spawnTaskkill('taskkill', pid);
    if (status === 'enoent') {
      const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows';
      await spawnTaskkill(join(systemRoot, 'System32', 'taskkill.exe'), pid);
    }
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
    return;
  } catch {
    // Fallback to direct PID if not process group leader.
  }

  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Process already exited.
  }
}

interface ResolvedExec {
  file: string;
  prefixArgs: string[];
  via: 'exe' | 'node-shim' | 'cmd';
}

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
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
  return process.platform === 'win32' ? [...withExts, baseName] : [baseName, ...withExts];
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

  for (const candidate of buildCandidateNames(baseName, exts)) {
    const lookupKey = caseInsensitive ? candidate.toLowerCase() : candidate;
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

async function classifyExecutable(filePath: string): Promise<ResolvedExec> {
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
  return { file: filePath, prefixArgs: [], via: 'exe' };
}

async function resolveExecutable(name: string, env: Record<string, string>): Promise<ResolvedExec> {
  const trimmed = name.trim();
  if (trimmed === process.execPath) {
    return { file: process.execPath, prefixArgs: [], via: 'exe' };
  }

  const exts = parsePathext(getEnvValue(env, 'PATHEXT'));
  const hasPathSep = trimmed.includes('/') || trimmed.includes('\\') || /^[A-Za-z]:/.test(trimmed);

  const searchTargets = hasPathSep
    ? [{ dir: dirname(resolve(trimmed)), baseName: basename(resolve(trimmed)) }]
    : (getEnvValue(env, 'PATH') ?? '')
        .split(delimiter)
        .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
        .filter((entry) => entry.length > 0)
        .map((dir) => ({ dir, baseName: trimmed }));

  for (const target of searchTargets) {
    const found = await resolveInDirectory(target.dir, target.baseName, exts);
    if (found) {
      return classifyExecutable(found);
    }
  }

  throw new Error(`Command not found: ${name}`);
}

function quoteCmdToken(token: string): string {
  return token === '' || /[ \t]/.test(token) ? `"${token}"` : token;
}

function buildSpawnSpec(
  resolved: ResolvedExec,
  args: string[],
  env: Record<string, string>,
): { file: string; spawnArgs: string[]; windowsVerbatimArguments: boolean } {
  if (resolved.via === 'cmd') {
    if (UNSAFE_CMD_FILE_REGEX.test(resolved.file)) {
      throw new Error(`Unsafe cmd executable path: ${resolved.file}`);
    }
    const allArgs = [...resolved.prefixArgs, ...args];
    for (const arg of allArgs) {
      if (!SAFE_CMD_ARG_REGEX.test(arg)) {
        throw new Error(`Unsafe argument for cmd invocation: ${JSON.stringify(arg)}`);
      }
    }
    const comSpec = getEnvValue(env, 'ComSpec') ?? getEnvValue(process.env, 'ComSpec') ?? 'cmd.exe';
    const commandLine = `"${[`"${resolved.file}"`, ...allArgs.map(quoteCmdToken)].join(' ')}"`;
    return {
      file: comSpec,
      spawnArgs: ['/d', '/s', '/c', commandLine],
      windowsVerbatimArguments: true,
    };
  }

  return {
    file: resolved.file,
    spawnArgs: [...resolved.prefixArgs, ...args],
    windowsVerbatimArguments: false,
  };
}

async function defaultRunCommand(input: VerifyCommandRunInput): Promise<VerifyCommandRunResult> {
  const resolved = await resolveExecutable(input.cmd, input.env);
  const { file, spawnArgs, windowsVerbatimArguments } = buildSpawnSpec(
    resolved,
    input.args,
    input.env,
  );
  const maxBytes = input.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  const child = spawn(file, spawnArgs, {
    cwd: input.cwd,
    env: input.env,
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let timedOut = false;
  let closed = false;
  let killPromise: Promise<void> | null = null;

  child.stdout?.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (stdoutBytes >= maxBytes) {
      return;
    }
    const remaining = maxBytes - stdoutBytes;
    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    stdoutChunks.push(slice);
    stdoutBytes += slice.length;
  });

  child.stderr?.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (stderrBytes >= maxBytes) {
      return;
    }
    const remaining = maxBytes - stderrBytes;
    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    stderrChunks.push(slice);
    stderrBytes += slice.length;
  });

  const timeoutHandle = setTimeout(
    () => {
      if (closed) {
        return;
      }
      timedOut = true;
      if (child.pid !== undefined) {
        killPromise = killProcessTree(child.pid);
      }
    },
    Math.max(1, input.timeoutMs),
  );

  const exitResult = await new Promise<{ code: number | null }>((resolveExit, rejectExit) => {
    let settled = false;
    child.once('error', (err) => {
      clearTimeout(timeoutHandle);
      if (settled) {
        return;
      }
      settled = true;
      rejectExit(err);
    });
    child.once('close', (code) => {
      closed = true;
      clearTimeout(timeoutHandle);
      if (settled) {
        return;
      }
      settled = true;
      resolveExit({ code });
    });
  });

  if (killPromise !== null) {
    await killPromise;
  }

  return {
    exitCode: exitResult.code,
    stdout: Buffer.concat(stdoutChunks).toString('utf8'),
    stderr: Buffer.concat(stderrChunks).toString('utf8'),
    timedOut,
  };
}

async function runDefaultGit(
  cwd: string,
  args: string[],
  env: Record<string, string>,
  allowNonZero = false,
): Promise<VerifyCommandRunResult> {
  const gitEnv: Record<string, string> = {
    ...env,
    LC_ALL: 'C',
    LANG: 'C',
  };
  const res = await defaultRunCommand({
    cmd: 'git',
    args: ['-c', 'core.quotepath=false', ...args],
    cwd,
    env: gitEnv,
    timeoutMs: DEFAULT_GIT_TIMEOUT_MS,
  });

  if (res.timedOut) {
    throw new Error(`git ${args[0] ?? ''} timed out`);
  }
  if (!allowNonZero && res.exitCode !== 0) {
    throw new Error(`git ${args[0] ?? ''} failed: ${res.stderr.trim() || String(res.exitCode)}`);
  }
  return res;
}

async function defaultGetHeadSha(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string | null> {
  const res = await runDefaultGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], env, true);
  if (res.exitCode === 0) {
    const sha = res.stdout.trim().toLowerCase();
    return GIT_SHA_REGEX.test(sha) ? sha : null;
  }
  if (/not a git repository/i.test(res.stderr)) {
    throw new Error(`Not a Git repository: ${repoRoot}`);
  }
  if (
    /Needed a single revision|unknown revision|ambiguous argument 'HEAD'|not a valid object name/i.test(
      res.stderr,
    )
  ) {
    return null;
  }
  throw new Error(`Failed to resolve HEAD SHA: ${res.stderr.trim() || String(res.exitCode)}`);
}

async function defaultListUntrackedFiles(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string[]> {
  const res = await runDefaultGit(
    repoRoot,
    ['ls-files', '--others', '--exclude-standard', '-z'],
    env,
  );
  if (res.stdout.length === 0) {
    return [];
  }
  return res.stdout
    .split('\0')
    .filter((entry) => entry.length > 0)
    .sort(compareCodePoints);
}

async function hashWorkingEntry(
  canonicalRoot: string,
  relPath: string,
): Promise<{ status: string; size: number; digest: string }> {
  const targetPath = resolve(canonicalRoot, relPath);
  if (!isPathInsideRepo(canonicalRoot, targetPath, false)) {
    return { status: 'OUTSIDE', size: 0, digest: '' };
  }
  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) {
      const linkTarget = await readlink(targetPath);
      const digest = createHash('sha256').update(linkTarget, 'utf8').digest('hex');
      return { status: 'SYMLINK', size: Buffer.byteLength(linkTarget, 'utf8'), digest };
    }
    if (!info.isFile()) {
      return { status: 'NONFILE', size: 0, digest: '' };
    }
    const realTarget = await realpath(targetPath);
    if (!isPathInsideRepo(canonicalRoot, realTarget, false)) {
      return { status: 'OUTSIDE', size: 0, digest: '' };
    }
    const content = await readFile(realTarget);
    const digest = createHash('sha256').update(content).digest('hex');
    return { status: 'FILE', size: content.length, digest };
  } catch {
    return { status: 'MISSING', size: 0, digest: '' };
  }
}

function feedFramed(hash: ReturnType<typeof createHash>, label: string, payload: string): void {
  hash.update(label, 'utf8');
  hash.update('\0');
  hash.update(String(Buffer.byteLength(payload, 'utf8')), 'utf8');
  hash.update('\0');
  hash.update(payload, 'utf8');
  hash.update('\0');
}

async function defaultTreeStateHash(
  repoRoot: string,
  env: Record<string, string>,
): Promise<string> {
  const canonicalRoot = await canonicalizePath(repoRoot);
  const [headSha, cachedRaw, cachedDiff, wtRaw, wtDiff, wtNames, untracked] = await Promise.all([
    defaultGetHeadSha(canonicalRoot, env),
    runDefaultGit(canonicalRoot, ['diff', '--cached', '--raw', '-z'], env),
    runDefaultGit(canonicalRoot, ['diff', '--cached'], env),
    runDefaultGit(canonicalRoot, ['diff', '--raw', '-z'], env),
    runDefaultGit(canonicalRoot, ['diff'], env),
    runDefaultGit(canonicalRoot, ['diff', '--name-only', '-z'], env),
    defaultListUntrackedFiles(canonicalRoot, env),
  ]);

  const hash = createHash('sha256');
  feedFramed(hash, 'HEAD', headSha ?? 'UNBORN');
  feedFramed(hash, 'CACHED_RAW', cachedRaw.stdout);
  feedFramed(hash, 'CACHED_DIFF', cachedDiff.stdout);
  feedFramed(hash, 'WT_RAW', wtRaw.stdout);
  feedFramed(hash, 'WT_DIFF', wtDiff.stdout);

  const modifiedWorkingPaths = Array.from(
    new Set(wtNames.stdout.split('\0').filter((entry) => entry.length > 0)),
  ).sort(compareCodePoints);

  feedFramed(hash, 'WT_FILES_COUNT', String(modifiedWorkingPaths.length));
  for (const relPath of modifiedWorkingPaths) {
    const entry = await hashWorkingEntry(canonicalRoot, relPath);
    feedFramed(hash, 'WT_FILE', `${relPath}\0${entry.status}\0${entry.size}\0${entry.digest}`);
  }

  feedFramed(hash, 'UNTRACKED_COUNT', String(untracked.length));
  for (const relPath of untracked) {
    const entry = await hashWorkingEntry(canonicalRoot, relPath);
    feedFramed(
      hash,
      'UNTRACKED_FILE',
      `${relPath}\0${entry.status}\0${entry.size}\0${entry.digest}`,
    );
  }

  return hash.digest('hex');
}

function sanitizeFilenameToken(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'step';
}

function createDefaultRawLogWriter(
  rawDir: string | undefined,
  redactFn: (text: string) => string,
): NonNullable<VerifyBundleDeps['writeRawLog']> {
  const targetDir = rawDir ? join(rawDir, 'verify') : join(tmpdir(), 'harness-studio-verify');
  return async ({ runId, stepId, stdout, stderr }) => {
    await mkdir(targetDir, { recursive: true });
    const filePath = join(
      targetDir,
      `${sanitizeFilenameToken(runId)}-${sanitizeFilenameToken(stepId)}.ndjson`,
    );

    const lines: string[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      if (line.length > 0) {
        lines.push(JSON.stringify({ t: 0, dir: 'out', line: redactFn(line) }));
      }
    }
    for (const line of stderr.split(/\r?\n/)) {
      if (line.length > 0) {
        lines.push(JSON.stringify({ t: 0, dir: 'err', line: redactFn(line) }));
      }
    }

    await writeFile(filePath, lines.length > 0 ? `${lines.join('\n')}\n` : '', 'utf8');
    return filePath;
  };
}

function buildBoundedTail(
  stdout: string,
  stderr: string,
  redactFn: (text: string) => string,
): string {
  const combined = [stdout, stderr].filter((part) => part.length > 0).join('\n');
  if (combined.length === 0) {
    return '';
  }

  const redacted = redactFn(combined);
  const allLines = redacted.split(/\r?\n/);
  const lastLines = allLines.slice(-TAIL_MAX_LINES).join('\n').trimEnd();

  if (Buffer.byteLength(lastLines, 'utf8') <= TAIL_MAX_BYTES) {
    return lastLines;
  }

  const buf = Buffer.from(lastLines, 'utf8');
  let start = buf.length - TAIL_MAX_BYTES;
  // Advance past UTF-8 continuation bytes (10xxxxxx) so we never split a multi-byte character.
  while (start < buf.length && ((buf[start] ?? 0) & 0xc0) === 0x80) {
    start += 1;
  }
  return buf.subarray(start).toString('utf8');
}

/**
 * Runs `.harness-studio/verify.yaml` steps sequentially bound to `HEAD` SHA and before/after
 * `treeStateHash`, detecting mid-run tree mutations (`stale`), JUnit `<skipped/>` testcases,
 * process-tree timeouts, and untracked files.
 */
export async function runVerifyBundle(options: RunVerifyBundleOptions): Promise<VerifyResult> {
  const canonicalRoot = await canonicalizePath(options.repoRoot);
  const config = await loadVerifyConfig(canonicalRoot);
  if (options.expectedConfigDigest && verifyConfigDigest(config) !== options.expectedConfigDigest) {
    throw new VerifyConfigError(
      'VERIFY_CONFIG_CHANGED',
      'Verification configuration changed after confirmation',
    );
  }

  const deps = options.deps ?? {};
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const getHeadShaFn = deps.getHeadSha ?? defaultGetHeadSha;
  const treeStateHashFn = deps.treeStateHash ?? defaultTreeStateHash;
  const listUntrackedFn = deps.listUntrackedFiles ?? defaultListUntrackedFiles;
  const redactFn = deps.redact ?? defaultRedact;
  const writeRawLogFn = deps.writeRawLog ?? createDefaultRawLogWriter(options.rawDir, redactFn);
  const now = deps.now ?? (() => new Date());
  const monotonicNow = deps.monotonicNow ?? (() => performance.now());

  const runId = options.runId ?? randomUUID();
  const baseEnv = options.baseEnv ?? process.env;
  const gitEnv = buildSafeVerifyEnv(baseEnv);

  const startedAt = now().toISOString();
  const [rawHeadSha, beforeTreeHash, untracked] = await Promise.all([
    getHeadShaFn(canonicalRoot, gitEnv),
    treeStateHashFn(canonicalRoot, gitEnv),
    listUntrackedFn(canonicalRoot, gitEnv),
  ]);
  const headSha = rawHeadSha ?? 'UNBORN';

  const steps: VerifyStepResult[] = [];
  const allSkipped: Array<{ step: string; name: string }> = [];
  let junitTotals: JunitTotals = { tests: 0, failures: 0, errors: 0, skipped: 0 };
  let hasJunit = false;
  let stoppedByFailFast = false;

  for (const step of config.steps) {
    if (stoppedByFailFast) {
      const skippedResult: VerifyStepResult = {
        id: step.id,
        status: 'skipped',
        exitCode: null,
        ms: 0,
        tail: '',
        rawRef: '',
      };
      steps.push(skippedResult);
      options.onProgress?.({ stepId: step.id, status: 'skipped' });
      continue;
    }

    let stepCwd = canonicalRoot;
    if (step.cwd !== undefined) {
      const candidateCwd = resolve(canonicalRoot, step.cwd);
      const realCwd = await canonicalizePath(candidateCwd);
      if (!isPathInsideRepo(canonicalRoot, realCwd, true)) {
        throw new VerifyConfigError(
          'PATH_ESCAPES',
          `Step "${step.id}" cwd symlink escapes repository root: ${step.cwd}`,
        );
      }
      stepCwd = realCwd;
    }

    options.onProgress?.({ stepId: step.id, status: 'running' });

    const stepEnv = buildSafeVerifyEnv(baseEnv, step.env);
    const stepStart = monotonicNow();
    let cmdResult: VerifyCommandRunResult;

    try {
      cmdResult = await runCommand({
        cmd: step.cmd,
        args: step.args,
        cwd: stepCwd,
        env: stepEnv,
        timeoutMs: Math.max(1, Math.round(step.timeoutS * 1000)),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      cmdResult = {
        exitCode: null,
        stdout: '',
        stderr: message,
        timedOut: false,
      };
    }

    const ms = Math.max(0, Math.round(monotonicNow() - stepStart));
    const rawRef = await writeRawLogFn({
      runId,
      stepId: step.id,
      stdout: cmdResult.stdout,
      stderr: cmdResult.stderr,
    });

    let stepStatus: VerifyStepStatus;
    if (cmdResult.timedOut) {
      stepStatus = 'timeout';
    } else if (cmdResult.exitCode === 0) {
      stepStatus = 'passed';
    } else {
      stepStatus = 'failed';
    }

    const stepResult: VerifyStepResult = {
      id: step.id,
      status: stepStatus,
      exitCode: cmdResult.exitCode,
      ms,
      tail: buildBoundedTail(cmdResult.stdout, cmdResult.stderr, redactFn),
      rawRef,
    };
    steps.push(stepResult);
    options.onProgress?.({ stepId: step.id, status: stepStatus });

    if (step.junit !== undefined) {
      const candidateJunit = resolve(canonicalRoot, step.junit);
      if (!isPathInsideRepo(canonicalRoot, candidateJunit, false)) {
        throw new VerifyConfigError(
          'PATH_ESCAPES',
          `Step "${step.id}" junit path escapes repository root: ${step.junit}`,
        );
      }
      let realJunitPath: string | null = null;
      try {
        await lstat(candidateJunit);
        realJunitPath = await realpath(candidateJunit);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') {
          throw err;
        }
      }

      if (realJunitPath !== null) {
        if (!isPathInsideRepo(canonicalRoot, realJunitPath, false)) {
          throw new VerifyConfigError(
            'PATH_ESCAPES',
            `Step "${step.id}" junit symlink escapes repository root: ${step.junit}`,
          );
        }
        const xmlText = await readFile(realJunitPath, 'utf8');
        const parsed = parseJunitXml(xmlText, step.id);
        allSkipped.push(...parsed.skipped);
        junitTotals = mergeJunitTotals(junitTotals, parsed.totals);
        hasJunit = true;
      }
    }

    if (config.failFast && (stepStatus === 'failed' || stepStatus === 'timeout')) {
      stoppedByFailFast = true;
    }
  }

  const treeStateHashAfter = await treeStateHashFn(canonicalRoot, gitEnv);
  const endedAt = now().toISOString();

  let status: VerifyStatus;
  if (treeStateHashAfter !== beforeTreeHash) {
    status = 'stale';
  } else if (steps.some((step) => step.status === 'failed' || step.status === 'timeout')) {
    status = 'failed';
  } else {
    status = 'passed';
  }

  return {
    headSha,
    treeStateHash: beforeTreeHash,
    treeStateHashAfter,
    status,
    steps,
    untracked,
    skipped: allSkipped,
    ...(hasJunit ? { junitTotals } : {}),
    startedAt,
    endedAt,
  };
}

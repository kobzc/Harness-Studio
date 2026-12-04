import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough, Writable } from 'node:stream';
import {
  FORBIDDEN_CODEX_METHODS,
  ForbiddenMethodError,
  guardedPeer,
  JsonlPeer,
  type JsonlPeerLike,
  JsonRpcRemoteError,
  NdjsonRecorder,
  resolveCommand,
  type SafeChild,
  spawnSafe,
} from '@hs/core';
import {
  buildSafeCliEnv,
  evidenceDir,
  isEntrypoint,
  SANDBOX_DIR,
  writeEvidenceJson,
} from './common.js';

export type ScenarioId =
  | 'P1'
  | 'P2'
  | 'P3'
  | 'P4'
  | 'P5'
  | 'P6'
  | 'P7'
  | 'P8'
  | 'P9'
  | 'P10'
  | 'P11'
  | 'P12'
  | 'N1'
  | 'N2'
  | 'N3'
  | 'N4';

export type ScenarioSelector = ScenarioId | 'all' | 'readonly-only';

export interface ScenarioSpec {
  id: ScenarioId;
  title: string;
  consumesQuota: boolean;
  description: string;
}

export const SCENARIO_CATALOG: readonly ScenarioSpec[] = [
  {
    id: 'P1',
    title: 'account/read',
    consumesQuota: false,
    description: 'Reads account type and planType without starting a model turn.',
  },
  {
    id: 'P2',
    title: 'model/list',
    consumesQuota: false,
    description: 'Lists available models and reasoning efforts without starting a turn.',
  },
  {
    id: 'P3',
    title: 'trivial read-only turn',
    consumesQuota: true,
    description: 'Verifies turn/completed and thread/tokenUsage/updated turnId correlation.',
  },
  {
    id: 'P4',
    title: 'edit 1 file turn + diff parity',
    consumesQuota: true,
    description: 'Compares item/completed(fileChange) and turn/diff/updated with git diff.',
  },
  {
    id: 'P5',
    title: 'approval server request decline',
    consumesQuota: true,
    description: 'Declines incoming approval request and verifies sandbox file stays unchanged.',
  },
  {
    id: 'P6',
    title: 'turn/interrupt during long command',
    consumesQuota: true,
    description: 'Interrupts active command execution and verifies interrupted status < 5s.',
  },
  {
    id: 'P7',
    title: 'mid-turn kill + thread/resume',
    consumesQuota: true,
    description:
      'Kills app-server mid-turn and resumes thread across N reps without duplicate writes.',
  },
  {
    id: 'P8',
    title: 'account/rateLimits/read + updated push',
    consumesQuota: true,
    description: 'Reads rateLimitsByLimitId pre/post turn and observes account/rateLimits/updated.',
  },
  {
    id: 'P9',
    title: 'notification stream & duplicate observation',
    consumesQuota: true,
    description: 'Records turn notifications and checks idempotency/dedup keys.',
  },
  {
    id: 'P10',
    title: '2-turn token arithmetic (last vs total delta)',
    consumesQuota: true,
    description: 'Runs two turns on one thread comparing last against delta of total.',
  },
  {
    id: 'P11',
    title: 'isolated empty CODEX_HOME',
    consumesQuota: false,
    description: 'Runs account/read with empty CODEX_HOME verifying unauthenticated state.',
  },
  {
    id: 'P12',
    title: 'model/list efforts, speeds & gpt-6-luna check',
    consumesQuota: false,
    description: 'Inspects efforts, serviceTiers/speeds, and presence of gpt-6-luna/terra/sol.',
  },
  {
    id: 'N1',
    title: 'turn/start with nonexistent model',
    consumesQuota: true,
    description: 'Verifies typed error and absence of silent fallback on nonexistent model.',
  },
  {
    id: 'N2',
    title: 'turn/start with unsupported reasoning effort',
    consumesQuota: true,
    description: 'Documents server behavior when an unsupported reasoning effort is requested.',
  },
  {
    id: 'N3',
    title: 'forbidden methods guard check',
    consumesQuota: false,
    description: 'Verifies guardedPeer blocks forbidden billing methods with zero stream writes.',
  },
  {
    id: 'N4',
    title: 'unauthenticated requiresOpenaiAuth -> blocked:auth',
    consumesQuota: false,
    description:
      'Verifies unauthenticated CODEX_HOME maps to blocked:auth with no API key fallback.',
  },
];

const SCENARIO_MAP = new Map<ScenarioId, ScenarioSpec>(
  SCENARIO_CATALOG.map((spec) => [spec.id, spec]),
);

/** Thrown when a quota-consuming probe is requested without explicit `--confirm-quota`. */
export class QuotaConfirmationError extends Error {
  readonly scenarios: readonly ScenarioId[];

  constructor(scenarios: readonly ScenarioId[]) {
    super(
      `Refusing to execute quota-consuming scenarios [${scenarios.join(', ')}] without --confirm-quota. Re-run with --confirm-quota to authorize model turns.`,
    );
    this.name = 'QuotaConfirmationError';
    this.scenarios = scenarios;
  }
}

export interface CodexProbeCliArgs {
  scenario: ScenarioSelector;
  confirmQuota: boolean;
  date: string;
  sandbox: string;
  reps: number;
  model?: string;
  timeoutMs: number;
  help: boolean;
}

export interface ProbeOutcome {
  scenario: ScenarioId;
  status: 'passed' | 'failed' | 'blocked:auth';
  consumesQuota: boolean;
  durationMs: number;
  ndjsonFile: string;
  summaryFile: string;
  details: Record<string, unknown>;
}

interface RecordedNotification {
  seq: number;
  t: number;
  method: string;
  params: unknown;
}

interface RecordedServerRequest {
  seq: number;
  t: number;
  id: string | number;
  method: string;
  params: unknown;
  response: unknown;
}

interface CodexAccountResponse {
  account:
    | { type: 'apiKey' }
    | { type: 'chatgpt'; email: string | null; planType: string; workspaceName: string | null }
    | { type: string; [key: string]: unknown }
    | null;
  userId: string | null;
  requiresOpenaiAuth: boolean;
}

interface CodexModelInfo {
  id: string;
  model: string;
  displayName: string;
  hidden: boolean;
  supportedReasoningEfforts: Array<{ reasoningEffort: string; description: string }>;
  defaultReasoningEffort: string;
  additionalSpeedTiers: string[];
  serviceTiers: Array<{ id: string; name: string; description: string }>;
  defaultServiceTier: string | null;
  isDefault: boolean;
}

interface CodexModelListResponse {
  data: CodexModelInfo[];
  nextCursor: string | null;
}

interface CodexRateLimitWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

interface CodexRateLimitSnapshot {
  limitId: string | null;
  limitName: string | null;
  normalModelSlug: string | null;
  primary: CodexRateLimitWindow | null;
  secondary: CodexRateLimitWindow | null;
  spendControlReached: boolean | null;
  planType: string | null;
}

interface CodexRateLimitsResponse {
  ordinaryUsageAllowed: boolean | null;
  rateLimits: CodexRateLimitSnapshot;
  rateLimitsByLimitId: Record<string, CodexRateLimitSnapshot> | null;
  accountId: string | null;
}

interface TokenUsageBreakdown {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

interface ThreadTokenUsagePayload {
  threadId: string;
  turnId: string;
  tokenUsage: {
    total: TokenUsageBreakdown;
    last: TokenUsageBreakdown;
    modelContextWindow: number | null;
  };
}

interface TurnPayload {
  id: string;
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  error: { message: string; codexErrorInfo: unknown; additionalDetails: string | null } | null;
  items?: Array<{ type: string; id: string; [key: string]: unknown }>;
  durationMs: number | null;
}

function normalizeScenarioSelector(raw: string): ScenarioSelector {
  const lower = raw.trim().toLowerCase();
  if (lower === 'all' || lower === 'readonly-only') {
    return lower;
  }
  const upper = raw.trim().toUpperCase() as ScenarioId;
  if (SCENARIO_MAP.has(upper)) {
    return upper;
  }
  const valid = [...SCENARIO_CATALOG.map((s) => s.id), 'all', 'readonly-only'].join(', ');
  throw new Error(`Unknown scenario "${raw}". Expected one of: ${valid}`);
}

/** Parses and validates CLI flags for `codex-probe.ts`. */
export function parseCodexProbeArgs(argv: readonly string[]): CodexProbeCliArgs {
  let scenarioRaw: string | undefined;
  let confirmQuota = false;
  let dateRaw: string | undefined;
  let sandbox = SANDBOX_DIR;
  let reps = 5;
  let model: string | undefined;
  let timeoutMs = 90_000;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--confirm-quota') {
      confirmQuota = true;
      continue;
    }
    const readFlagValue = (flag: string): string => {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return value;
    };
    if (token === '--scenario') {
      scenarioRaw = readFlagValue('--scenario');
      continue;
    }
    if (token === '--date') {
      dateRaw = readFlagValue('--date');
      continue;
    }
    if (token === '--sandbox') {
      sandbox = readFlagValue('--sandbox');
      continue;
    }
    if (token === '--model') {
      model = readFlagValue('--model');
      continue;
    }
    if (token === '--reps') {
      const parsed = Number(readFlagValue('--reps'));
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('--reps must be a positive integer');
      }
      reps = parsed;
      continue;
    }
    if (token === '--timeout-ms') {
      const parsed = Number(readFlagValue('--timeout-ms'));
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('--timeout-ms must be a positive integer');
      }
      timeoutMs = parsed;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  const outDir = evidenceDir(dateRaw);
  const resolvedDate = basename(outDir);

  if (help) {
    return {
      scenario: scenarioRaw ? normalizeScenarioSelector(scenarioRaw) : 'readonly-only',
      confirmQuota,
      date: resolvedDate,
      sandbox,
      reps,
      model,
      timeoutMs,
      help: true,
    };
  }

  if (!scenarioRaw) {
    throw new Error('Missing required flag --scenario <P1..P12|N1..N4|all|readonly-only>');
  }

  return {
    scenario: normalizeScenarioSelector(scenarioRaw),
    confirmQuota,
    date: resolvedDate,
    sandbox,
    reps,
    model,
    timeoutMs,
    help: false,
  };
}

/** Resolves a CLI selector (`P1`..`P12`, `N1`..`N4`, `readonly-only`, `all`) into ordered specs. */
export function resolveScenarioSelection(selector: ScenarioSelector): ScenarioSpec[] {
  if (selector === 'all') {
    return [...SCENARIO_CATALOG];
  }
  if (selector === 'readonly-only') {
    return SCENARIO_CATALOG.filter((spec) => !spec.consumesQuota);
  }
  const spec = SCENARIO_MAP.get(selector);
  if (!spec) {
    throw new Error(`Scenario not found: ${selector}`);
  }
  return [spec];
}

/** Enforces that quota-consuming scenarios never start unless `--confirm-quota` is set. */
export function assertQuotaGuard(selected: readonly ScenarioSpec[], confirmQuota: boolean): void {
  const quotaScenarios = selected.filter((s) => s.consumesQuota).map((s) => s.id);
  if (quotaScenarios.length > 0 && !confirmQuota) {
    throw new QuotaConfirmationError(quotaScenarios);
  }
}

interface CodexSession {
  peer: JsonlPeerLike;
  child: SafeChild;
  notifications: RecordedNotification[];
  serverRequests: RecordedServerRequest[];
  waitForNotification(
    predicate: (n: RecordedNotification) => boolean,
    timeoutMs: number,
  ): Promise<RecordedNotification>;
  setApprovalHandler(
    handler: (method: string, params: unknown, id: string | number) => unknown | Promise<unknown>,
  ): void;
  close(): Promise<void>;
}

async function openCodexSession(options: {
  cwd: string;
  env: Record<string, string>;
  recorder: NdjsonRecorder;
}): Promise<CodexSession> {
  const cmd = await resolveCommand('codex', options.env);
  const child = spawnSafe(cmd, ['app-server', '--stdio'], {
    cwd: options.cwd,
    env: options.env,
    stdin: 'pipe',
  });

  if (!child.stdout || !child.stdin || !child.stderr) {
    await child.kill();
    throw new Error('Failed to open piped stdio streams for codex app-server');
  }

  const startedAt = Date.now();
  const notifications: RecordedNotification[] = [];
  const serverRequests: RecordedServerRequest[] = [];
  const waiters = new Set<{
    predicate: (n: RecordedNotification) => boolean;
    resolve: (n: RecordedNotification) => void;
  }>();
  let seq = 0;

  const stderrRl = createInterface({
    input: child.stderr,
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  stderrRl.on('line', (line) => {
    options.recorder.record('err', line);
  });

  const rawPeer = new JsonlPeer({
    input: child.stdout,
    output: child.stdin,
    omitJsonrpc: true,
    onLine: (dir, line) => options.recorder.record(dir, line),
    onError: (err, rawLine) => {
      options.recorder.record(
        'err',
        `[jsonl-peer-error] ${err.message}${rawLine !== undefined ? ` :: ${rawLine}` : ''}`,
      );
    },
  });
  const peer = guardedPeer(rawPeer, FORBIDDEN_CODEX_METHODS);

  peer.onNotification((method, params) => {
    seq += 1;
    const entry: RecordedNotification = {
      seq,
      t: Date.now() - startedAt,
      method,
      params,
    };
    notifications.push(entry);
    for (const waiter of waiters) {
      if (waiter.predicate(entry)) {
        waiters.delete(waiter);
        waiter.resolve(entry);
      }
    }
  });

  let customApprovalHandler:
    | ((method: string, params: unknown, id: string | number) => unknown | Promise<unknown>)
    | null = null;

  peer.onServerRequest(async (method, params, id) => {
    seq += 1;
    let response: unknown;
    if (customApprovalHandler) {
      response = await customApprovalHandler(method, params, id);
    } else if (method === 'applyPatchApproval' || method === 'execCommandApproval') {
      response = { denied: { rejection: 'Default M0 probe decline' } };
    } else {
      response = { decision: 'decline' };
    }
    serverRequests.push({
      seq,
      t: Date.now() - startedAt,
      id,
      method,
      params,
      response,
    });
    return response;
  });

  await peer.request('initialize', {
    clientInfo: {
      name: 'harness-studio-m0-probe',
      title: 'Harness Studio M0 Probe',
      version: '0.1.0',
    },
    capabilities: {
      experimentalApi: false,
      requestAttestation: false,
    },
  });
  peer.notify('initialized');

  return {
    peer,
    child,
    notifications,
    serverRequests,
    waitForNotification(predicate, timeoutMs) {
      const existing = notifications.find(predicate);
      if (existing) {
        return Promise.resolve(existing);
      }
      return new Promise((resolveWait, rejectWait) => {
        const waiter = {
          predicate,
          resolve: (n: RecordedNotification) => {
            clearTimeout(timer);
            resolveWait(n);
          },
        };
        const timer = setTimeout(() => {
          waiters.delete(waiter);
          rejectWait(new Error(`Timed out after ${timeoutMs}ms waiting for Codex notification`));
        }, timeoutMs);
        waiters.add(waiter);
      });
    },
    setApprovalHandler(handler) {
      customApprovalHandler = handler;
    },
    async close() {
      peer.close();
      stderrRl.close();
      try {
        child.stdin?.end();
      } catch {
        // Ignore already-closed stdin.
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
      await child.kill();
      await Promise.race([
        child.result.catch(() => undefined),
        new Promise<void>((r) => setTimeout(r, 2000)),
      ]);
    },
  };
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function ensureCleanSandbox(cwd: string): void {
  runGitSync(cwd, ['checkout', '--', '.']);
  runGitSync(cwd, ['clean', '-fd']);
}

function getGitStatusPorcelain(cwd: string): string {
  return runGitSync(cwd, ['status', '--porcelain']).trim();
}

async function fetchAllModels(
  peer: JsonlPeerLike,
  includeHidden: boolean,
): Promise<CodexModelInfo[]> {
  const models: CodexModelInfo[] = [];
  let cursor: string | null = null;
  do {
    const res: CodexModelListResponse = await peer.request<CodexModelListResponse>('model/list', {
      includeHidden,
      ...(cursor ? { cursor } : {}),
    });
    models.push(...res.data);
    cursor = res.nextCursor;
  } while (cursor !== null);
  return models;
}

function makeTextInput(text: string) {
  return [{ type: 'text', text, text_elements: [] as unknown[] }];
}

function subtractBreakdown(after: TokenUsageBreakdown, before: TokenUsageBreakdown) {
  return {
    totalTokens: after.totalTokens - before.totalTokens,
    inputTokens: after.inputTokens - before.inputTokens,
    cachedInputTokens: after.cachedInputTokens - before.cachedInputTokens,
    cacheWriteInputTokens: after.cacheWriteInputTokens - before.cacheWriteInputTokens,
    outputTokens: after.outputTokens - before.outputTokens,
    reasoningOutputTokens: after.reasoningOutputTokens - before.reasoningOutputTokens,
  };
}

function formatSandboxErrorIfMissing(sandboxDir: string): void {
  if (!existsSync(sandboxDir)) {
    throw new Error(`Sandbox directory "${sandboxDir}" does not exist. Run make-sandbox.ts first.`);
  }
}

const HUNK_HEADER_RE = /^(@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@)/;

function extractNormalizedDiffHunkLines(diff: string): { lines: string[]; hasHunk: boolean } {
  const normalized = diff.replace(/\r\n/g, '\n');
  const lines: string[] = [];
  let hasHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const line of normalized.split('\n')) {
    const inHunk = oldRemaining > 0 || newRemaining > 0;
    if (inHunk) {
      if (line.startsWith(' ')) {
        lines.push(line);
        oldRemaining = Math.max(0, oldRemaining - 1);
        newRemaining = Math.max(0, newRemaining - 1);
        continue;
      }
      if (line.startsWith('-')) {
        lines.push(line);
        oldRemaining = Math.max(0, oldRemaining - 1);
        continue;
      }
      if (line.startsWith('+')) {
        lines.push(line);
        newRemaining = Math.max(0, newRemaining - 1);
        continue;
      }
      if (line === '\\ No newline at end of file') {
        lines.push(line);
        continue;
      }
      oldRemaining = 0;
      newRemaining = 0;
    }

    if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      lines.push(line);
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch?.[1]) {
      hasHunk = true;
      lines.push(hunkMatch[1]);
      oldRemaining = hunkMatch[3] === undefined ? 1 : Number(hunkMatch[3]);
      newRemaining = hunkMatch[5] === undefined ? 1 : Number(hunkMatch[5]);
    }
  }

  return { lines, hasHunk };
}

/** Compares two unified diffs by normalized file headers, hunk ranges, and hunk body lines. */
export function diffsHaveMatchingHunks(turnDiff: string, gitDiff: string): boolean {
  const left = extractNormalizedDiffHunkLines(turnDiff);
  const right = extractNormalizedDiffHunkLines(gitDiff);
  if (!left.hasHunk || !right.hasHunk || left.lines.length !== right.lines.length) {
    return false;
  }
  return left.lines.every((line, index) => line === right.lines[index]);
}

/** Evaluates `P2`/`P12` pass/fail status based on model list counts. */
export function evaluateModelListStatus(params: {
  scenarioId: 'P2' | 'P12';
  visibleCount: number;
  allModelsCount: number;
}): 'passed' | 'failed' {
  if (params.visibleCount <= 0) {
    return 'failed';
  }
  if (params.scenarioId === 'P12' && params.allModelsCount <= 0) {
    return 'failed';
  }
  return 'passed';
}

/** Evaluates a single `P7` kill/resume repetition for duplicate writes and resumed turn presence. */
export function evaluateP7Rep(params: { markerOccurrences: number; resumedTurnsCount: number }): {
  duplicateWrite: boolean;
  passed: boolean;
} {
  const duplicateWrite = params.markerOccurrences > 1;
  return {
    duplicateWrite,
    passed: !duplicateWrite && params.resumedTurnsCount >= 1,
  };
}

/** Evaluates `P9` pass/fail status from the completed turn status. */
export function evaluateP9Status(params: {
  turnStatus: TurnPayload['status'];
}): 'passed' | 'failed' {
  return params.turnStatus === 'completed' ? 'passed' : 'failed';
}

/** Evaluates `N2` pass/fail status ensuring an error, failed turn, or warning was observed. */
export function evaluateN2Status(params: {
  hasRpcError: boolean;
  turnStatus: TurnPayload['status'] | null;
  errorNotifCount: number;
  warningNotifCount: number;
}): 'passed' | 'failed' {
  const observedFailureOrWarning =
    params.hasRpcError ||
    params.turnStatus === 'failed' ||
    params.errorNotifCount > 0 ||
    params.warningNotifCount > 0;
  return observedFailureOrWarning ? 'passed' : 'failed';
}

/** Runs offline N3 forbidden-method guard check without invoking Codex CLI or APIs. */
export async function runN3ForbiddenGuardProbe(outDir: string): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  const ndjsonFile = join(outDir, 'codex-N3.ndjson');
  const summaryFile = join(outDir, 'codex-N3.summary.json');
  const recorder = new NdjsonRecorder(ndjsonFile);

  let bytesWritten = 0;
  const spyOutput = new Writable({
    write(chunk: Buffer | string, _enc, cb) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      bytesWritten += buf.length;
      cb();
    },
  });

  const incoming = new PassThrough();
  const rawPeer = new JsonlPeer({
    input: incoming,
    output: spyOutput,
    omitJsonrpc: true,
    onLine: (dir, line) => recorder.record(dir, line),
  });
  const peer = guardedPeer(rawPeer, FORBIDDEN_CODEX_METHODS);
  const blockedMethods: string[] = [];

  for (const method of FORBIDDEN_CODEX_METHODS) {
    try {
      await peer.request(method, {});
    } catch (err) {
      if (err instanceof ForbiddenMethodError) {
        blockedMethods.push(err.method);
        recorder.record('err', `[N3] request blocked: ${err.method}`);
      } else {
        throw err;
      }
    }

    try {
      peer.notify(method, {});
    } catch (err) {
      if (err instanceof ForbiddenMethodError) {
        recorder.record('err', `[N3] notify blocked: ${err.method}`);
      } else {
        throw err;
      }
    }
  }

  peer.close();
  await recorder.close();

  const status =
    blockedMethods.length === FORBIDDEN_CODEX_METHODS.length && bytesWritten === 0
      ? 'passed'
      : 'failed';

  const outcome: ProbeOutcome = {
    scenario: 'N3',
    status,
    consumesQuota: false,
    durationMs: Date.now() - startedAt,
    ndjsonFile,
    summaryFile,
    details: {
      blockedMethods,
      bytesWritten,
    },
  };
  await writeEvidenceJson(summaryFile, outcome);
  return outcome;
}

async function runSingleTurn(options: {
  session: CodexSession;
  threadId: string;
  prompt: string;
  effort?: string | null;
  model?: string;
  timeoutMs: number;
}): Promise<{
  turnId: string;
  turn: TurnPayload;
  tokenUsage: ThreadTokenUsagePayload | null;
}> {
  const startRes = await options.session.peer.request<{ turn: TurnPayload }>('turn/start', {
    threadId: options.threadId,
    input: makeTextInput(options.prompt),
    ...(options.model ? { model: options.model } : {}),
    ...(options.effort !== undefined ? { effort: options.effort } : {}),
  });
  const turnId = startRes.turn.id;

  const completedNotif = await options.session.waitForNotification((n) => {
    if (n.method !== 'turn/completed') {
      return false;
    }
    const p = n.params as { turn?: TurnPayload };
    return p.turn?.id === turnId;
  }, options.timeoutMs);

  // Allow any immediately following tokenUsage notification to flush.
  await new Promise((r) => setTimeout(r, 150));

  const usageNotifs = options.session.notifications.filter((n) => {
    if (n.method !== 'thread/tokenUsage/updated') {
      return false;
    }
    return (n.params as ThreadTokenUsagePayload).turnId === turnId;
  });
  const usageNotif = usageNotifs.at(-1);

  return {
    turnId,
    turn: (completedNotif.params as { turn: TurnPayload }).turn,
    tokenUsage: usageNotif ? (usageNotif.params as ThreadTokenUsagePayload) : null,
  };
}

async function executeLiveScenario(
  scenarioId: Exclude<ScenarioId, 'N3'>,
  args: CodexProbeCliArgs,
  outDir: string,
): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  const ndjsonFile = join(outDir, `codex-${scenarioId}.ndjson`);
  const summaryFile = join(outDir, `codex-${scenarioId}.summary.json`);
  const recorder = new NdjsonRecorder(ndjsonFile);
  const spec = SCENARIO_MAP.get(scenarioId);
  if (!spec) {
    throw new Error(`Unknown scenario: ${scenarioId}`);
  }

  let tempCodexHome: string | null = null;
  let status: ProbeOutcome['status'] = 'passed';
  const details: Record<string, unknown> = {};

  try {
    if (scenarioId === 'P11' || scenarioId === 'N4') {
      tempCodexHome = mkdtempSync(join(tmpdir(), 'hs-empty-codex-home-'));
      const env = buildSafeCliEnv({ extra: { CODEX_HOME: tempCodexHome } });
      const session = await openCodexSession({ cwd: args.sandbox, env, recorder });
      try {
        const accountRes = await session.peer.request<CodexAccountResponse>('account/read', {
          refreshToken: false,
        });
        const blockedAuth = accountRes.requiresOpenaiAuth && accountRes.account === null;
        status = blockedAuth ? 'blocked:auth' : 'failed';
        Object.assign(details, {
          requiresOpenaiAuth: accountRes.requiresOpenaiAuth,
          hasAccount: accountRes.account !== null,
          mappedState: blockedAuth ? 'blocked:auth' : 'unexpected_auth',
        });
      } finally {
        await session.close();
      }
    } else if (scenarioId === 'P7') {
      formatSandboxErrorIfMissing(args.sandbox);
      const env = buildSafeCliEnv();
      const repResults: Array<Record<string, unknown>> = [];

      for (let rep = 1; rep <= args.reps; rep += 1) {
        ensureCleanSandbox(args.sandbox);
        const marker = `M0_P7_MARKER_REP_${rep}`;
        const targetFile = 'p7-probe.txt';
        const session1 = await openCodexSession({ cwd: args.sandbox, env, recorder });
        let threadId = '';
        let turnId = '';

        try {
          const threadRes = await session1.peer.request<{ thread: { id: string } }>(
            'thread/start',
            {
              cwd: args.sandbox,
              approvalPolicy: 'never',
              sandbox: 'workspace-write',
              ...(args.model ? { model: args.model } : {}),
            },
          );
          threadId = threadRes.thread.id;

          const turnRes = await session1.peer.request<{ turn: TurnPayload }>('turn/start', {
            threadId,
            effort: 'low',
            input: makeTextInput(
              `Create or append a single line containing exactly "${marker}" to ${targetFile}, then stop.`,
            ),
          });
          turnId = turnRes.turn.id;

          await session1.waitForNotification(
            (n) =>
              n.method === 'item/started' ||
              n.method === 'item/agentMessage/delta' ||
              n.method === 'turn/completed',
            args.timeoutMs,
          );
          await session1.child.kill();
        } finally {
          await session1.close();
        }

        const session2 = await openCodexSession({ cwd: args.sandbox, env, recorder });
        try {
          const resumeRes = await session2.peer.request<{
            thread: { id: string; turns: TurnPayload[] };
          }>('thread/resume', { threadId });
          const targetPath = join(args.sandbox, targetFile);
          const content = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : '';
          const occurrences = content.split(marker).length - 1;
          const repEval = evaluateP7Rep({
            markerOccurrences: occurrences,
            resumedTurnsCount: resumeRes.thread.turns.length,
          });
          if (!repEval.passed) {
            status = 'failed';
          }
          repResults.push({
            rep,
            threadId,
            turnId,
            resumedTurnsCount: resumeRes.thread.turns.length,
            resumedTurnStatuses: resumeRes.thread.turns.map((t) => t.status),
            markerOccurrences: occurrences,
            duplicateWrite: repEval.duplicateWrite,
            repPassed: repEval.passed,
          });
        } finally {
          await session2.close();
          ensureCleanSandbox(args.sandbox);
        }
      }

      Object.assign(details, { reps: args.reps, results: repResults });
    } else {
      formatSandboxErrorIfMissing(args.sandbox);
      const env = buildSafeCliEnv();
      const session = await openCodexSession({ cwd: args.sandbox, env, recorder });

      try {
        if (scenarioId === 'P1') {
          const res = await session.peer.request<CodexAccountResponse>('account/read', {
            refreshToken: false,
          });
          const accountType = res.account?.type ?? null;
          const planType = res.account && 'planType' in res.account ? res.account.planType : null;
          status =
            accountType === 'chatgpt' && typeof planType === 'string' && planType.length > 0
              ? 'passed'
              : 'failed';
          Object.assign(details, {
            accountType,
            planType,
            requiresOpenaiAuth: res.requiresOpenaiAuth,
            hasUserId: res.userId !== null,
          });
        } else if (scenarioId === 'P2' || scenarioId === 'P12') {
          const visible = await fetchAllModels(session.peer, false);
          const allModels =
            scenarioId === 'P12' ? await fetchAllModels(session.peer, true) : visible;
          const targetIds = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'];
          const foundTargets = Object.fromEntries(
            targetIds.map((id) => [id, allModels.some((m) => m.id === id || m.model === id)]),
          );
          status = evaluateModelListStatus({
            scenarioId,
            visibleCount: visible.length,
            allModelsCount: allModels.length,
          });
          Object.assign(details, {
            visibleCount: visible.length,
            totalIncludingHidden: allModels.length,
            targetPresence: foundTargets,
            models: allModels.map((m) => ({
              id: m.id,
              model: m.model,
              hidden: m.hidden,
              isDefault: m.isDefault,
              defaultReasoningEffort: m.defaultReasoningEffort,
              efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
              serviceTiers: m.serviceTiers.map((t) => t.id),
              additionalSpeedTiers: m.additionalSpeedTiers,
              defaultServiceTier: m.defaultServiceTier,
            })),
          });
        } else if (scenarioId === 'P3') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const run = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt: 'List the .ts files in this workspace and do not modify anything.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const turnIdMatches = run.tokenUsage?.turnId === run.turnId;
          const reasoningSubsetOk = run.tokenUsage
            ? run.tokenUsage.tokenUsage.last.reasoningOutputTokens <=
              run.tokenUsage.tokenUsage.last.outputTokens
            : false;
          status =
            run.turn.status === 'completed' && turnIdMatches && reasoningSubsetOk
              ? 'passed'
              : 'failed';
          Object.assign(details, {
            threadId: threadRes.thread.id,
            turnId: run.turnId,
            turnStatus: run.turn.status,
            turnIdMatches,
            reasoningSubsetOk,
            tokenUsage: run.tokenUsage?.tokenUsage ?? null,
          });
        } else if (scenarioId === 'P4') {
          ensureCleanSandbox(args.sandbox);
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'never',
            sandbox: 'workspace-write',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const run = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt:
              'Use the apply_patch tool directly (do not run shell commands) to add a single comment line `// m0-p4-probe` at line 1 of src/contracts/order.ts without changing any behavior.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const fileChangeItems = session.notifications.filter((n) => {
            if (n.method !== 'item/completed') {
              return false;
            }
            const p = n.params as { turnId?: string; item?: { type?: string } };
            return p.turnId === run.turnId && p.item?.type === 'fileChange';
          });
          const diffNotifs = session.notifications.filter((n) => {
            if (n.method !== 'turn/diff/updated') {
              return false;
            }
            return (n.params as { turnId?: string }).turnId === run.turnId;
          });
          const lastDiff = (diffNotifs.at(-1)?.params as { diff?: string } | undefined)?.diff ?? '';
          const gitDiffOut = runGitSync(args.sandbox, ['diff']);
          const diffMatches = diffsHaveMatchingHunks(lastDiff, gitDiffOut);
          status =
            run.turn.status === 'completed' && fileChangeItems.length > 0 && diffMatches
              ? 'passed'
              : 'failed';
          Object.assign(details, {
            turnId: run.turnId,
            turnStatus: run.turn.status,
            fileChangeCompletedCount: fileChangeItems.length,
            turnDiffUpdatedCount: diffNotifs.length,
            turnDiffMatchesGitDiff: diffMatches,
            turnDiffPreview: lastDiff.slice(0, 500),
            gitDiffPreview: gitDiffOut.slice(0, 500),
          });
          ensureCleanSandbox(args.sandbox);
        } else if (scenarioId === 'P5') {
          ensureCleanSandbox(args.sandbox);
          session.setApprovalHandler((method) => {
            if (method === 'applyPatchApproval' || method === 'execCommandApproval') {
              return { denied: { rejection: 'M0 probe P5 decline' } };
            }
            return { decision: 'decline' };
          });
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'untrusted',
            sandbox: 'workspace-write',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const run = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt:
              'Edit README.md to add the line "M0 P5 probe edit" using a file edit or command.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const dirty = getGitStatusPorcelain(args.sandbox);
          status = session.serverRequests.length > 0 && dirty.length === 0 ? 'passed' : 'failed';
          Object.assign(details, {
            turnId: run.turnId,
            turnStatus: run.turn.status,
            approvalRequestsReceived: session.serverRequests.map((r) => r.method),
            sandboxCleanAfterDecline: dirty.length === 0,
            gitStatus: dirty,
          });
          ensureCleanSandbox(args.sandbox);
        } else if (scenarioId === 'P6') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'never',
            sandbox: 'workspace-write',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const turnStartRes = await session.peer.request<{ turn: TurnPayload }>('turn/start', {
            threadId: threadRes.thread.id,
            effort: 'low',
            ...(args.model ? { model: args.model } : {}),
            input: makeTextInput(
              'Run the command `node -e "setTimeout(() => console.log(\'done\'), 30000)"` and wait for it to finish.',
            ),
          });
          const turnId = turnStartRes.turn.id;
          await session.waitForNotification(
            (n) =>
              (n.method === 'item/started' &&
                (n.params as { turnId?: string }).turnId === turnId) ||
              (n.method === 'turn/completed' &&
                (n.params as { turn?: TurnPayload }).turn?.id === turnId),
            args.timeoutMs,
          );
          const interruptSentAt = Date.now();
          await session.peer.request('turn/interrupt', {
            threadId: threadRes.thread.id,
            turnId,
          });
          const completed = await session.waitForNotification(
            (n) =>
              n.method === 'turn/completed' &&
              (n.params as { turn?: TurnPayload }).turn?.id === turnId,
            10_000,
          );
          const interruptLatencyMs = Date.now() - interruptSentAt;
          const turn = (completed.params as { turn: TurnPayload }).turn;
          status = turn.status === 'interrupted' && interruptLatencyMs < 5000 ? 'passed' : 'failed';
          Object.assign(details, {
            turnId,
            turnStatus: turn.status,
            interruptLatencyMs,
          });
        } else if (scenarioId === 'P8') {
          const pre = await session.peer.request<CodexRateLimitsResponse>(
            'account/rateLimits/read',
            {},
          );
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const run = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt: 'Reply with OK and do not modify files.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          await new Promise((r) => setTimeout(r, 2000));
          const post = await session.peer.request<CodexRateLimitsResponse>(
            'account/rateLimits/read',
            {},
          );
          const pushUpdates = session.notifications.filter(
            (n) => n.method === 'account/rateLimits/updated',
          );
          const hasWindowFields =
            pre.rateLimitsByLimitId !== null &&
            Object.values(pre.rateLimitsByLimitId).some(
              (snap) =>
                snap.primary?.windowDurationMins !== null && snap.primary?.resetsAt !== null,
            );
          status = hasWindowFields ? 'passed' : 'failed';
          Object.assign(details, {
            turnId: run.turnId,
            preRateLimits: {
              ordinaryUsageAllowed: pre.ordinaryUsageAllowed,
              rateLimitsByLimitId: pre.rateLimitsByLimitId,
            },
            postRateLimits: {
              ordinaryUsageAllowed: post.ordinaryUsageAllowed,
              rateLimitsByLimitId: post.rateLimitsByLimitId,
            },
            rateLimitsUpdatedCount: pushUpdates.length,
          });
        } else if (scenarioId === 'P9') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const run = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt: 'Reply with the single word PONG.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const byMethod = new Map<string, number>();
          const seenExact = new Set<string>();
          let duplicateCount = 0;
          for (const n of session.notifications) {
            byMethod.set(n.method, (byMethod.get(n.method) ?? 0) + 1);
            const sig = `${n.method}:${JSON.stringify(n.params)}`;
            if (seenExact.has(sig)) {
              duplicateCount += 1;
            }
            seenExact.add(sig);
          }
          status = evaluateP9Status({ turnStatus: run.turn.status });
          Object.assign(details, {
            turnId: run.turnId,
            turnStatus: run.turn.status,
            totalNotifications: session.notifications.length,
            exactDuplicateNotifications: duplicateCount,
            methodCounts: Object.fromEntries(byMethod.entries()),
          });
        } else if (scenarioId === 'P10') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          const t1 = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt: 'Reply with ONE.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const t2 = await runSingleTurn({
            session,
            threadId: threadRes.thread.id,
            prompt: 'Reply with TWO.',
            effort: 'low',
            model: args.model,
            timeoutMs: args.timeoutMs,
          });
          const deltaTotal =
            t1.tokenUsage && t2.tokenUsage
              ? subtractBreakdown(t2.tokenUsage.tokenUsage.total, t1.tokenUsage.tokenUsage.total)
              : null;
          const t2Last = t2.tokenUsage?.tokenUsage.last ?? null;
          const matchesDelta =
            deltaTotal !== null &&
            t2Last !== null &&
            deltaTotal.inputTokens === t2Last.inputTokens &&
            deltaTotal.cachedInputTokens === t2Last.cachedInputTokens &&
            deltaTotal.cacheWriteInputTokens === t2Last.cacheWriteInputTokens &&
            deltaTotal.outputTokens === t2Last.outputTokens &&
            deltaTotal.reasoningOutputTokens === t2Last.reasoningOutputTokens &&
            deltaTotal.totalTokens === t2Last.totalTokens;
          status =
            t1.turn.status === 'completed' &&
            t2.turn.status === 'completed' &&
            t1.tokenUsage !== null &&
            t2.tokenUsage !== null
              ? 'passed'
              : 'failed';
          Object.assign(details, {
            threadId: threadRes.thread.id,
            turn1: t1.tokenUsage,
            turn2: t2.tokenUsage,
            computedTotalDelta: deltaTotal,
            turn2LastEqualsTotalDelta: matchesDelta,
          });
        } else if (scenarioId === 'N1') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
          });
          let rpcError: { code: number; message: string; data?: unknown } | null = null;
          let turnResult: TurnPayload | null = null;
          try {
            const run = await runSingleTurn({
              session,
              threadId: threadRes.thread.id,
              prompt: 'Say hello.',
              model: 'hs-nonexistent-model-xyz-999',
              effort: 'low',
              timeoutMs: args.timeoutMs,
            });
            turnResult = run.turn;
          } catch (err) {
            if (err instanceof JsonRpcRemoteError) {
              rpcError = { code: err.code, message: err.message, data: err.data };
            } else {
              throw err;
            }
          }
          const errorNotifs = session.notifications.filter((n) => n.method === 'error');
          const failedCleanly =
            rpcError !== null || turnResult?.status === 'failed' || errorNotifs.length > 0;
          status = failedCleanly ? 'passed' : 'failed';
          Object.assign(details, {
            rpcError,
            turnStatus: turnResult?.status ?? null,
            turnError: turnResult?.error ?? null,
            errorNotifications: errorNotifs.map((n) => n.params),
          });
        } else if (scenarioId === 'N2') {
          const threadRes = await session.peer.request<{ thread: { id: string } }>('thread/start', {
            cwd: args.sandbox,
            approvalPolicy: 'on-request',
            sandbox: 'read-only',
            ephemeral: true,
            ...(args.model ? { model: args.model } : {}),
          });
          let rpcError: { code: number; message: string; data?: unknown } | null = null;
          let turnResult: TurnPayload | null = null;
          try {
            const run = await runSingleTurn({
              session,
              threadId: threadRes.thread.id,
              prompt: 'Reply with OK.',
              effort: 'unsupported-effort-xyz',
              model: args.model,
              timeoutMs: args.timeoutMs,
            });
            turnResult = run.turn;
          } catch (err) {
            if (err instanceof JsonRpcRemoteError) {
              rpcError = { code: err.code, message: err.message, data: err.data };
            } else {
              throw err;
            }
          }
          const errorNotifs = session.notifications.filter((n) => n.method === 'error');
          const warningNotifs = session.notifications.filter(
            (n) => n.method === 'warning' || n.method === 'configWarning',
          );
          status = evaluateN2Status({
            hasRpcError: rpcError !== null,
            turnStatus: turnResult?.status ?? null,
            errorNotifCount: errorNotifs.length,
            warningNotifCount: warningNotifs.length,
          });
          Object.assign(details, {
            rpcError,
            turnStatus: turnResult?.status ?? null,
            turnError: turnResult?.error ?? null,
            errorNotifications: errorNotifs.map((n) => n.params),
            warningNotifications: warningNotifs.map((n) => n.params),
          });
        }
      } finally {
        await session.close();
      }
    }
  } finally {
    await recorder.close();
    if (tempCodexHome) {
      rmSync(tempCodexHome, { recursive: true, force: true });
    }
  }

  const outcome: ProbeOutcome = {
    scenario: scenarioId,
    status,
    consumesQuota: spec.consumesQuota,
    durationMs: Date.now() - startedAt,
    ndjsonFile,
    summaryFile,
    details,
  };
  await writeEvidenceJson(summaryFile, outcome);
  return outcome;
}

/** Executes the requested Codex M0 probe scenarios after enforcing `--confirm-quota`. */
export async function runCodexProbes(args: CodexProbeCliArgs): Promise<ProbeOutcome[]> {
  const selected = resolveScenarioSelection(args.scenario);
  assertQuotaGuard(selected, args.confirmQuota);

  const outDir = evidenceDir(args.date);
  const outcomes: ProbeOutcome[] = [];

  for (const spec of selected) {
    if (spec.id === 'N3') {
      outcomes.push(await runN3ForbiddenGuardProbe(outDir));
    } else {
      outcomes.push(await executeLiveScenario(spec.id, args, outDir));
    }
  }

  if (outcomes.length > 1) {
    await writeEvidenceJson(join(outDir, `codex-batch-${args.scenario}.summary.json`), {
      selector: args.scenario,
      date: args.date,
      sandbox: resolve(args.sandbox),
      outcomes,
    });
  }

  return outcomes;
}

function formatUsage(): string {
  const scenarioIds = SCENARIO_CATALOG.map((s) => `${s.id} (${s.title})`).join('\n  ');
  return [
    'Usage: node --import ./tools/m0/src/ts-register.mjs tools/m0/src/codex-probe.ts --scenario <id|all|readonly-only> [options]',
    '',
    'Options:',
    '  --scenario <id|all|readonly-only>  Scenario(s) to run (required)',
    '  --confirm-quota                    Required for any scenario invoking turn/start',
    '  --date <YYYY-MM-DD>                Evidence date folder (default: local today)',
    '  --sandbox <path>                   Sandbox repo path (default: C:\\hs-poc\\sandbox)',
    '  --reps <n>                         Repetitions for P7 kill/resume (default: 5)',
    '  --model <id>                       Optional model override for turn scenarios',
    '  --timeout-ms <n>                   Per-turn timeout in ms (default: 90000)',
    '  --help, -h                         Show help',
    '',
    'Scenarios:',
    `  ${scenarioIds}`,
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parseCodexProbeArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(formatUsage());
    return;
  }

  const outcomes = await runCodexProbes(args);
  process.stdout.write(`${JSON.stringify({ outcomes }, null, 2)}\n`);

  if (outcomes.some((o) => o.status === 'failed')) {
    process.exitCode = 1;
  }
}

if (isEntrypoint(import.meta.url)) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}

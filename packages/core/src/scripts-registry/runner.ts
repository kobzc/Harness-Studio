import { join } from 'node:path';
import type { ScriptRunResult } from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';
import type { ScriptsRepo } from '../db/repos/scripts.js';
import { runGit } from '../git/git.js';
import { treeStateHash } from '../git/tree-hash.js';
import { buildChildEnv } from '../proc/env.js';
import { killTree } from '../proc/kill-tree.js';
import { type ResolvedCommand, resolveCommand } from '../proc/resolve-command.js';
import { spawnSafe } from '../proc/run.js';
import { NdjsonRecorder, type NdjsonRecorderOptions } from '../raw/ndjson-recorder.js';
import type { RegisteredScriptManifest, ScriptExecutionContext } from './manifest.js';
import type { ScriptRegistry } from './registry.js';

export type ScriptRunnerErrorCode = 'SCRIPT_NOT_FOUND';

/** Structured domain error thrown by `ScriptRunner` when a script cannot be dispatched. */
export class ScriptRunnerError extends Error {
  readonly code: ScriptRunnerErrorCode;

  constructor(code: ScriptRunnerErrorCode, message: string) {
    super(message);
    this.name = 'ScriptRunnerError';
    this.code = code;
  }
}

export interface ScriptRunnerOptions {
  recording?: (projectId: string | null, taskId: string | null) => NdjsonRecorderOptions;
  registry: ScriptRegistry;
  scriptsRepo: ScriptsRepo;
  repos?: Repositories;
  rawDir?: string;
  defaultCwd?: string;
  baseEnv?: NodeJS.ProcessEnv;
  now?: () => Date;
  monotonicNow?: () => number;
}

export interface RunScriptOptions {
  cwd?: string;
  projectId?: string | null;
  taskId?: string | null;
}

interface TreeSnapshot {
  gitRoot: string;
  hash: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

function normalizePersistedArgs(args: unknown): Record<string, unknown> {
  return isPlainObject(args) ? args : { _raw: args };
}

function recordLines(
  recorder: NdjsonRecorder | null,
  dir: 'in' | 'out' | 'err',
  text: string,
): void {
  if (!recorder || text.length === 0) {
    return;
  }
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.length > 0) {
      recorder.record(dir, line);
    }
  }
}

async function captureGitTreeSnapshot(
  cwd: string,
  env: Readonly<Record<string, string>>,
): Promise<TreeSnapshot | null> {
  try {
    const top = await runGit(cwd, ['rev-parse', '--show-toplevel'], {
      env,
      allowNonZero: true,
    });
    if (top.code !== 0) {
      return null;
    }
    const gitRoot = top.stdout.trim();
    if (gitRoot.length === 0) {
      return null;
    }
    const hash = await treeStateHash(gitRoot, { env });
    return { gitRoot, hash };
  } catch {
    return null;
  }
}

async function didMutateReadOnlyRepo(
  before: TreeSnapshot | null,
  env: Readonly<Record<string, string>>,
): Promise<boolean> {
  if (!before) {
    return false;
  }
  try {
    const afterHash = await treeStateHash(before.gitRoot, { env });
    return afterHash !== before.hash;
  } catch {
    // If repository state became unreadable/corrupted during a read-only run, treat as violation.
    return true;
  }
}

function resolveEffectiveCwd(
  parsedArgs: Record<string, unknown>,
  options: RunScriptOptions | undefined,
  repos: Repositories | undefined,
  defaultCwd: string,
): string {
  if (options?.cwd && options.cwd.trim().length > 0) {
    return options.cwd;
  }
  if (typeof parsedArgs.worktreePath === 'string' && parsedArgs.worktreePath.trim().length > 0) {
    return parsedArgs.worktreePath;
  }
  if (typeof parsedArgs.repoPath === 'string' && parsedArgs.repoPath.trim().length > 0) {
    return parsedArgs.repoPath;
  }
  if (typeof parsedArgs.projectRoot === 'string' && parsedArgs.projectRoot.trim().length > 0) {
    return parsedArgs.projectRoot;
  }
  const projectId =
    options?.projectId ?? (typeof parsedArgs.projectId === 'string' ? parsedArgs.projectId : null);
  if (projectId && repos) {
    const project = repos.projects.getById(projectId);
    if (project) {
      return project.rootPath;
    }
  }
  return defaultCwd;
}

async function resolveSubprocessCommand(
  command: string,
  env: Record<string, string>,
): Promise<ResolvedCommand> {
  if (command === process.execPath) {
    return {
      file: process.execPath,
      prefixArgs: [],
      via: 'exe',
    };
  }
  return resolveCommand(command, env);
}

/**
 * Executes registered deterministic scripts with strict safety invariants:
 * quarantine gate, Zod input/output validation, read-only `treeStateHash` verification,
 * sanitized environment (`buildChildEnv`), bounded execution with process-tree kill on timeout,
 * redacted raw NDJSON capture, and SQLite persistence via `ScriptsRepo`.
 */
export class ScriptRunner {
  private readonly recording?: ScriptRunnerOptions['recording'];
  private readonly registry: ScriptRegistry;
  private readonly scriptsRepo: ScriptsRepo;
  private readonly repos?: Repositories;
  private readonly rawDir?: string;
  private readonly defaultCwd: string;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly now: () => Date;
  private readonly monotonicNow: () => number;

  constructor(options: ScriptRunnerOptions) {
    this.registry = options.registry;
    this.recording = options.recording;
    this.scriptsRepo = options.scriptsRepo;
    this.repos = options.repos;
    this.rawDir = options.rawDir;
    this.defaultCwd = options.defaultCwd ?? process.cwd();
    this.baseEnv = options.baseEnv ?? process.env;
    this.now = options.now ?? (() => new Date());
    this.monotonicNow = options.monotonicNow ?? (() => performance.now());
  }

  async run<T = unknown>(
    scriptId: string,
    rawArgs: Record<string, unknown> = {},
    options?: RunScriptOptions,
  ): Promise<ScriptRunResult<T>> {
    const manifest = this.registry.get(scriptId);
    if (!manifest) {
      throw new ScriptRunnerError('SCRIPT_NOT_FOUND', `Script not found: ${scriptId}`);
    }

    const projectId =
      options?.projectId ??
      (isPlainObject(rawArgs) && typeof rawArgs.projectId === 'string' ? rawArgs.projectId : null);
    const taskId =
      options?.taskId ??
      (isPlainObject(rawArgs) && typeof rawArgs.taskId === 'string' ? rawArgs.taskId : null);
    const persistedArgs = normalizePersistedArgs(rawArgs);
    const startedAt = this.now().toISOString();

    // 1. Quarantine gate (before validation or execution)
    if (this.scriptsRepo.isQuarantined(manifest.id)) {
      const record = this.scriptsRepo.recordRun({
        id: ulid(),
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        projectId,
        taskId,
        args: persistedArgs,
        status: 'quarantined',
        quarantined: true,
        wallMs: 0,
        rawRef: null,
        startedAt,
      });

      return {
        runId: record.id,
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        status: 'quarantined',
        quarantined: true,
        wallMs: 0,
        error: `Script "${manifest.id}" is quarantined and blocked from execution`,
        rawRef: null,
      };
    }

    // 2. Input schema validation (before execution)
    const parsedInput = manifest.inputSchema.safeParse(rawArgs);
    if (!parsedInput.success) {
      const errorMsg = `Invalid input arguments for "${manifest.id}": ${formatZodIssues(parsedInput.error)}`;
      const record = this.scriptsRepo.recordRun({
        id: ulid(),
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        projectId,
        taskId,
        args: persistedArgs,
        status: 'error',
        quarantined: false,
        wallMs: 0,
        rawRef: null,
        startedAt,
      });

      return {
        runId: record.id,
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        status: 'error',
        quarantined: false,
        wallMs: 0,
        error: errorMsg,
        rawRef: null,
      };
    }

    const runId = ulid();
    const effectiveCwd = resolveEffectiveCwd(
      parsedInput.data,
      options,
      this.repos,
      this.defaultCwd,
    );
    const extraEnv = manifest.executor.kind === 'subprocess' ? manifest.executor.env : undefined;
    const childEnv = buildChildEnv(this.baseEnv, extraEnv);

    // 3. Pre-run treeStateHash when readOnly and inside a Git repo
    const beforeSnapshot = manifest.effects.readOnly
      ? await captureGitTreeSnapshot(effectiveCwd, childEnv)
      : null;

    const rawFilePath = this.rawDir ? join(this.rawDir, 'scripts', `${runId}.ndjson`) : null;
    const recorder = rawFilePath
      ? new NdjsonRecorder(rawFilePath, this.recording?.(projectId, taskId))
      : null;
    const startMonotonic = this.monotonicNow();

    try {
      const outcome = await this.executeManifest(
        manifest,
        parsedInput.data,
        {
          runId,
          cwd: effectiveCwd,
          projectId,
          taskId,
          env: childEnv,
        },
        recorder,
      );

      const wallMs = Math.max(0, Math.round(this.monotonicNow() - startMonotonic));

      // 4. Post-run read-only verification (always checked, even on error or timeout)
      if (manifest.effects.readOnly && (await didMutateReadOnlyRepo(beforeSnapshot, childEnv))) {
        const errorMsg = `Read-only script "${manifest.id}" mutated repository state and has been quarantined`;
        recorder?.record('err', errorMsg);
        await recorder?.close();

        this.scriptsRepo.recordRun({
          id: runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          projectId,
          taskId,
          args: parsedInput.data,
          status: 'quarantined',
          quarantined: true,
          wallMs,
          rawRef: rawFilePath,
          startedAt,
        });

        return {
          runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          status: 'quarantined',
          quarantined: true,
          wallMs,
          error: errorMsg,
          rawRef: rawFilePath,
        };
      }

      await recorder?.close();

      if (outcome.status === 'timeout') {
        this.scriptsRepo.recordRun({
          id: runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          projectId,
          taskId,
          args: parsedInput.data,
          status: 'timeout',
          quarantined: false,
          wallMs,
          rawRef: rawFilePath,
          startedAt,
        });

        return {
          runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          status: 'timeout',
          quarantined: false,
          wallMs,
          error: outcome.error,
          rawRef: rawFilePath,
        };
      }

      if (outcome.status === 'error') {
        this.scriptsRepo.recordRun({
          id: runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          projectId,
          taskId,
          args: parsedInput.data,
          status: 'error',
          quarantined: false,
          wallMs,
          rawRef: rawFilePath,
          startedAt,
        });

        return {
          runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          status: 'error',
          quarantined: false,
          wallMs,
          error: outcome.error,
          rawRef: rawFilePath,
        };
      }

      // 5. Output schema validation
      const parsedOutput = manifest.outputSchema.safeParse(outcome.rawOutput);
      if (!parsedOutput.success) {
        const errorMsg = `Output schema validation failed for "${manifest.id}": ${formatZodIssues(parsedOutput.error)}`;
        this.scriptsRepo.recordRun({
          id: runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          projectId,
          taskId,
          args: parsedInput.data,
          status: 'error',
          quarantined: false,
          wallMs,
          rawRef: rawFilePath,
          startedAt,
        });

        return {
          runId,
          scriptId: manifest.id,
          scriptVersion: manifest.version,
          status: 'error',
          quarantined: false,
          wallMs,
          error: errorMsg,
          rawRef: rawFilePath,
        };
      }

      this.scriptsRepo.recordRun({
        id: runId,
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        projectId,
        taskId,
        args: parsedInput.data,
        status: 'ok',
        quarantined: false,
        wallMs,
        rawRef: rawFilePath,
        startedAt,
      });

      return {
        runId,
        scriptId: manifest.id,
        scriptVersion: manifest.version,
        status: 'ok',
        quarantined: false,
        wallMs,
        output: parsedOutput.data as T,
        rawRef: rawFilePath,
      };
    } finally {
      await recorder?.close().catch(() => undefined);
    }
  }

  private async executeManifest(
    manifest: RegisteredScriptManifest,
    input: Record<string, unknown>,
    baseCtx: Omit<ScriptExecutionContext, 'signal' | 'repos'>,
    recorder: NdjsonRecorder | null,
  ): Promise<
    | { status: 'ok'; rawOutput: unknown }
    | { status: 'timeout'; error: string }
    | { status: 'error'; error: string }
  > {
    const timeoutMs = Math.max(1, Math.round(manifest.limits.timeoutS * 1000));
    const maxStdoutBytes = Math.max(1, Math.round(manifest.limits.maxStdoutKb * 1024));
    const executor = manifest.executor;

    if (executor.kind === 'subprocess') {
      const ctx: ScriptExecutionContext = {
        ...baseCtx,
        signal: new AbortController().signal,
        repos: this.repos,
      };
      const envRecord: Record<string, string> = { ...baseCtx.env };
      let resolved: ResolvedCommand;
      try {
        resolved = await resolveSubprocessCommand(executor.command, envRecord);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        recorder?.record('err', message);
        return { status: 'error', error: message };
      }

      let cmdArgs: string[];
      let stdinPayload: string | undefined;
      try {
        cmdArgs = executor.buildArgs(input, ctx);
        stdinPayload = executor.stdin?.(input, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        recorder?.record('err', message);
        return { status: 'error', error: message };
      }

      let childResult: Awaited<ReturnType<typeof spawnSafe>['result']>;
      let childPid: number | undefined;
      try {
        const safeChild = spawnSafe(resolved, cmdArgs, {
          cwd: baseCtx.cwd,
          env: envRecord,
          timeoutMs,
          maxStdoutBytes,
          stdin: stdinPayload !== undefined ? 'pipe' : 'ignore',
        });
        childPid = safeChild.pid;

        if (stdinPayload !== undefined && safeChild.stdin) {
          recordLines(recorder, 'in', stdinPayload);
          safeChild.stdin.on('error', () => {
            // Ignore EPIPE when child exits before consuming stdin.
          });
          safeChild.stdin.end(stdinPayload, 'utf8');
        }

        childResult = await safeChild.result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        recorder?.record('err', message);
        return { status: 'error', error: message };
      }

      recordLines(recorder, 'out', childResult.stdout);
      recordLines(recorder, 'err', childResult.stderr);

      if (childResult.timedOut) {
        if (childPid !== undefined) {
          // Ensure tree termination has fully completed before returning.
          await killTree(childPid);
        }
        return {
          status: 'timeout',
          error: `Script "${manifest.id}" timed out after ${manifest.limits.timeoutS}s`,
        };
      }

      if (childResult.truncated) {
        return {
          status: 'error',
          error: `Script "${manifest.id}" stdout exceeded limit of ${manifest.limits.maxStdoutKb} KB`,
        };
      }

      if (childResult.code !== 0) {
        const stderrTail = childResult.stderr.trim();
        const detail = stderrTail.length > 0 ? `: ${stderrTail}` : '';
        return {
          status: 'error',
          error: `Script "${manifest.id}" exited with code ${String(childResult.code)}${detail}`,
        };
      }

      const trimmedStdout = childResult.stdout.trim();
      if (trimmedStdout.length === 0) {
        return {
          status: 'error',
          error: `Script "${manifest.id}" produced empty stdout; expected JSON output`,
        };
      }

      try {
        const parsed = JSON.parse(trimmedStdout) as unknown;
        return { status: 'ok', rawOutput: parsed };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          status: 'error',
          error: `Script "${manifest.id}" stdout is not valid JSON: ${message}`,
        };
      }
    }

    // In-process handler executor with timeout and serialized size guard
    const controller = new AbortController();
    const ctx: ScriptExecutionContext = {
      ...baseCtx,
      signal: controller.signal,
      repos: this.repos,
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<{ kind: 'timeout' }>((resolveTimeout) => {
      timer = setTimeout(() => {
        controller.abort();
        resolveTimeout({ kind: 'timeout' });
      }, timeoutMs);
    });

    const handlerPromise = Promise.resolve()
      .then(() => executor.run(input, ctx))
      .then(
        (rawOutput) => ({ kind: 'ok' as const, rawOutput }),
        (err: unknown) => ({ kind: 'error' as const, err }),
      );

    try {
      const settled = await Promise.race([handlerPromise, timeoutPromise]);
      if (settled.kind === 'timeout') {
        const msg = `Script "${manifest.id}" timed out after ${manifest.limits.timeoutS}s`;
        recorder?.record('err', msg);
        return { status: 'timeout', error: msg };
      }

      if (settled.kind === 'error') {
        const message = settled.err instanceof Error ? settled.err.message : String(settled.err);
        recorder?.record('err', message);
        return { status: 'error', error: message };
      }

      let serialized: string;
      try {
        serialized = JSON.stringify(settled.rawOutput);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          status: 'error',
          error: `Script "${manifest.id}" output is not JSON-serializable: ${message}`,
        };
      }

      if (serialized === undefined) {
        return {
          status: 'error',
          error: `Script "${manifest.id}" produced undefined output`,
        };
      }

      if (Buffer.byteLength(serialized, 'utf8') > maxStdoutBytes) {
        return {
          status: 'error',
          error: `Script "${manifest.id}" output exceeded limit of ${manifest.limits.maxStdoutKb} KB`,
        };
      }

      recorder?.record('out', serialized);
      return { status: 'ok', rawOutput: settled.rawOutput };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}

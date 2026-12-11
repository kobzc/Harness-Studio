import type { ScriptInfo, ScriptTriggerPolicy } from '@hs/protocol';
import type { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';

export interface ScriptExecutionContext {
  readonly runId: string;
  readonly cwd: string;
  readonly projectId: string | null;
  readonly taskId: string | null;
  readonly signal: AbortSignal;
  readonly env: Readonly<Record<string, string>>;
  readonly repos?: Repositories;
}

export interface HandlerScriptExecutor<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> {
  readonly kind: 'handler';
  run(input: TInput, ctx: ScriptExecutionContext): Promise<TOutput> | TOutput;
}

export interface SubprocessScriptExecutor<
  TInput extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly kind: 'subprocess';
  readonly command: string;
  buildArgs(input: TInput, ctx: ScriptExecutionContext): string[];
  stdin?(input: TInput, ctx: ScriptExecutionContext): string | undefined;
  readonly env?: Record<string, string>;
}

export type ScriptExecutor<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> = HandlerScriptExecutor<TInput, TOutput> | SubprocessScriptExecutor<TInput>;

export interface ScriptManifest<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> extends ScriptInfo {
  readonly inputSchema: z.ZodType<TInput>;
  readonly outputSchema: z.ZodType<TOutput>;
  readonly executor: ScriptExecutor<TInput, TOutput>;
}

export interface RegisteredScriptManifest extends ScriptInfo {
  readonly inputSchema: z.ZodType<Record<string, unknown>>;
  readonly outputSchema: z.ZodType<unknown>;
  readonly executor: ScriptExecutor<Record<string, unknown>, unknown>;
}

const VALID_POLICIES = new Set<ScriptTriggerPolicy>(['manual', 'event', 'n0']);

/** Validates static invariants of a `ScriptManifest` at registration time. */
export function validateScriptManifest(manifest: ScriptInfo): void {
  if (manifest.id.trim().length === 0) {
    throw new Error('Script manifest id must not be empty');
  }
  if (manifest.version.trim().length === 0) {
    throw new Error(`Script "${manifest.id}" version must not be empty`);
  }
  if (!Number.isFinite(manifest.limits.timeoutS) || manifest.limits.timeoutS <= 0) {
    throw new Error(`Script "${manifest.id}" limits.timeoutS must be a positive finite number`);
  }
  if (!Number.isFinite(manifest.limits.maxStdoutKb) || manifest.limits.maxStdoutKb <= 0) {
    throw new Error(`Script "${manifest.id}" limits.maxStdoutKb must be a positive finite number`);
  }
  if (
    manifest.effects.readOnly &&
    (manifest.effects.writePaths.length > 0 || manifest.effects.mutatesLocalState)
  ) {
    throw new Error(`Read-only script "${manifest.id}" must declare an empty writePaths list`);
  }
  if (manifest.policy.length === 0) {
    throw new Error(`Script "${manifest.id}" must declare at least one trigger policy`);
  }
  for (const trigger of manifest.policy) {
    if (!VALID_POLICIES.has(trigger)) {
      throw new Error(`Script "${manifest.id}" has invalid trigger policy: ${String(trigger)}`);
    }
  }
}

/** Strips non-serializable Zod schemas and executors from a manifest to produce protocol `ScriptInfo`. */
export function toScriptInfo(manifest: ScriptInfo): ScriptInfo {
  return {
    id: manifest.id,
    version: manifest.version,
    ...(manifest.description !== undefined ? { description: manifest.description } : {}),
    effects: {
      readOnly: manifest.effects.readOnly,
      writePaths: [...manifest.effects.writePaths],
      ...(manifest.effects.mutatesLocalState ? { mutatesLocalState: true } : {}),
    },
    limits: {
      timeoutS: manifest.limits.timeoutS,
      maxStdoutKb: manifest.limits.maxStdoutKb,
    },
    policy: [...manifest.policy],
  };
}

/** Widens a strongly typed manifest into a registry-storable manifest without unsafe `any`. */
export function toRegisteredManifest<TInput extends Record<string, unknown>, TOutput>(
  manifest: ScriptManifest<TInput, TOutput>,
): RegisteredScriptManifest {
  validateScriptManifest(manifest);
  const rawExecutor = manifest.executor;
  let executor: ScriptExecutor<Record<string, unknown>, unknown>;

  if (rawExecutor.kind === 'handler') {
    executor = {
      kind: 'handler',
      run: (input, ctx) => rawExecutor.run(input as TInput, ctx),
    };
  } else {
    const stdinFn = rawExecutor.stdin;
    executor = {
      kind: 'subprocess',
      command: rawExecutor.command,
      buildArgs: (input, ctx) => rawExecutor.buildArgs(input as TInput, ctx),
      ...(stdinFn
        ? {
            stdin: (input: Record<string, unknown>, ctx: ScriptExecutionContext) =>
              stdinFn(input as TInput, ctx),
          }
        : {}),
      ...(rawExecutor.env ? { env: { ...rawExecutor.env } } : {}),
    };
  }

  return {
    ...toScriptInfo(manifest),
    inputSchema: manifest.inputSchema as z.ZodType<Record<string, unknown>>,
    outputSchema: manifest.outputSchema as z.ZodType<unknown>,
    executor,
  };
}

#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ScriptInfo, ScriptRunResult } from '@hs/protocol';
import { z } from 'zod';
import { buildReportFromRepo } from './report-build/index.js';
import { applyRoutingFiles, RoutingApplyError } from './routing-apply/index.js';
import { VerifyConfigError } from './verify-bundle/config.js';
import { runVerifyBundle } from './verify-bundle/index.js';

export interface CliScriptDefinition {
  readonly info: ScriptInfo;
  run(args: Record<string, unknown>, ctx: { cwd: string }): Promise<unknown>;
}

export interface ScriptsCliIo {
  stdin?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  cwd?: string;
  scripts?: readonly CliScriptDefinition[];
}

interface ParsedCliArgs {
  command: string | null;
  argsJson?: string;
  cwd?: string;
  envelope: boolean;
  help: boolean;
  error?: string;
}

const CLI_USAGE =
  'Usage: hs-scripts <list | script-id> [--args <json>] [--cwd <path>] [--envelope]';

const VerifyBundleCliArgsSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    worktreePath: z.string().min(1).optional(),
    repoRoot: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    rawDir: z.string().min(1).optional(),
  })
  .strict();

const ReportBuildCliArgsSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    worktreePath: z.string().min(1).optional(),
    repoRoot: z.string().min(1).optional(),
    projectName: z.string().min(1).optional(),
    base: z.string().min(1).optional(),
    summary: z.string().optional(),
  })
  .strict();

const RoutingApplyCliArgsSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    projectRoot: z.string().min(1).optional(),
    worktreePath: z.string().min(1).optional(),
    repoRoot: z.string().min(1).optional(),
    version: z.number().int().positive().default(1),
    policy: z.union([z.string().min(1), z.record(z.string(), z.unknown())]),
  })
  .strict();

function createBuiltinCliScripts(): CliScriptDefinition[] {
  return [
    {
      info: {
        id: 'report.build',
        version: '0.1.0',
        description: 'Builds deterministic post-task markdown and JSON verification report',
        effects: { readOnly: true, writePaths: [] },
        limits: { timeoutS: 60, maxStdoutKb: 512 },
        policy: ['manual', 'n0'],
      },
      async run(rawArgs, ctx) {
        const parsed = ReportBuildCliArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((issue) => {
              const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
              return `${path}${issue.message}`;
            })
            .join('; ');
          throw new Error(`Invalid input arguments for "report.build": ${issues}`);
        }

        const repoRoot = parsed.data.worktreePath ?? parsed.data.repoRoot ?? ctx.cwd;
        return buildReportFromRepo({
          repoRoot,
          projectName: parsed.data.projectName,
          baseRef: parsed.data.base,
          summary: parsed.data.summary,
        });
      },
    },
    {
      info: {
        id: 'routing.apply',
        version: '0.1.0',
        description: 'Applies validated routing policy and regenerates active-routing.md',
        effects: {
          readOnly: false,
          writePaths: [
            '.harness-studio/active-routing.md',
            'AGENTS.md',
            'CLAUDE.md',
            '.gemini/GEMINI.md',
          ],
        },
        limits: { timeoutS: 30, maxStdoutKb: 128 },
        policy: ['manual'],
      },
      async run(rawArgs, ctx) {
        const parsed = RoutingApplyCliArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((issue) => {
              const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
              return `${path}${issue.message}`;
            })
            .join('; ');
          throw new Error(`Invalid input arguments for "routing.apply": ${issues}`);
        }

        const projectRoot =
          parsed.data.projectRoot ?? parsed.data.worktreePath ?? parsed.data.repoRoot ?? ctx.cwd;
        const applied = await applyRoutingFiles({
          projectRoot,
          policy: parsed.data.policy,
          version: parsed.data.version,
        });
        return {
          policyVersion: applied.policyVersion,
          activeRoutingMd: applied.activeRoutingMd,
        };
      },
    },
    {
      info: {
        id: 'verify.bundle',
        version: '0.1.0',
        description: 'Runs deterministic verification steps bound to HEAD SHA and treeStateHash',
        effects: { readOnly: true, writePaths: [] },
        limits: { timeoutS: 300, maxStdoutKb: 512 },
        policy: ['manual', 'event'],
      },
      async run(rawArgs, ctx) {
        const parsed = VerifyBundleCliArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((issue) => {
              const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
              return `${path}${issue.message}`;
            })
            .join('; ');
          throw new Error(`Invalid input arguments for "verify.bundle": ${issues}`);
        }

        const repoRoot = parsed.data.worktreePath ?? parsed.data.repoRoot ?? ctx.cwd;
        return runVerifyBundle({
          repoRoot,
          rawDir: parsed.data.rawDir,
        });
      },
    },
  ];
}

function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let command: string | null = null;
  let argsJson: string | undefined;
  let cwd: string | undefined;
  let envelope = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }

    if (token === '--args') {
      const next = argv[i + 1];
      if (next === undefined) {
        return { command, envelope, help, error: 'Missing JSON value for --args' };
      }
      argsJson = next;
      i += 1;
      continue;
    }

    if (token.startsWith('--args=')) {
      argsJson = token.slice('--args='.length);
      continue;
    }

    if (token === '--cwd') {
      const next = argv[i + 1];
      if (next === undefined) {
        return { command, envelope, help, error: 'Missing path value for --cwd' };
      }
      cwd = next;
      i += 1;
      continue;
    }

    if (token.startsWith('--cwd=')) {
      cwd = token.slice('--cwd='.length);
      continue;
    }

    if (token === '--envelope') {
      envelope = true;
      continue;
    }

    if (token.startsWith('-')) {
      return { command, envelope, help, error: `Unknown option: ${token}` };
    }

    if (command === null) {
      command = token;
    } else {
      return { command, envelope, help, error: `Unexpected positional argument: ${token}` };
    }
  }

  return { command, argsJson, cwd, envelope, help };
}

async function readProcessStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    return '';
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * CLI dispatcher for `@hs/scripts` standalone deterministic scripts (`hs-scripts`).
 * Outputs strict JSON on stdout on success (exit code 0) and structured JSON on stderr on failure.
 */
export async function runScriptsCli(
  argv: readonly string[],
  io: ScriptsCliIo = {},
): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));

  const parsed = parseCliArgs(argv);
  if (parsed.error) {
    writeErr(`${JSON.stringify({ error: parsed.error })}\n`);
    return 1;
  }

  if (parsed.help || parsed.command === 'help') {
    writeOut(`${CLI_USAGE}\n`);
    return 0;
  }

  if (!parsed.command) {
    writeErr(`${JSON.stringify({ error: CLI_USAGE })}\n`);
    return 1;
  }

  const scriptsList = io.scripts ?? createBuiltinCliScripts();
  const scriptMap = new Map<string, CliScriptDefinition>();
  for (const script of scriptsList) {
    scriptMap.set(script.info.id, script);
  }

  if (parsed.command === 'list') {
    const listed = Array.from(scriptMap.values())
      .map((entry) => entry.info)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    writeOut(`${JSON.stringify(listed)}\n`);
    return 0;
  }

  const definition = scriptMap.get(parsed.command);
  if (!definition) {
    writeErr(
      `${JSON.stringify({
        code: 'SCRIPT_NOT_FOUND',
        error: `Script not found: ${parsed.command}`,
      })}\n`,
    );
    return 1;
  }

  let rawJsonInput = parsed.argsJson;
  if (rawJsonInput === undefined) {
    const stdinText = io.stdin !== undefined ? io.stdin : await readProcessStdin();
    if (stdinText.trim().length > 0) {
      rawJsonInput = stdinText;
    }
  }

  let scriptArgs: Record<string, unknown> = {};
  if (rawJsonInput !== undefined && rawJsonInput.trim().length > 0) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(rawJsonInput);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeErr(`${JSON.stringify({ error: `Invalid JSON arguments: ${message}` })}\n`);
      return 1;
    }
    if (!isPlainObject(decoded)) {
      writeErr(`${JSON.stringify({ error: 'Script arguments JSON must be an object' })}\n`);
      return 1;
    }
    scriptArgs = decoded;
  }

  const effectiveCwd = parsed.cwd ?? io.cwd ?? process.cwd();
  const startedAt = performance.now();
  const runId = randomUUID();

  try {
    const output = await definition.run(scriptArgs, { cwd: effectiveCwd });
    const wallMs = Math.max(0, Math.round(performance.now() - startedAt));

    if (parsed.envelope) {
      const envelope: ScriptRunResult = {
        runId,
        scriptId: definition.info.id,
        scriptVersion: definition.info.version,
        status: 'ok',
        quarantined: false,
        wallMs,
        output,
        rawRef: null,
      };
      writeOut(`${JSON.stringify(envelope)}\n`);
      return 0;
    }

    writeOut(`${JSON.stringify(output)}\n`);
    return 0;
  } catch (err) {
    const wallMs = Math.max(0, Math.round(performance.now() - startedAt));
    const message = err instanceof Error ? err.message : String(err);
    const errorCode =
      err instanceof VerifyConfigError || err instanceof RoutingApplyError ? err.code : undefined;

    if (parsed.envelope) {
      const envelope: ScriptRunResult = {
        runId,
        scriptId: definition.info.id,
        scriptVersion: definition.info.version,
        status: 'error',
        quarantined: false,
        wallMs,
        error: message,
        rawRef: null,
      };
      writeOut(`${JSON.stringify(envelope)}\n`);
      return 1;
    }

    writeErr(
      `${JSON.stringify({
        ...(errorCode !== undefined ? { code: errorCode } : {}),
        error: message,
      })}\n`,
    );
    return 1;
  }
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runScriptsCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`${JSON.stringify({ error: message })}\n`);
      process.exitCode = 1;
    },
  );
}

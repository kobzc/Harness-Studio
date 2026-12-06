#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDefaultScriptRegistry,
  initializeCoreDatabase,
  openDatabase,
  type ScriptRegistry,
  ScriptRunner,
  ScriptRunnerError,
} from '@hs/core';

export interface ScriptsCliIo {
  stdin?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  cwd?: string;
  registry?: ScriptRegistry;
  runner?: ScriptRunner;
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
 * CLI dispatcher for built-in Harness Studio deterministic scripts (`hs-scripts`).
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

  const registry = io.registry ?? createDefaultScriptRegistry();

  if (parsed.command === 'list') {
    writeOut(`${JSON.stringify(registry.list())}\n`);
    return 0;
  }

  if (!registry.has(parsed.command)) {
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

  const ownsDb = io.runner === undefined;
  const db = ownsDb ? openDatabase(':memory:') : null;
  try {
    const runner =
      io.runner ??
      (() => {
        if (!db) {
          throw new Error('Internal error: missing in-memory database');
        }
        const { repos } = initializeCoreDatabase(db);
        return new ScriptRunner({
          registry,
          scriptsRepo: repos.scripts,
          repos,
          defaultCwd: parsed.cwd ?? io.cwd ?? process.cwd(),
        });
      })();

    const result = await runner.run(parsed.command, scriptArgs, {
      cwd: parsed.cwd ?? io.cwd,
    });

    if (parsed.envelope) {
      writeOut(`${JSON.stringify(result)}\n`);
      return result.status === 'ok' ? 0 : 1;
    }

    if (result.status !== 'ok') {
      writeErr(
        `${JSON.stringify({
          status: result.status,
          quarantined: result.quarantined,
          error: result.error ?? `Script "${parsed.command}" failed with status ${result.status}`,
        })}\n`,
      );
      return 1;
    }

    writeOut(`${JSON.stringify(result.output)}\n`);
    return 0;
  } catch (err) {
    if (err instanceof ScriptRunnerError) {
      writeErr(`${JSON.stringify({ code: err.code, error: err.message })}\n`);
      return 1;
    }
    const message = err instanceof Error ? err.message : String(err);
    writeErr(`${JSON.stringify({ error: message })}\n`);
    return 1;
  } finally {
    db?.close();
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

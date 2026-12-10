#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ACTIVE_PROJECT_SETTING_KEY } from '@hs/core';
import {
  type ProviderId,
  ProviderIdSchema,
  type RoutingPolicy,
  type RoutingPolicyV2,
} from '@hs/protocol';
import { parse as parseYaml } from 'yaml';
import { CoreConnectionError, CoreRpcClient, CoreRpcError } from './client.js';

export interface CliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  connect?: typeof CoreRpcClient.connect;
  env?: Readonly<Record<string, string | undefined>>;
}

class CliUsageError extends Error {
  readonly code = 'INVALID_ARGS';

  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
  json: boolean;
  help: boolean;
}

const VALUE_FLAGS = new Set([
  'pipe',
  'token-file',
  'data-dir',
  'provider',
  'project',
  'worktree',
  'task',
  'base',
  'summary',
  'file',
]);

const BOOLEAN_FLAGS = new Set(['json', 'refresh', 'help', 'h']);

const HELP_TEXT = `Usage: hs <command> [options]

Commands:
  hs status [--json]
  hs quota [--provider <codex|antigravity|claude>] [--refresh] [--json]
  hs projects add <path> [--json]
  hs projects list [--json]
  hs projects active <id> [--json]
  hs verify [--project <id>] [--worktree <path>] [--task <id>] [--json]
  hs report [--project <id>] [--task <id>] [--base <ref>] [--summary <text>] [--json]
  hs routing apply [--project <id>] [--file <path>] [--json]

The desktop endpoint accepts tool queries and project selection. Use the desktop
to register folders, run verification and apply routing changes in the desktop workspace.

Global options:
  --json               Emit machine-readable JSON output
  --pipe <path>        Override core named pipe path
  --token-file <path>  Override core.token file path
  --data-dir <path>    Override Harness Studio data directory
  -h, --help           Show help
`;

function parseArgv(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === '--') {
      for (let j = i + 1; j < argv.length; j += 1) {
        const rest = argv[j];
        if (rest !== undefined) {
          positionals.push(rest);
        }
      }
      break;
    }

    if (token === '-h') {
      flags.set('help', true);
      continue;
    }

    if (token.startsWith('--')) {
      const raw = token.slice(2);
      const eqIdx = raw.indexOf('=');
      const flagName = eqIdx === -1 ? raw : raw.slice(0, eqIdx);
      const inlineValue = eqIdx === -1 ? undefined : raw.slice(eqIdx + 1);

      if (BOOLEAN_FLAGS.has(flagName)) {
        if (inlineValue !== undefined) {
          throw new CliUsageError(`Flag --${flagName} does not take a value`);
        }
        flags.set(flagName, true);
        continue;
      }

      if (VALUE_FLAGS.has(flagName)) {
        let value = inlineValue;
        if (value === undefined) {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith('--')) {
            throw new CliUsageError(`Flag --${flagName} requires a value`);
          }
          value = next;
          i += 1;
        }
        flags.set(flagName, value);
        continue;
      }

      throw new CliUsageError(`Unknown option: --${flagName}`);
    }

    positionals.push(token);
  }

  return {
    positionals,
    flags,
    json: flags.get('json') === true,
    help: flags.get('help') === true || flags.get('h') === true,
  };
}

function getStringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

function parseOptionalProvider(flags: Map<string, string | boolean>): ProviderId | undefined {
  const raw = getStringFlag(flags, 'provider');
  if (raw === undefined) {
    return undefined;
  }
  const parsed = ProviderIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CliUsageError(
      `Invalid --provider "${raw}". Expected one of: codex, antigravity, claude`,
    );
  }
  return parsed.data;
}

async function resolveProjectId(
  client: CoreRpcClient,
  flags: Map<string, string | boolean>,
): Promise<string> {
  const explicit = getStringFlag(flags, 'project');
  if (explicit) {
    return explicit;
  }
  const active = await client.call('settings.get', { key: ACTIVE_PROJECT_SETTING_KEY });
  if (typeof active === 'string' && active.trim().length > 0) {
    return active;
  }
  throw new CliUsageError(
    'No project specified and no active project set. Pass --project <id> or run "hs projects active <id>".',
  );
}

function loadPolicyFile(filePath: string): RoutingPolicy | RoutingPolicyV2 {
  const resolvedPath = resolve(filePath);
  let raw: string;
  try {
    raw = readFileSync(resolvedPath, 'utf8');
  } catch (err) {
    throw new CliUsageError(
      `Could not read routing policy file ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const ext = extname(resolvedPath).toLowerCase();
  let parsed: unknown;
  try {
    parsed = ext === '.json' ? (JSON.parse(raw) as unknown) : (parseYaml(raw) as unknown);
  } catch (err) {
    throw new CliUsageError(
      `Invalid ${ext === '.json' ? 'JSON' : 'YAML'} in routing policy file ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CliUsageError(`Routing policy file ${resolvedPath} must contain a YAML/JSON object`);
  }
  return parsed as RoutingPolicy | RoutingPolicyV2;
}

function emitOutput(
  io: CliIo,
  json: boolean,
  payload: Record<string, unknown>,
  human: string,
): void {
  if (json) {
    io.stdout(`${JSON.stringify(payload)}\n`);
  } else {
    io.stdout(`${human}\n`);
  }
}

function emitError(io: CliIo, json: boolean, err: unknown): number {
  if (err instanceof CliUsageError) {
    if (json) {
      io.stderr(
        `${JSON.stringify({
          ok: false,
          error: { code: err.code, message: err.message },
        })}\n`,
      );
    } else {
      io.stderr(`Error: ${err.message}\n`);
    }
    return 2;
  }

  if (err instanceof CoreConnectionError) {
    if (json) {
      io.stderr(
        `${JSON.stringify({
          ok: false,
          error: { code: err.code, message: err.message },
        })}\n`,
      );
    } else {
      io.stderr(`Error [${err.code}]: ${err.message}\n`);
    }
    return 1;
  }

  if (err instanceof CoreRpcError) {
    if (json) {
      io.stderr(
        `${JSON.stringify({
          ok: false,
          error: {
            code: err.code,
            message: err.message,
            ...(err.data !== undefined ? { data: err.data } : {}),
          },
        })}\n`,
      );
    } else {
      io.stderr(`RPC Error (${err.code}): ${err.message}\n`);
    }
    return 1;
  }

  const message = err instanceof Error ? err.message : String(err);
  if (json) {
    io.stderr(
      `${JSON.stringify({
        ok: false,
        error: { code: 'UNKNOWN_ERROR', message },
      })}\n`,
    );
  } else {
    io.stderr(`Error: ${message}\n`);
  }
  return 1;
}

/**
 * Executes the `hs` CLI against a live `@hs/core` named-pipe JSON-RPC server.
 * Injectable `io` enables deterministic end-to-end testing without spawning subprocesses.
 */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const jsonRequested = argv.includes('--json');

  let parsed: ParsedArgs;
  try {
    parsed = parseArgv(argv);
  } catch (err) {
    return emitError(io, jsonRequested, err);
  }

  const [command, subcommand, ...rest] = parsed.positionals;

  if (parsed.help || command === undefined || command === 'help') {
    io.stdout(HELP_TEXT);
    return 0;
  }

  let client: CoreRpcClient | null = null;

  try {
    const connectClient = async (): Promise<CoreRpcClient> => {
      client = await (io.connect ?? CoreRpcClient.connect)({
        pipePath: getStringFlag(parsed.flags, 'pipe'),
        tokenPath: getStringFlag(parsed.flags, 'token-file'),
        dataDir: getStringFlag(parsed.flags, 'data-dir'),
        env: io.env,
        client: 'hs-cli',
      });
      return client;
    };

    if (command === 'status') {
      const rpc = await connectClient();
      const [ping, projects, windows, activeProjectId] = await Promise.all([
        rpc.call('core.ping', {}),
        rpc.call('projects.list', {}),
        rpc.call('quota.list', {}),
        rpc.call('settings.get', { key: ACTIVE_PROJECT_SETTING_KEY }),
      ]);

      const payload = {
        ok: ping.ok,
        connected: true,
        coreVersion: rpc.hello.coreVersion,
        schemaVersion: rpc.hello.schemaVersion,
        pipePath: rpc.pipePath,
        activeProjectId: typeof activeProjectId === 'string' ? activeProjectId : null,
        projectCount: projects.length,
        quotaWindowCount: windows.length,
      };
      emitOutput(
        io,
        parsed.json,
        payload,
        `harness-core v${payload.coreVersion} (schema v${payload.schemaVersion}) connected at ${payload.pipePath} — ${payload.projectCount} project(s), ${payload.quotaWindowCount} quota window(s)`,
      );
      return 0;
    }

    if (command === 'quota') {
      const provider = parseOptionalProvider(parsed.flags);
      const refresh = parsed.flags.get('refresh') === true;
      const rpc = await connectClient();
      const params = provider !== undefined ? { provider } : {};
      const windows = refresh
        ? await rpc.call('quota.refresh', params)
        : await rpc.call('quota.list', params);

      const human =
        windows.length === 0
          ? 'No quota snapshots recorded.'
          : windows
              .map((w) => {
                const pct = w.usedPct !== null ? `${w.usedPct}% used` : w.state;
                return `${w.providerId} [${w.bucket}/${w.window}]: ${pct}`;
              })
              .join('\n');

      emitOutput(io, parsed.json, { ok: true, windows }, human);
      return 0;
    }

    if (command === 'projects') {
      if (subcommand === 'add') {
        const targetPath = rest[0];
        if (!targetPath) {
          throw new CliUsageError('Usage: hs projects add <path> [--json]');
        }
        const rpc = await connectClient();
        const project = await rpc.call('projects.add', { rootPath: targetPath });
        emitOutput(
          io,
          parsed.json,
          { ok: true, project },
          `Added project ${project.name} (${project.id}) at ${project.rootPath}`,
        );
        return 0;
      }

      if (subcommand === 'list') {
        const rpc = await connectClient();
        const projects = await rpc.call('projects.list', {});
        const human =
          projects.length === 0
            ? 'No projects registered.'
            : projects.map((p) => `${p.id}  ${p.name}  ${p.rootPath}`).join('\n');
        emitOutput(io, parsed.json, { ok: true, projects }, human);
        return 0;
      }

      if (subcommand === 'active') {
        const projectId = rest[0];
        if (!projectId) {
          throw new CliUsageError('Usage: hs projects active <id> [--json]');
        }
        const rpc = await connectClient();
        await rpc.call('projects.setActive', { id: projectId });
        emitOutput(
          io,
          parsed.json,
          { ok: true, activeProjectId: projectId },
          `Active project set to ${projectId}`,
        );
        return 0;
      }

      throw new CliUsageError(
        `Unknown projects subcommand "${subcommand ?? ''}". Expected: add, list, active`,
      );
    }

    if (command === 'verify') {
      const rpc = await connectClient();
      const projectId = await resolveProjectId(rpc, parsed.flags);
      const worktreePath = getStringFlag(parsed.flags, 'worktree');
      const taskId = getStringFlag(parsed.flags, 'task');
      const result = await rpc.call('verify.run', {
        projectId,
        ...(worktreePath !== undefined ? { worktreePath } : {}),
        ...(taskId !== undefined ? { taskId } : {}),
      });
      emitOutput(io, parsed.json, { ok: true, result }, `Verification status: ${result.status}`);
      return 0;
    }

    if (command === 'report') {
      const rpc = await connectClient();
      const projectId = await resolveProjectId(rpc, parsed.flags);
      const taskId = getStringFlag(parsed.flags, 'task');
      const base = getStringFlag(parsed.flags, 'base');
      const summary = getStringFlag(parsed.flags, 'summary');
      const result = await rpc.call('report.build', {
        projectId,
        ...(taskId !== undefined ? { taskId } : {}),
        ...(base !== undefined ? { base } : {}),
        ...(summary !== undefined ? { summary } : {}),
      });
      emitOutput(io, parsed.json, { ok: true, result }, result.markdown);
      return 0;
    }

    if (command === 'routing') {
      if (subcommand !== 'apply') {
        throw new CliUsageError(
          `Unknown routing subcommand "${subcommand ?? ''}". Expected: apply`,
        );
      }
      const rpc = await connectClient();
      const projectId = await resolveProjectId(rpc, parsed.flags);
      let policyFilePath = getStringFlag(parsed.flags, 'file');
      if (!policyFilePath) {
        const projects = await rpc.call('projects.list', {});
        const project = projects.find((p) => p.id === projectId);
        if (!project) {
          throw new CliUsageError(`Project not found: ${projectId}`);
        }
        policyFilePath = join(project.rootPath, '.harness-studio', 'routing.yaml');
      }

      const policy = loadPolicyFile(policyFilePath);
      const result =
        policy.version === 2
          ? await rpc.call('routing.studio.apply', {
              projectId,
              policy,
              baseVersion: (await rpc.call('routing.get', { projectId })).policyVersion,
            })
          : await rpc.call('routing.apply', { projectId, policy });
      emitOutput(
        io,
        parsed.json,
        { ok: true, result },
        `Applied routing policy v${result.policyVersion}`,
      );
      return 0;
    }

    throw new CliUsageError(`Unknown command "${command}". Run "hs --help" for usage.`);
  } catch (err) {
    return emitError(io, parsed.json, err);
  } finally {
    if (client !== null) {
      await (client as CoreRpcClient).close();
    }
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isMainModule()) {
  runCli(process.argv.slice(2), {
    stdout(chunk) {
      process.stdout.write(chunk);
    },
    stderr(chunk) {
      process.stderr.write(chunk);
    },
    env: process.env,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}

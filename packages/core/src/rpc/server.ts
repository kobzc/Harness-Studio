import { realpathSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import {
  type JsonRpcId,
  RPC_ERROR_CODES,
  type RpcNotificationName,
  type RpcNotifications,
} from '@hs/protocol';
import { Companion } from '../companion/service.js';
import { ensureHarnessDirs, resolveHarnessPaths } from '../config/paths.js';
import { getSchemaVersion } from '../db/migrate.js';
import { createRepositories, type Repositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import { ProjectsService } from '../projects/service.js';
import { ProviderRegistry } from '../providers/registry.js';
import { redact } from '../raw/redact.js';
import { RoutingService } from '../routing/service.js';
import { DirectChatService } from '../runs/direct-chat.js';
import { existingOperationalAdapters, OperationalService } from '../runs/operational.js';
import { OperationalStore } from '../runs/operational-store.js';
import { FixtureRunService } from '../runs/service.js';
import { createDefaultScriptRegistry, type ScriptRegistry } from '../scripts-registry/registry.js';
import { ScriptRunner } from '../scripts-registry/runner.js';
import { InteractiveSessions } from '../sessions/interactive.js';
import { registerStorageScripts } from '../storage/scripts.js';
import { StorageService } from '../storage/service.js';
import { TasksService } from '../tasks/service.js';
import { recordRawQuotaPayload } from '../telemetry/quota/reader.js';
import type { QuotaScheduler } from '../telemetry/quota/scheduler.js';
import {
  acquireCoreOwnership,
  CORE_PROTOCOL_VERSION,
  CoreHelloParamsSchema,
  generateAuthToken,
  removeEndpointIfOwned,
  removeTokenFileIfOwned,
  verifyAuthToken,
  writeTokenFile,
} from './auth.js';
import {
  CORE_VERSION,
  createCoreMethodRegistry,
  initializeCoreDatabase,
  RpcError,
  type RpcMethodRegistry,
} from './methods.js';

const DEFAULT_MAX_LINE_BYTES = 10 * 1024 * 1024; // 10 MiB

export interface StartServerOptions {
  pipePath?: string;
  tokenPath?: string;
  token?: string;
  /** Executable builds set this only after reading the supervisor's inherited input. */
  supervision?: {
    desktopToken: string;
    publish(tokenPath: string): Promise<void>;
  };
  dataDir?: string;
  db?: DatabaseHandle;
  repos?: Repositories;
  registry?: RpcMethodRegistry;
  coreVersion?: string;
  schemaVersion?: number;
  maxLineBytes?: number;
  quotaScheduler?: QuotaScheduler;
  /** When true, `close()` also stops `quotaScheduler` (the caller handed over its lifecycle). */
  ownsQuotaScheduler?: boolean;
  scriptRegistry?: ScriptRegistry;
  scriptRunner?: ScriptRunner;
  onPerfMark?: (mark: { name: 'first-useful-data'; ms: number }) => void;
  onError?: (error: Error) => void;
}

export interface RpcServerHandle {
  readonly pipePath: string;
  readonly tokenPath: string;
  readonly token: string;
  readonly coreVersion: string;
  readonly schemaVersion: number;
  readonly registry: RpcMethodRegistry;
  readonly repos: Repositories;
  readonly db: DatabaseHandle;
  readonly projects: ProjectsService;
  readonly tasks: TasksService;
  readonly routing: RoutingService;
  readonly scriptRegistry: ScriptRegistry;
  readonly scriptRunner: ScriptRunner;
  clientCount(): number;
  authenticatedClientCount(): number;
  broadcast<N extends RpcNotificationName>(method: N, params: RpcNotifications[N]): void;
  broadcastRaw(method: string, params: unknown): void;
  close(): Promise<void>;
}

interface ClientSession {
  readonly socket: Socket;
  role: 'desktop' | 'tool' | null;
  clientName: string | null;
  buffer: Buffer;
  oversizedLine: boolean;
}

const TOOL_METHODS = new Set([
  'core.ping',
  'projects.list',
  'projects.recent',
  'projects.setActive',
  'quota.list',
  'quota.refresh',
  'report.build',
  'routing.get',
]);

function toolAllows(method: string, params: unknown): boolean {
  return (
    TOOL_METHODS.has(method) ||
    (method === 'settings.get' && isPlainObject(params) && params.key === 'active_project_id')
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidRpcId(value: unknown): value is JsonRpcId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

function writeLine(socket: Socket, payload: Record<string, unknown>): void {
  if (socket.destroyed || socket.writableEnded) {
    return;
  }
  socket.write(`${JSON.stringify(payload)}\n`);
}

function sendErrorResponse(
  socket: Socket,
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown,
): void {
  writeLine(socket, {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  });
}

function sendSuccessResponse(socket: Socket, id: JsonRpcId, result: unknown): void {
  writeLine(socket, {
    jsonrpc: '2.0',
    id,
    result: result === undefined ? null : result,
  });
}

function listenOnPipe(server: Server, pipePath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(pipePath);
  });
}

/**
 * Starts the NDJSON JSON-RPC 2.0 server on the Harness Studio Windows named pipe
 * (or Unix socket on non-Windows platforms) with mandatory 32-byte token handshake.
 */
export async function startServer(options: StartServerOptions = {}): Promise<RpcServerHandle> {
  const paths = resolveHarnessPaths({
    dataDir: options.dataDir,
    pipePath: options.pipePath,
    tokenPath: options.tokenPath,
  });
  ensureHarnessDirs(paths);

  const ownsDb = options.db === undefined;
  const db = options.db ?? openDatabase(paths.dbPath);

  let repos: Repositories;
  let schemaVersion: number;
  if (ownsDb) {
    const init = initializeCoreDatabase(db);
    repos = options.repos ?? init.repos;
    schemaVersion = options.schemaVersion ?? init.schemaVersion;
  } else {
    repos = options.repos ?? createRepositories(db);
    schemaVersion = options.schemaVersion ?? getSchemaVersion(db);
  }

  const projects = new ProjectsService({
    db,
    projectsRepo: repos.projects,
    settingsRepo: repos.settings,
  });

  const tasks = new TasksService({
    tasksRepo: repos.tasks,
    projectsRepo: repos.projects,
  });

  const clients = new Set<ClientSession>();
  const broadcastRaw = (method: string, params: unknown): void => {
    const wire = `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`;
    for (const session of clients) {
      if (!session.role || (session.role === 'tool' && method !== 'quota.updated')) {
        continue;
      }
      if (session.socket.destroyed || session.socket.writableEnded) {
        continue;
      }
      session.socket.write(wire);
    }
  };
  const broadcast = <N extends RpcNotificationName>(
    method: N,
    params: RpcNotifications[N],
  ): void => {
    broadcastRaw(method, params);
  };
  const quotaScheduler = options.quotaScheduler;
  const providerRegistry = quotaScheduler?.registry ?? new ProviderRegistry();
  for (const adapter of Object.values(existingOperationalAdapters))
    providerRegistry.installExisting(adapter);
  const storage =
    schemaVersion >= 12 && !options.registry
      ? new StorageService(repos, paths.dataDir, (signal) => {
          if (signal.code === 'enospc' || signal.code === 'recording_required') {
            operations?.stopForStorage();
            direct?.stopAll();
          }
          broadcast('storage.pressure', signal);
        })
      : undefined;
  if (storage)
    quotaScheduler?.attachRawRecorder((params) =>
      recordRawQuotaPayload(params, storage.recording('raw_ndjson_stream')),
    );

  const routing = new RoutingService({
    projectsRepo: repos.projects,
    routingPoliciesRepo: repos.routingPolicies,
    settingsRepo: repos.settings,
    onPolicyUpdated: (payload) => {
      broadcast('policy.updated', payload);
    },
  });

  const scriptRegistry =
    options.scriptRegistry ??
    createDefaultScriptRegistry({ repos, rawDir: paths.rawDir, routingService: routing });
  if (storage && !options.scriptRegistry) registerStorageScripts(scriptRegistry, storage);
  const scriptRunner =
    options.scriptRunner ??
    new ScriptRunner({
      registry: scriptRegistry,
      scriptsRepo: repos.scripts,
      repos,
      rawDir: paths.rawDir,
      recording: (projectId, taskId) =>
        storage?.recording('verification_and_script_logs', { projectId, taskId }) ?? {},
    });

  const runs = options.registry
    ? undefined
    : new FixtureRunService(
        db,
        repos,
        (err) => reportError(err),
        (event) => broadcast('run.event', event),
      );
  const operations = options.registry
    ? undefined
    : new OperationalService(
        new OperationalStore(db, repos),
        paths.dataDir,
        (event) => broadcast('run.event', event),
        providerRegistry.existingAdapters(),
        async (projectId, taskId, cwd) => {
          const id = 'git.diff-summary';
          const entry = scriptRegistry.get(id);
          if (
            !entry?.effects.readOnly ||
            entry.effects.mutatesLocalState ||
            !entry.policy.includes('n0') ||
            entry.executor.kind !== 'handler'
          )
            throw new Error('Read-only project script is unavailable.');
          const result = await scriptRunner.run(id, { projectId }, { cwd, projectId, taskId });
          return {
            runId: result.runId,
            status: result.status,
            output: redact(JSON.stringify(result.output ?? null)).slice(0, 16000),
          };
        },
        storage ? () => storage.pressure.assertWritable() : undefined,
      );
  const direct = operations
    ? new DirectChatService(
        operations,
        paths.dataDir,
        storage ? () => storage.pressure.assertWritable() : undefined,
      )
    : undefined;
  const companion = options.supervision ? new Companion(paths.dataDir) : undefined;
  const registry =
    options.registry ??
    createCoreMethodRegistry({
      supervised: options.supervision !== undefined,
      companion,
      repos,
      projects,
      tasks,
      routing,
      runs,
      operations,
      direct,
      interactive: options.supervision ? new InteractiveSessions(repos, paths.dataDir) : undefined,
      scriptRegistry,
      scriptRunner,
      rawDir: paths.rawDir,
      logsDir: paths.logsDir,
      broadcast,
      onQuotaRefresh: quotaScheduler ? (provider) => quotaScheduler.refresh(provider) : undefined,
      onPerfMark: options.onPerfMark,
      providerRegistry,
      storage,
    });

  const coreVersion = options.coreVersion ?? CORE_VERSION;
  const maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES;
  const token = options.token ?? generateAuthToken();
  let published = false;
  const server = createServer();

  const reportError = (err: unknown): void => {
    const error = err instanceof Error ? err : new Error(String(err));
    options.onError?.(error);
  };

  async function processLine(session: ClientSession, rawLine: string): Promise<void> {
    if (rawLine.trim().length === 0) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      sendErrorResponse(session.socket, null, RPC_ERROR_CODES.PARSE_ERROR, 'Parse error');
      return;
    }

    if (!isPlainObject(parsed)) {
      sendErrorResponse(session.socket, null, RPC_ERROR_CODES.INVALID_REQUEST, 'Invalid Request');
      return;
    }

    const hasId = Object.hasOwn(parsed, 'id');
    const rawId = parsed.id;
    const responseId: JsonRpcId | null = isValidRpcId(rawId) ? rawId : null;
    const isNotification = !hasId;

    if (
      parsed.jsonrpc !== '2.0' ||
      typeof parsed.method !== 'string' ||
      parsed.method.length === 0 ||
      (hasId && rawId !== null && !isValidRpcId(rawId))
    ) {
      sendErrorResponse(
        session.socket,
        responseId,
        RPC_ERROR_CODES.INVALID_REQUEST,
        'Invalid Request',
      );
      return;
    }

    const method = parsed.method;
    const rawParams = parsed.params;

    if (method === 'core.hello') {
      const helloParsed = CoreHelloParamsSchema.safeParse(rawParams);
      if (!helloParsed.success) {
        if (!isNotification) {
          sendErrorResponse(
            session.socket,
            responseId,
            RPC_ERROR_CODES.INVALID_PARAMS,
            'Invalid params for core.hello',
            { issues: helloParsed.error.issues },
          );
        }
        return;
      }

      const { token: candidateToken, client, protocolVersion } = helloParsed.data;
      const desktop =
        options.supervision && verifyAuthToken(candidateToken, options.supervision.desktopToken);
      const tool = verifyAuthToken(candidateToken, token);
      if (
        !published ||
        session.role ||
        isNotification ||
        protocolVersion !== CORE_PROTOCOL_VERSION ||
        (!desktop && !tool)
      ) {
        if (!isNotification) {
          sendErrorResponse(
            session.socket,
            responseId,
            RPC_ERROR_CODES.UNAUTHORIZED,
            'Unauthorized: invalid token or unsupported protocolVersion',
          );
        }
        return;
      }

      session.role = desktop || !options.supervision ? 'desktop' : 'tool';
      session.clientName = client;
      if (!isNotification && responseId !== null) {
        sendSuccessResponse(session.socket, responseId, {
          coreVersion,
          schemaVersion,
        });
      }
      return;
    }

    if (!session.role) {
      if (!isNotification) {
        sendErrorResponse(
          session.socket,
          responseId,
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Unauthorized: core.hello handshake required',
        );
      }
      return;
    }

    if (
      (session.role === 'tool' && !toolAllows(method, rawParams)) ||
      (options.supervision && method === 'scripts.run')
    ) {
      if (!isNotification) {
        sendErrorResponse(
          session.socket,
          responseId,
          RPC_ERROR_CODES.UNAUTHORIZED,
          'This operation requires the supervised Harness Studio desktop',
          { code: 'E_IPC_ROLE_REQUIRED' },
        );
      }
      return;
    }

    const definition = registry.get(method);
    if (!definition) {
      if (!isNotification) {
        sendErrorResponse(
          session.socket,
          responseId,
          RPC_ERROR_CODES.METHOD_NOT_FOUND,
          `Method not found: ${method}`,
        );
      }
      return;
    }

    const paramInput = rawParams === undefined ? {} : rawParams;
    const validatedParams = definition.paramsSchema.safeParse(paramInput);
    if (!validatedParams.success) {
      if (!isNotification) {
        sendErrorResponse(
          session.socket,
          responseId,
          RPC_ERROR_CODES.INVALID_PARAMS,
          `Invalid params for ${method}`,
          { issues: validatedParams.error.issues },
        );
      }
      return;
    }

    const finishStorageWork =
      method === 'verify.run' || method === 'scripts.run' ? storage?.beginWork() : undefined;
    try {
      const result = await definition.handler(validatedParams.data, {
        client: session.clientName ?? 'unknown',
        role: session.role,
        supervised: options.supervision !== undefined,
      });
      if (!isNotification && responseId !== null) {
        sendSuccessResponse(session.socket, responseId, result);
      }
    } catch (err) {
      storage?.pressure.failure(err);
      if (isNotification) {
        reportError(err);
        return;
      }
      if (err instanceof RpcError) {
        sendErrorResponse(session.socket, responseId, err.code, err.message, err.data);
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendErrorResponse(session.socket, responseId, RPC_ERROR_CODES.INTERNAL_ERROR, message);
    } finally {
      finishStorageWork?.();
    }
  }

  server.on('connection', (socket) => {
    const session: ClientSession = {
      socket,
      role: null,
      clientName: null,
      buffer: Buffer.alloc(0),
      oversizedLine: false,
    };
    clients.add(session);

    socket.on('data', (chunk: Buffer | string) => {
      const data = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      let start = 0;

      while (start < data.length) {
        const nlIdx = data.indexOf(0x0a, start);
        if (nlIdx === -1) {
          const slice = data.subarray(start);
          if (!session.oversizedLine) {
            if (session.buffer.length + slice.length > maxLineBytes) {
              session.buffer = Buffer.alloc(0);
              session.oversizedLine = true;
            } else {
              session.buffer =
                session.buffer.length === 0
                  ? Buffer.from(slice)
                  : Buffer.concat([session.buffer, slice]);
            }
          }
          break;
        }

        const slice = data.subarray(start, nlIdx);
        start = nlIdx + 1;

        if (session.oversizedLine || session.buffer.length + slice.length > maxLineBytes) {
          session.buffer = Buffer.alloc(0);
          session.oversizedLine = false;
          sendErrorResponse(
            session.socket,
            null,
            RPC_ERROR_CODES.INVALID_REQUEST,
            'Request line exceeds maximum allowed size',
          );
          continue;
        }

        const lineBuf =
          session.buffer.length === 0 ? slice : Buffer.concat([session.buffer, slice]);
        session.buffer = Buffer.alloc(0);

        const trimmedBuf =
          lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d
            ? lineBuf.subarray(0, lineBuf.length - 1)
            : lineBuf;
        const line = trimmedBuf.toString('utf8');
        void processLine(session, line).catch(reportError);
      }
    });

    socket.on('error', (err) => {
      reportError(err);
    });

    socket.on('close', () => {
      clients.delete(session);
    });
  });

  server.on('error', (err) => {
    reportError(err);
  });

  // A different pipe or token path must never admit a second core for the same run history.
  let releaseToken: (() => void) | undefined;
  let releaseDatabase: (() => void) | undefined;
  const closeListener = () => new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    await listenOnPipe(server, paths.pipePath);
    releaseToken = acquireCoreOwnership(paths.tokenPath, 'token');
    if (db.path !== ':memory:' && !db.path.startsWith('file::memory:')) {
      releaseDatabase = acquireCoreOwnership(realpathSync(db.path), 'database');
    }
    runs?.recover();
    await operations?.store.recover(paths.dataDir);
    await storage?.recover();
    if (options.supervision) {
      await options.supervision.publish(paths.tokenPath);
      for (const session of clients) session.socket.destroy();
    } else {
      writeTokenFile(paths.tokenPath, token);
    }
    published = true;
  } catch (err) {
    // A client waiting for publication must not keep the failed listener open.
    for (const session of clients) session.socket.destroy();
    if (server.listening) {
      await closeListener();
    }
    try {
      if (releaseToken) {
        if (options.supervision) removeEndpointIfOwned(paths.tokenPath, token);
        removeTokenFileIfOwned(paths.tokenPath, token);
      }
    } finally {
      releaseToken?.();
      releaseDatabase?.();
      if (ownsDb) db.close();
    }
    throw err;
  }

  let closed = false;
  let sweep: Promise<void> | undefined;
  const retentionTimer = storage
    ? setInterval(() => {
        if (sweep) return;
        sweep = storage
          .audit()
          .then(() => storage.autoArchive())
          .catch((err) => storage.pressure.failure(err))
          .finally(() => {
            sweep = undefined;
          });
      }, 60 * 60_000)
    : undefined;
  retentionTimer?.unref();

  const unsubscribeQuota = options.quotaScheduler?.onUpdated((payload) => {
    broadcastRaw('quota.updated', payload);
  });

  return {
    pipePath: paths.pipePath,
    tokenPath: paths.tokenPath,
    token,
    coreVersion,
    schemaVersion,
    registry,
    repos,
    db,
    projects,
    tasks,
    routing,
    scriptRegistry,
    scriptRunner,
    clientCount(): number {
      return clients.size;
    },
    authenticatedClientCount(): number {
      let count = 0;
      for (const session of clients) {
        if (session.role) {
          count += 1;
        }
      }
      return count;
    },
    broadcast,
    broadcastRaw,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      runs?.close();
      operations?.close();
      direct?.close();
      companion?.stop();
      clearInterval(retentionTimer);
      await sweep;
      unsubscribeQuota?.();
      if (options.ownsQuotaScheduler) {
        quotaScheduler?.stop();
      }

      for (const session of clients) {
        session.socket.destroy();
      }
      clients.clear();

      try {
        if (options.supervision) removeEndpointIfOwned(paths.tokenPath, token);
        removeTokenFileIfOwned(paths.tokenPath, token);
      } finally {
        await closeListener();
        releaseToken?.();
        releaseDatabase?.();
        if (ownsDb) {
          db.close();
        }
      }
    },
  };
}

import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import {
  JsonlPeer,
  type JsonRpcWireId,
  type NdjsonRecorder,
  resolveCommand,
  type SafeChild,
  spawnSafe,
} from '@hs/core';
import { buildSafeCliEnv } from './common.js';

export interface AcpStreamTransport {
  input: Readable;
  output: Writable;
  stderr?: Readable;
  close?: () => Promise<void> | void;
}

export interface AcpClientInfo {
  name: string;
  title?: string;
  version: string;
}

export interface AcpMcpServer {
  name: string;
  command: string;
  args: string[];
  env?: Array<{ name: string; value: string }>;
  [key: string]: unknown;
}

export type AcpContentBlock =
  | { type: 'text'; text: string }
  | { type: string; [key: string]: unknown };

export interface AcpInitializeResult {
  protocolVersion: number;
  agentCapabilities?: Record<string, unknown>;
  agentInfo?: { name?: string; title?: string; version?: string; [key: string]: unknown };
  authMethods?: unknown[];
  [key: string]: unknown;
}

export interface AcpModelOption {
  modelId?: string;
  id?: string;
  name?: string;
  description?: string;
  [key: string]: unknown;
}

export interface AcpConfigOptionValue {
  value: string;
  name?: string;
  description?: string;
  [key: string]: unknown;
}

export interface AcpConfigOption {
  id: string;
  name?: string;
  category?: string;
  type?: string;
  currentValue?: string;
  options?: AcpConfigOptionValue[];
  [key: string]: unknown;
}

export interface AcpSessionNewResult {
  sessionId: string;
  models?: {
    currentModelId?: string;
    availableModels?: AcpModelOption[];
    [key: string]: unknown;
  };
  modes?: {
    currentModeId?: string;
    availableModes?: Array<{
      id: string;
      name?: string;
      description?: string;
      [key: string]: unknown;
    }>;
    [key: string]: unknown;
  };
  configOptions?: AcpConfigOption[];
  [key: string]: unknown;
}

export interface AcpSessionPromptParams {
  sessionId: string;
  prompt: string | AcpContentBlock[];
  [key: string]: unknown;
}

export interface AcpSessionPromptResult {
  stopReason: 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled' | string;
  usage?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string;
  [key: string]: unknown;
}

export interface AcpRequestPermissionParams {
  sessionId: string;
  toolCall: {
    toolCallId: string;
    title?: string;
    kind?: string;
    status?: string;
    rawInput?: unknown;
    locations?: unknown[];
    content?: unknown[];
    [key: string]: unknown;
  };
  options: AcpPermissionOption[];
  [key: string]: unknown;
}

export interface AcpRequestPermissionResponse {
  outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' };
}

export type AcpPermissionDecision = 'allow' | 'deny' | 'cancel' | AcpRequestPermissionResponse;

export type AcpPermissionHandler = (
  params: AcpRequestPermissionParams,
  meta: { id: JsonRpcWireId },
) => AcpPermissionDecision | Promise<AcpPermissionDecision>;

export interface RecordedAcpNotification {
  seq: number;
  t: number;
  method: string;
  sessionId?: string;
  updateKind?: string;
  params: unknown;
}

export interface RecordedAcpPermissionRequest {
  seq: number;
  t: number;
  id: JsonRpcWireId;
  params: AcpRequestPermissionParams;
  response: AcpRequestPermissionResponse;
}

export interface AcpClientOptions {
  transport: AcpStreamTransport;
  recorder?: NdjsonRecorder;
  clientInfo?: AcpClientInfo;
  protocolVersion?: number;
  clientCapabilities?: Record<string, unknown>;
}

export interface SpawnAcpClientOptions {
  cwd: string;
  env?: Record<string, string>;
  command?: string;
  args?: string[];
  sandbox?: boolean;
  recorder?: NdjsonRecorder;
  clientInfo?: AcpClientInfo;
  protocolVersion?: number;
  clientCapabilities?: Record<string, unknown>;
}

const DEFAULT_CLIENT_INFO: AcpClientInfo = {
  name: 'harness-studio-m0-probe',
  title: 'Harness Studio M0 Probe',
  version: '0.1.0',
};

const DEFAULT_CLIENT_CAPABILITIES: Record<string, unknown> = {
  fs: {
    readTextFile: false,
    writeTextFile: false,
  },
  terminal: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Selects an allow option from an ACP `session/request_permission` payload, cancelling if none exist. */
export function selectAllowPermission(
  params: AcpRequestPermissionParams,
  preferAlways = false,
): AcpRequestPermissionResponse {
  const options = Array.isArray(params.options) ? params.options : [];
  const preferredOrder = preferAlways
    ? ['allow_always', 'allow_once']
    : ['allow_once', 'allow_always'];

  for (const kind of preferredOrder) {
    const match = options.find((opt) => opt.kind === kind);
    if (match) {
      return { outcome: { outcome: 'selected', optionId: match.optionId } };
    }
  }

  const fallback = options.find((opt) => /\ballow\b|\bapprove\b/i.test(`${opt.kind} ${opt.name}`));
  if (fallback) {
    return { outcome: { outcome: 'selected', optionId: fallback.optionId } };
  }

  return { outcome: { outcome: 'cancelled' } };
}

/** Selects a reject option from an ACP `session/request_permission` payload, cancelling if none exist. */
export function selectDenyPermission(
  params: AcpRequestPermissionParams,
): AcpRequestPermissionResponse {
  const options = Array.isArray(params.options) ? params.options : [];
  for (const kind of ['reject_once', 'reject_always']) {
    const match = options.find((opt) => opt.kind === kind);
    if (match) {
      return { outcome: { outcome: 'selected', optionId: match.optionId } };
    }
  }

  const fallback = options.find((opt) => /\breject\b|\bdeny\b/i.test(`${opt.kind} ${opt.name}`));
  if (fallback) {
    return { outcome: { outcome: 'selected', optionId: fallback.optionId } };
  }

  return { outcome: { outcome: 'cancelled' } };
}

/** Normalizes shorthand permission decisions (`allow`, `deny`, `cancel`) into ACP wire responses. */
export function resolvePermissionDecision(
  params: AcpRequestPermissionParams,
  decision: AcpPermissionDecision,
): AcpRequestPermissionResponse {
  if (decision === 'allow') {
    return selectAllowPermission(params);
  }
  if (decision === 'deny') {
    return selectDenyPermission(params);
  }
  if (decision === 'cancel') {
    return { outcome: { outcome: 'cancelled' } };
  }
  return decision;
}

/** Extracts `sessionId` and normalized `updateKind` from ACP notifications. */
export function extractNotificationMeta(
  method: string,
  params: unknown,
): { sessionId?: string; updateKind?: string } {
  if (!isRecord(params)) {
    return { updateKind: method };
  }
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
  if (method === 'session/update' && isRecord(params.update)) {
    const update = params.update;
    const rawKind =
      typeof update.sessionUpdate === 'string'
        ? update.sessionUpdate
        : typeof update.type === 'string'
          ? update.type
          : method;
    return { sessionId, updateKind: rawKind };
  }
  return { sessionId, updateKind: method };
}

/**
 * Lightweight ACP v1 stdio JSON-RPC 2.0 client built on `@hs/core`'s `JsonlPeer`
 * (`omitJsonrpc: false`) with injectable streams for offline testing and `NdjsonRecorder` capture.
 */
export class AcpClient {
  readonly notifications: RecordedAcpNotification[] = [];
  readonly permissionRequests: RecordedAcpPermissionRequest[] = [];
  readonly stderrLines: string[] = [];

  private readonly transport: AcpStreamTransport;
  private readonly recorder?: NdjsonRecorder;
  private readonly clientInfo: AcpClientInfo;
  private readonly protocolVersion: number;
  private readonly clientCapabilities: Record<string, unknown>;
  private readonly peer: JsonlPeer;
  private readonly stderrRl: ReadlineInterface | null = null;
  private readonly startedAt = Date.now();
  private readonly listeners = new Set<(n: RecordedAcpNotification) => void>();
  private readonly waiters = new Set<{
    predicate: (n: RecordedAcpNotification) => boolean;
    resolve: (n: RecordedAcpNotification) => void;
    reject: (err: Error) => void;
  }>();

  private permissionHandler: AcpPermissionHandler | null = null;
  private seq = 0;
  private closed = false;
  private childRef: SafeChild | undefined;

  constructor(options: AcpClientOptions) {
    this.transport = options.transport;
    this.recorder = options.recorder;
    this.clientInfo = options.clientInfo ?? DEFAULT_CLIENT_INFO;
    this.protocolVersion = options.protocolVersion ?? 1;
    this.clientCapabilities = options.clientCapabilities ?? DEFAULT_CLIENT_CAPABILITIES;

    if (this.transport.stderr) {
      this.stderrRl = createInterface({
        input: this.transport.stderr,
        crlfDelay: Number.POSITIVE_INFINITY,
      });
      this.stderrRl.on('line', (line) => {
        this.stderrLines.push(line);
        this.recorder?.record('err', line);
      });
      this.stderrRl.on('error', (err) => {
        this.recorder?.record('err', `[acp-stderr-error] ${err.message}`);
      });
    }

    this.peer = new JsonlPeer({
      input: this.transport.input,
      output: this.transport.output,
      omitJsonrpc: false,
      onLine: (dir, line) => {
        this.recorder?.record(dir, line);
      },
      onError: (err, rawLine) => {
        this.recorder?.record(
          'err',
          `[acp-peer-error] ${err.message}${rawLine !== undefined ? ` :: ${rawLine}` : ''}`,
        );
      },
    });

    this.peer.onNotification((method, params) => {
      this.seq += 1;
      const meta = extractNotificationMeta(method, params);
      const entry: RecordedAcpNotification = {
        seq: this.seq,
        t: Date.now() - this.startedAt,
        method,
        ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
        ...(meta.updateKind !== undefined ? { updateKind: meta.updateKind } : {}),
        params,
      };
      this.notifications.push(entry);

      for (const listener of this.listeners) {
        listener(entry);
      }
      for (const waiter of this.waiters) {
        if (waiter.predicate(entry)) {
          this.waiters.delete(waiter);
          waiter.resolve(entry);
        }
      }
    });

    this.peer.onServerRequest(async (method, params, id) => {
      if (method !== 'session/request_permission') {
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
      }
      const reqParams = (
        isRecord(params)
          ? params
          : {
              sessionId: '',
              toolCall: { toolCallId: '' },
              options: [],
            }
      ) as AcpRequestPermissionParams;

      const decision: AcpPermissionDecision = this.permissionHandler
        ? await this.permissionHandler(reqParams, { id })
        : 'deny';
      const response = resolvePermissionDecision(reqParams, decision);

      this.seq += 1;
      this.permissionRequests.push({
        seq: this.seq,
        t: Date.now() - this.startedAt,
        id,
        params: reqParams,
        response,
      });
      return response;
    });
  }

  /** Spawns `agy acp --stdio` (or a custom ACP binary) safely and returns a connected client. */
  static async spawn(options: SpawnAcpClientOptions): Promise<AcpClient> {
    const env = options.env ?? buildSafeCliEnv();
    const cmd = await resolveCommand(options.command ?? 'agy', env);
    const args = options.args ?? ['acp', '--stdio', ...(options.sandbox ? ['--sandbox'] : [])];

    const child = spawnSafe(cmd, args, {
      cwd: options.cwd,
      env,
      stdin: 'pipe',
    });

    if (!child.stdout || !child.stdin || !child.stderr) {
      await child.kill();
      throw new Error('Failed to open piped stdio streams for agy acp');
    }

    const client = new AcpClient({
      transport: {
        input: child.stdout,
        output: child.stdin,
        stderr: child.stderr,
        close: async () => {
          try {
            child.stdin?.end();
          } catch {
            // Ignore already-closed stdin.
          }
          await child.kill();
          await child.result.catch(() => undefined);
        },
      },
      recorder: options.recorder,
      clientInfo: options.clientInfo,
      protocolVersion: options.protocolVersion,
      clientCapabilities: options.clientCapabilities,
    });
    client.childRef = child;
    return client;
  }

  /** Returns the underlying spawned child handle when created via `AcpClient.spawn()`. */
  get child(): SafeChild | undefined {
    return this.childRef;
  }

  /** Negotiates ACP v1 capabilities via `initialize`. */
  initialize(params?: {
    protocolVersion?: number;
    clientCapabilities?: Record<string, unknown>;
    clientInfo?: AcpClientInfo;
  }): Promise<AcpInitializeResult> {
    return this.peer.request<AcpInitializeResult>('initialize', {
      protocolVersion: params?.protocolVersion ?? this.protocolVersion,
      clientCapabilities: params?.clientCapabilities ?? this.clientCapabilities,
      clientInfo: params?.clientInfo ?? this.clientInfo,
    });
  }

  /** Opens a new ACP session via `session/new`. */
  sessionNew(params: {
    cwd: string;
    mcpServers?: AcpMcpServer[];
    [key: string]: unknown;
  }): Promise<AcpSessionNewResult> {
    return this.peer.request<AcpSessionNewResult>('session/new', {
      ...params,
      cwd: params.cwd,
      mcpServers: params.mcpServers ?? [],
    });
  }

  /** Sends a prompt turn via `session/prompt`. */
  sessionPrompt(params: AcpSessionPromptParams): Promise<AcpSessionPromptResult> {
    const contentBlocks: AcpContentBlock[] =
      typeof params.prompt === 'string' ? [{ type: 'text', text: params.prompt }] : params.prompt;
    return this.peer.request<AcpSessionPromptResult>('session/prompt', {
      ...params,
      sessionId: params.sessionId,
      prompt: contentBlocks,
    });
  }

  /** Sends the ACP `session/cancel` notification for an active session turn. */
  async sessionCancel(params: { sessionId: string }): Promise<void> {
    this.peer.notify('session/cancel', { sessionId: params.sessionId });
  }

  /** Updates a session configuration option (`session/set_config_option`). */
  sessionSetConfigOption(params: {
    sessionId: string;
    configId: string;
    value: string;
  }): Promise<unknown> {
    return this.peer.request('session/set_config_option', params);
  }

  /** Updates a session mode (`session/set_mode`). */
  sessionSetMode(params: { sessionId: string; modeId: string }): Promise<unknown> {
    return this.peer.request('session/set_mode', params);
  }

  /** Updates a session model (`session/set_model`). */
  sessionSetModel(params: { sessionId: string; modelId: string }): Promise<unknown> {
    return this.peer.request('session/set_model', params);
  }

  /** Registers (or clears) the handler for incoming `session/request_permission` requests. */
  setPermissionHandler(handler: AcpPermissionHandler | null): void {
    this.permissionHandler = handler;
  }

  /** Returns all captured `usage_update` notifications. */
  getUsageUpdates(): RecordedAcpNotification[] {
    return this.notifications.filter(
      (n) =>
        n.updateKind === 'usage_update' ||
        n.method === 'usage_update' ||
        n.method === 'session/usage_update',
    );
  }

  /** Returns all captured `tool_call` and `tool_call_update` notifications. */
  getToolCallUpdates(): RecordedAcpNotification[] {
    return this.notifications.filter(
      (n) => n.updateKind === 'tool_call' || n.updateKind === 'tool_call_update',
    );
  }

  /** Subscribes to incoming ACP notifications. */
  onNotification(handler: (n: RecordedAcpNotification) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  /** Resolves with the first existing or future notification matching `predicate`. */
  waitForNotification(
    predicate: (n: RecordedAcpNotification) => boolean,
    timeoutMs: number,
  ): Promise<RecordedAcpNotification> {
    if (this.closed) {
      return Promise.reject(new Error('AcpClient closed'));
    }
    const existing = this.notifications.find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }

    return new Promise((resolveWait, rejectWait) => {
      const waiter = {
        predicate,
        resolve: (n: RecordedAcpNotification) => {
          clearTimeout(timer);
          resolveWait(n);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          rejectWait(err);
        },
      };
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        rejectWait(new Error(`Timed out after ${timeoutMs}ms waiting for ACP notification`));
      }, timeoutMs);
      this.waiters.add(waiter);
    });
  }

  /** Closes the JSON-RPC peer, stderr reader, and underlying transport/process. */
  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;

    const closeErr = new Error('AcpClient closed');
    for (const waiter of this.waiters) {
      this.waiters.delete(waiter);
      waiter.reject(closeErr);
    }

    this.peer.close();
    this.stderrRl?.close();
    await this.transport.close?.();
  }
}

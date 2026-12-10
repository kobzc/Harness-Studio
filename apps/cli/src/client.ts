import { existsSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { CORE_PROTOCOL_VERSION, readTokenFile, resolveHarnessPaths } from '@hs/core';
import type { RpcMethodName, RpcMethodParams, RpcMethodResult } from '@hs/protocol';

import { verifiedTransport } from './native-transport.js';

export type CoreConnectionErrorCode =
  | 'NATIVE_TRANSPORT_UNAVAILABLE'
  | 'INVALID_ENDPOINT'
  | 'INVALID_HANDSHAKE'
  | 'TOKEN_MISSING'
  | 'INVALID_TOKEN_FILE'
  | 'CORE_UNREACHABLE'
  | 'REQUEST_TIMEOUT'
  | 'CONNECTION_CLOSED';

/** Transport/connection error thrown by `CoreRpcClient`. */
export class CoreConnectionError extends Error {
  readonly code: CoreConnectionErrorCode;

  constructor(code: CoreConnectionErrorCode, message: string) {
    super(message);
    this.name = 'CoreConnectionError';
    this.code = code;
  }
}

/** Remote JSON-RPC 2.0 error returned by the `@hs/core` server. */
export class CoreRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'CoreRpcError';
    this.code = code;
    this.data = data;
  }
}

export interface ConnectClientOptions {
  pipePath?: string;
  tokenPath?: string;
  dataDir?: string;
  token?: string;
  client?: string;
  env?: Readonly<Record<string, string | undefined>>;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export interface CoreHelloResult {
  coreVersion: string;
  schemaVersion: number;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Named-pipe NDJSON JSON-RPC 2.0 client for `@hs/core` with automatic token reading
 * and mandatory `core.hello` handshake.
 */
export class CoreRpcClient {
  readonly pipePath: string;
  readonly hello: CoreHelloResult;
  private readonly socket: Duplex;
  private readonly defaultRequestTimeoutMs: number;
  private readonly pending = new Map<number, PendingCall>();
  private readonly notificationHandlers = new Set<(method: string, params: unknown) => void>();
  private nextId = 1;
  private buffer = Buffer.alloc(0);
  private closed = false;

  private constructor(
    socket: Duplex,
    pipePath: string,
    hello: CoreHelloResult,
    requestTimeoutMs: number,
  ) {
    this.socket = socket;
    this.pipePath = pipePath;
    this.hello = hello;
    this.defaultRequestTimeoutMs = requestTimeoutMs;
  }

  static connect(options: ConnectClientOptions = {}): Promise<CoreRpcClient> {
    return CoreRpcClient.connectUsing(options, process.platform === 'win32');
  }

  /** Only an injected caller exercising a fake unsupervised daemon uses this transport. */
  static connectUnsupervisedForTest(options: ConnectClientOptions): Promise<CoreRpcClient> {
    return CoreRpcClient.connectUsing(options, false);
  }

  private static async connectUsing(
    options: ConnectClientOptions,
    native: boolean,
  ): Promise<CoreRpcClient> {
    const paths = resolveHarnessPaths({
      dataDir: options.dataDir,
      pipePath: options.pipePath,
      tokenPath: options.tokenPath,
      env: options.env,
    });

    if (process.platform === 'win32') {
      const localPipePrefix = '\\\\.\\pipe\\';
      const name = paths.pipePath.slice(localPipePrefix.length);
      if (
        !paths.pipePath.toLowerCase().startsWith(localPipePrefix) ||
        name.length === 0 ||
        paths.pipePath.length > 256 ||
        /[\\/]/.test(name) ||
        name.includes('\0')
      ) {
        throw new CoreConnectionError(
          'INVALID_ENDPOINT',
          'Harness Studio requires a local Windows named pipe (\\\\.\\pipe\\<name>).',
        );
      }
    }

    let token = native ? '' : options.token?.trim();
    if (!native && !token) {
      if (!existsSync(paths.tokenPath)) {
        throw new CoreConnectionError(
          'TOKEN_MISSING',
          `Core token file not found at ${paths.tokenPath}. Is harness-core running?`,
        );
      }
      try {
        token = readTokenFile(paths.tokenPath);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new CoreConnectionError(
          'TOKEN_MISSING',
          `Unable to read core token file at ${paths.tokenPath}: ${detail}`,
        );
      }
      if (token.length === 0) {
        throw new CoreConnectionError(
          'TOKEN_MISSING',
          `Core token file at ${paths.tokenPath} is empty.`,
        );
      }
      if (!/^[a-f0-9]{64}$/i.test(token)) {
        throw new CoreConnectionError(
          'INVALID_TOKEN_FILE',
          'The core token file does not contain a Harness Studio tool credential.',
        );
      }
    }

    const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const socket = native
      ? await verifiedTransport(paths.pipePath, paths.tokenPath).catch(() => {
          throw new CoreConnectionError(
            'NATIVE_TRANSPORT_UNAVAILABLE',
            'The matching verified Windows CLI transport is unavailable.',
          );
        })
      : await CoreRpcClient.openSocket(paths.pipePath, connectTimeoutMs);

    const client = new CoreRpcClient(
      socket,
      paths.pipePath,
      { coreVersion: '', schemaVersion: 0 },
      requestTimeoutMs,
    );
    client.attachSocketListeners();

    try {
      const helloResult: unknown = await client.call('core.hello', {
        token: token ?? '',
        client: options.client ?? 'hs-cli',
        protocolVersion: CORE_PROTOCOL_VERSION,
      });
      if (
        !isPlainObject(helloResult) ||
        typeof helloResult.coreVersion !== 'string' ||
        helloResult.coreVersion.trim().length === 0 ||
        typeof helloResult.schemaVersion !== 'number' ||
        !Number.isSafeInteger(helloResult.schemaVersion) ||
        helloResult.schemaVersion < 0
      ) {
        throw new CoreConnectionError('INVALID_HANDSHAKE', 'Unexpected Harness Studio handshake.');
      }
      (client as { hello: CoreHelloResult }).hello = {
        coreVersion: helloResult.coreVersion,
        schemaVersion: helloResult.schemaVersion,
      };
      return client;
    } catch (err) {
      await client.close();
      throw err;
    }
  }

  private static openSocket(pipePath: string, timeoutMs: number): Promise<Socket> {
    return new Promise<Socket>((resolve, reject) => {
      const socket = connect(pipePath);
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        socket.destroy();
        reject(
          new CoreConnectionError(
            'CORE_UNREACHABLE',
            `Timed out connecting to harness-core at ${pipePath}. Is harness-core running?`,
          ),
        );
      }, timeoutMs);

      const cleanup = (): void => {
        clearTimeout(timer);
        socket.off('connect', onConnect);
        socket.off('error', onError);
      };

      const onConnect = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(socket);
      };

      const onError = (err: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        socket.destroy();
        reject(
          new CoreConnectionError(
            'CORE_UNREACHABLE',
            `Could not connect to harness-core at ${pipePath}: ${err.message}. Is harness-core running?`,
          ),
        );
      };

      socket.once('connect', onConnect);
      socket.once('error', onError);
    });
  }

  private attachSocketListeners(): void {
    this.socket.on('data', (chunk: Buffer | string) => {
      const data = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      let start = 0;

      while (start < data.length) {
        const nlIdx = data.indexOf(0x0a, start);
        if (nlIdx === -1) {
          const slice = data.subarray(start);
          this.buffer =
            this.buffer.length === 0 ? Buffer.from(slice) : Buffer.concat([this.buffer, slice]);
          break;
        }

        const slice = data.subarray(start, nlIdx);
        start = nlIdx + 1;
        const lineBuf = this.buffer.length === 0 ? slice : Buffer.concat([this.buffer, slice]);
        this.buffer = Buffer.alloc(0);

        const trimmedBuf =
          lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d
            ? lineBuf.subarray(0, lineBuf.length - 1)
            : lineBuf;
        this.handleLine(trimmedBuf.toString('utf8'));
      }
    });

    this.socket.on('error', (err) => {
      this.rejectAllPending(
        new CoreConnectionError('CONNECTION_CLOSED', `Pipe error: ${err.message}`),
      );
    });

    this.socket.on('close', () => {
      this.closed = true;
      this.rejectAllPending(
        new CoreConnectionError('CONNECTION_CLOSED', 'Connection to harness-core closed'),
      );
    });
  }

  private handleLine(rawLine: string): void {
    if (rawLine.trim().length === 0) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      return;
    }

    if (!isPlainObject(parsed)) {
      return;
    }

    if (typeof parsed.method === 'string' && !Object.hasOwn(parsed, 'id')) {
      for (const handler of this.notificationHandlers) {
        handler(parsed.method, parsed.params);
      }
      return;
    }

    if (typeof parsed.id === 'number') {
      const pending = this.pending.get(parsed.id);
      if (!pending) {
        return;
      }
      this.pending.delete(parsed.id);
      clearTimeout(pending.timer);

      if (isPlainObject(parsed.error)) {
        const code = typeof parsed.error.code === 'number' ? parsed.error.code : -32603;
        const message =
          typeof parsed.error.message === 'string' ? parsed.error.message : 'JSON-RPC error';
        pending.reject(new CoreRpcError(code, message, parsed.error.data));
        return;
      }

      pending.resolve(parsed.result);
    }
  }

  private rejectAllPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(error);
    }
  }

  onNotification(handler: (method: string, params: unknown) => void): () => void {
    this.notificationHandlers.add(handler);
    return () => {
      this.notificationHandlers.delete(handler);
    };
  }

  call<M extends RpcMethodName>(
    method: M,
    params: RpcMethodParams<M>,
    timeoutMs?: number,
  ): Promise<RpcMethodResult<M>> {
    return this.callRaw<RpcMethodResult<M>>(method, params, timeoutMs);
  }

  callRaw<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    if (this.closed || this.socket.destroyed) {
      return Promise.reject(
        new CoreConnectionError('CONNECTION_CLOSED', 'CoreRpcClient is closed'),
      );
    }

    const id = this.nextId++;
    const effectiveTimeout = timeoutMs ?? this.defaultRequestTimeoutMs;
    const payload = {
      jsonrpc: '2.0',
      id,
      method,
      params: params ?? {},
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) {
          return;
        }
        this.pending.delete(id);
        reject(
          new CoreConnectionError(
            'REQUEST_TIMEOUT',
            `RPC call "${method}" timed out after ${effectiveTimeout}ms`,
          ),
        );
      }, effectiveTimeout);

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      try {
        this.socket.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        const detail = err instanceof Error ? err.message : String(err);
        reject(new CoreConnectionError('CONNECTION_CLOSED', detail));
      }
    });
  }

  close(): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    this.closed = true;
    this.rejectAllPending(new CoreConnectionError('CONNECTION_CLOSED', 'CoreRpcClient closed'));

    return new Promise<void>((resolve) => {
      if (this.socket.destroyed) {
        resolve();
        return;
      }
      this.socket.once('close', () => resolve());
      this.socket.destroy();
    });
  }
}

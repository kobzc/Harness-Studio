import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export type JsonRpcWireId = string | number;
export type NotificationHandler = (method: string, params: unknown) => void;
export type ServerRequestHandler = (
  method: string,
  params: unknown,
  id: JsonRpcWireId,
) => unknown | Promise<unknown>;

export interface JsonlPeerOptions {
  input: Readable;
  output: Writable;
  omitJsonrpc?: boolean;
  onError?: (error: Error, rawLine?: string) => void;
  onLine?: (dir: 'in' | 'out', line: string) => void;
}

export interface JsonlPeerLike {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
  notify(method: string, params?: unknown): void;
  onNotification(handler: NotificationHandler): () => void;
  onServerRequest(handler: ServerRequestHandler): () => void;
  close(): void;
}

/** Represents an error payload returned by a remote JSON-RPC/JSONL peer. */
export class JsonRpcRemoteError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'JsonRpcRemoteError';
    this.code = code;
    this.data = data;
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWireId(value: unknown): value is JsonRpcWireId {
  return typeof value === 'string' || typeof value === 'number';
}

/**
 * Bidirectional NDJSON/JSON-RPC peer with out-of-order ID correlation, incoming server
 * request dispatch, optional `jsonrpc` header omission, and non-throwing malformed line handling.
 */
export class JsonlPeer implements JsonlPeerLike {
  private readonly input: Readable;
  private readonly output: Writable;
  private readonly omitJsonrpc: boolean;
  private readonly onError?: (error: Error, rawLine?: string) => void;
  private readonly onLine?: (dir: 'in' | 'out', line: string) => void;
  private readonly rl: ReadlineInterface;
  private readonly pending = new Map<JsonRpcWireId, PendingRequest>();
  private readonly notificationHandlers = new Set<NotificationHandler>();
  private readonly handleStreamError = (err: Error): void => {
    this.reportError(toError(err));
  };
  private serverRequestHandler: ServerRequestHandler | null = null;
  private nextId = 1;
  private closed = false;

  constructor(options: JsonlPeerOptions) {
    this.input = options.input;
    this.output = options.output;
    this.omitJsonrpc = options.omitJsonrpc ?? false;
    this.onError = options.onError;
    this.onLine = options.onLine;

    this.rl = createInterface({
      input: options.input,
      crlfDelay: Number.POSITIVE_INFINITY,
    });

    this.rl.on('line', (rawLine) => {
      this.handleRawLine(rawLine);
    });

    this.rl.on('error', (err) => {
      this.reportError(toError(err));
    });

    this.rl.on('close', () => {
      this.teardown(new Error('JsonlPeer stream closed'));
    });

    this.input.on('error', this.handleStreamError);
    this.output.on('error', this.handleStreamError);
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error('JsonlPeer is closed'));
    }

    const id = this.nextId++;
    const payload = this.withHeader({
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });

      try {
        this.writePayload(payload);
      } catch (err) {
        this.pending.delete(id);
        reject(toError(err));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) {
      return;
    }

    const payload = this.withHeader({
      method,
      ...(params !== undefined ? { params } : {}),
    });
    this.safeWritePayload(payload);
  }

  onNotification(handler: NotificationHandler): () => void {
    this.notificationHandlers.add(handler);
    return () => {
      this.notificationHandlers.delete(handler);
    };
  }

  onServerRequest(handler: ServerRequestHandler): () => void {
    this.serverRequestHandler = handler;
    return () => {
      if (this.serverRequestHandler === handler) {
        this.serverRequestHandler = null;
      }
    };
  }

  close(): void {
    this.teardown(new Error('JsonlPeer closed'));
  }

  private teardown(reason: Error): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.input.off('error', this.handleStreamError);
    this.output.off('error', this.handleStreamError);
    this.rl.close();
    this.rejectPending(reason);
  }

  private withHeader<T extends Record<string, unknown>>(payload: T): Record<string, unknown> {
    return this.omitJsonrpc ? payload : { jsonrpc: '2.0', ...payload };
  }

  private writePayload(payload: Record<string, unknown>): void {
    if (this.closed) {
      return;
    }
    if (this.output.destroyed || this.output.writableEnded) {
      throw new Error('JsonlPeer output stream is not writable');
    }
    const line = JSON.stringify(payload);
    this.onLine?.('out', line);
    this.output.write(`${line}\n`);
  }

  private safeWritePayload(payload: Record<string, unknown>): void {
    if (this.closed || this.output.destroyed || this.output.writableEnded) {
      return;
    }
    try {
      this.writePayload(payload);
    } catch (err) {
      this.reportError(toError(err));
    }
  }

  private reportError(error: Error, rawLine?: string): void {
    this.onError?.(error, rawLine);
  }

  private rejectPending(error: Error): void {
    for (const [id, waiter] of this.pending) {
      this.pending.delete(id);
      waiter.reject(error);
    }
  }

  private handleRawLine(rawLine: string): void {
    if (rawLine.trim().length === 0) {
      return;
    }

    this.onLine?.('in', rawLine);

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (err) {
      this.reportError(toError(err), rawLine);
      return;
    }

    if (!isPlainObject(parsed)) {
      this.reportError(new Error('Expected JSON object line'), rawLine);
      return;
    }

    if (typeof parsed.method === 'string') {
      if (isWireId(parsed.id)) {
        void this.dispatchServerRequest(parsed.method, parsed.params, parsed.id);
        return;
      }
      this.dispatchNotification(parsed.method, parsed.params);
      return;
    }

    if (isWireId(parsed.id)) {
      this.dispatchResponse(parsed.id, parsed);
      return;
    }

    this.reportError(new Error('Unrecognized JSONL message shape'), rawLine);
  }

  private dispatchResponse(id: JsonRpcWireId, msg: Record<string, unknown>): void {
    const waiter = this.pending.get(id);
    if (!waiter) {
      return;
    }
    this.pending.delete(id);

    if (msg.error !== undefined && msg.error !== null) {
      if (isPlainObject(msg.error)) {
        const code = typeof msg.error.code === 'number' ? msg.error.code : -32603;
        const message =
          typeof msg.error.message === 'string' ? msg.error.message : 'JSON-RPC error';
        waiter.reject(new JsonRpcRemoteError(code, message, msg.error.data));
      } else {
        waiter.reject(new JsonRpcRemoteError(-32603, String(msg.error)));
      }
      return;
    }

    waiter.resolve(msg.result);
  }

  private dispatchNotification(method: string, params: unknown): void {
    for (const handler of this.notificationHandlers) {
      try {
        handler(method, params);
      } catch (err) {
        this.reportError(toError(err));
      }
    }
  }

  private async dispatchServerRequest(
    method: string,
    params: unknown,
    id: JsonRpcWireId,
  ): Promise<void> {
    if (!this.serverRequestHandler) {
      this.safeWritePayload(
        this.withHeader({
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        }),
      );
      return;
    }

    let responsePayload: Record<string, unknown>;
    try {
      const result = await this.serverRequestHandler(method, params, id);
      responsePayload = this.withHeader({
        id,
        result: result === undefined ? null : result,
      });
    } catch (err) {
      const errorObj = toError(err);
      const maybeCode = (err as { code?: unknown }).code;
      const maybeData = (err as { data?: unknown }).data;
      responsePayload = this.withHeader({
        id,
        error: {
          code: typeof maybeCode === 'number' ? maybeCode : -32603,
          message: errorObj.message,
          ...(maybeData !== undefined ? { data: maybeData } : {}),
        },
      });
    }

    this.safeWritePayload(responsePayload);
  }
}

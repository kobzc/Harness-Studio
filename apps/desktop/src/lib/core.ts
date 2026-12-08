import type {
  RpcMethodName,
  RpcMethodParams,
  RpcMethodResult,
  RpcNotificationName,
  RpcNotifications,
} from '@hs/protocol';
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';

export type CoreState = 'starting' | 'ready' | 'node_missing' | 'crashed';

export interface CoreStatus {
  state: CoreState;
  detail?: string;
}

export type CoreNotificationPayload = {
  [N in RpcNotificationName]: {
    method: N;
    params: RpcNotifications[N];
  };
}[RpcNotificationName];

export interface CoreTransport {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
}

let customTransport: CoreTransport | null = null;

export function setCoreTransport(transport: CoreTransport | null): void {
  customTransport = transport;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function getActiveTransport(): CoreTransport | null {
  if (customTransport) {
    return customTransport;
  }
  if (!isTauriRuntime()) {
    return null;
  }
  return {
    invoke: <T>(command: string, args?: Record<string, unknown>) => tauriInvoke<T>(command, args),
    listen: async <T>(event: string, handler: (payload: T) => void) => {
      const unlisten = await tauriListen<T>(event, (evt) => handler(evt.payload));
      return () => {
        unlisten();
      };
    },
  };
}

export async function coreCall<M extends RpcMethodName>(
  method: M,
  params: RpcMethodParams<M>,
): Promise<RpcMethodResult<M>> {
  const transport = getActiveTransport();
  if (!transport) {
    throw new Error(`Core IPC unavailable outside Tauri runtime (method: ${method})`);
  }
  return transport.invoke<RpcMethodResult<M>>('core_call', { method, params });
}

export interface CoreErrorInfo {
  /** Stable domain code (`E_PATH_NOT_FOUND`...), or `null` when the failure carries none. */
  code: string | null;
  /** `data.path` when the core sent structured data. */
  path?: string;
  /** `data.project` (E_ALREADY_REGISTERED) when the core sent structured data. */
  data?: Record<string, unknown>;
  /** The raw message (OS / core text); never translated, shown only as a secondary detail. */
  message: string;
}

const CODE_IN_MESSAGE = /\b(E_[A-Z][A-Z_]+|PROJECT_NOT_FOUND)\b/;

/**
 * Normalises a failed `coreCall`. The core sends `data.code`; the Tauri proxy may flatten the
 * RPC error into a string (`JSON-RPC error (-32000): E_X: text`), so the code is also read from
 * the message prefix.
 */
export function coreErrorInfo(error: unknown): CoreErrorInfo {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  const data =
    typeof error === 'object' && error !== null && 'data' in error
      ? (error as { data?: unknown }).data
      : undefined;
  const record =
    typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined;
  const structured = typeof record?.code === 'string' ? record.code : null;
  const code = structured ?? CODE_IN_MESSAGE.exec(message)?.[1] ?? null;
  return {
    code,
    path: typeof record?.path === 'string' ? record.path : undefined,
    data: record,
    message,
  };
}

export async function getCoreStatus(): Promise<CoreStatus> {
  const transport = getActiveTransport();
  if (!transport) {
    return { state: 'starting', detail: 'Preview mode (no Tauri host)' };
  }
  return transport.invoke<CoreStatus>('core_status');
}

/**
 * Asks the Rust supervisor to restart the core: resets the restart-attempt counter, re-probes
 * Node.js and spawns a fresh core (shutting down a running one first).
 */
export async function restartCore(): Promise<void> {
  const transport = getActiveTransport();
  if (!transport) {
    throw new Error('Core restart unavailable outside Tauri runtime');
  }
  await transport.invoke<void>('core_restart');
}

export async function subscribeCoreStatus(
  handler: (status: CoreStatus) => void,
): Promise<() => void> {
  const transport = getActiveTransport();
  if (!transport) {
    return () => {};
  }
  return transport.listen<CoreStatus>('core://status', handler);
}

export async function subscribeCoreNotification(
  handler: (notification: CoreNotificationPayload) => void,
): Promise<() => void> {
  const transport = getActiveTransport();
  if (!transport) {
    return () => {};
  }
  return transport.listen<CoreNotificationPayload>('core://notification', handler);
}

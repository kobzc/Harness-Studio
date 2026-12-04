import type { JsonlPeerLike } from '../proc/jsonl-peer.js';

export const FORBIDDEN_CODEX_METHODS = [
  'account/rateLimitResetCredit/consume',
  'account/sendAddCreditsNudgeEmail',
] as const;

/** Thrown before any IPC or stream write when a disallowed billing or credit RPC method is invoked. */
export class ForbiddenMethodError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(`Forbidden RPC method blocked: ${method}`);
    this.name = 'ForbiddenMethodError';
    this.method = method;
  }
}

/**
 * Wraps a JSONL peer so any `request()` or `notify()` targeting a method in `forbidden`
 * throws `ForbiddenMethodError` before reaching the underlying peer or writing to its stream.
 */
export function guardedPeer<T extends JsonlPeerLike>(peer: T, forbidden: readonly string[]): T {
  const blocked = new Set(forbidden.map((method) => method.trim()));

  const assertAllowed = (method: string): void => {
    if (blocked.has(method) || blocked.has(method.trim())) {
      throw new ForbiddenMethodError(method);
    }
  };

  return new Proxy(peer, {
    get(target, prop) {
      if (prop === 'request') {
        return <R = unknown>(method: string, params?: unknown): Promise<R> => {
          assertAllowed(method);
          return target.request<R>(method, params);
        };
      }
      if (prop === 'notify') {
        return (method: string, params?: unknown): void => {
          assertAllowed(method);
          target.notify(method, params);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

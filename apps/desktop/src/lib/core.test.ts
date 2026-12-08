import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CoreRpcError,
  type CoreTransport,
  coreCall,
  coreErrorInfo,
  restartCore,
  setCoreTransport,
} from './core';

afterEach(() => {
  setCoreTransport(null);
});

describe('restartCore', () => {
  it('invokes the core_restart Tauri command', async () => {
    const invoke = vi.fn(async () => undefined);
    const transport: CoreTransport = {
      invoke: invoke as CoreTransport['invoke'],
      listen: async () => () => {},
    };
    setCoreTransport(transport);

    await restartCore();

    expect(invoke).toHaveBeenCalledWith('core_restart');
  });

  it('rejects outside the Tauri runtime', async () => {
    await expect(restartCore()).rejects.toThrow(/outside Tauri runtime/);
  });
});

describe('coreErrorInfo', () => {
  it('reads data.code, data.path and data.project from a structured RPC error', () => {
    const error = Object.assign(new Error('E_PATH_NOT_FOUND: Path does not exist: C:\\x'), {
      data: { code: 'E_PATH_NOT_FOUND', path: 'C:\\x', project: { id: 'p1' } },
    });
    expect(coreErrorInfo(error)).toEqual({
      code: 'E_PATH_NOT_FOUND',
      path: 'C:\\x',
      data: { code: 'E_PATH_NOT_FOUND', path: 'C:\\x', project: { id: 'p1' } },
      message: 'E_PATH_NOT_FOUND: Path does not exist: C:\\x',
    });
  });

  it('falls back to the code in a flattened Tauri error string', () => {
    const info = coreErrorInfo(
      'JSON-RPC error (-32000): E_PERMISSION_DENIED: Permission denied: C:\\y',
    );
    expect(info.code).toBe('E_PERMISSION_DENIED');
    expect(info.path).toBeUndefined();
    expect(info.message).toContain('Permission denied');
  });

  it('has no code for an unrelated failure', () => {
    expect(coreErrorInfo(new Error('connection closed')).code).toBeNull();
  });
});

describe('coreCall error mapping', () => {
  const failWith = (payload: unknown) =>
    setCoreTransport({
      invoke: (async () => {
        throw payload;
      }) as CoreTransport['invoke'],
      listen: async () => () => {},
    });

  it('maps a structured rpc rejection to CoreRpcError with rpcCode and data', async () => {
    const project = { id: 'p1' };
    failWith({
      kind: 'rpc',
      rpcCode: -32000,
      message: 'E_ALREADY_REGISTERED: dup',
      data: { code: 'E_ALREADY_REGISTERED', path: 'C:/x', project },
    });
    const error = await coreCall('projects.add', { rootPath: 'C:/x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoreRpcError);
    expect((error as CoreRpcError).rpcCode).toBe(-32000);
    const info = coreErrorInfo(error);
    expect(info.code).toBe('E_ALREADY_REGISTERED');
    expect(info.path).toBe('C:/x');
    expect(info.data?.project).toEqual(project);
  });

  it('maps a transport rejection to a plain Error with the message', async () => {
    failWith({ kind: 'transport', message: 'connection to harness-core closed' });
    const error = await coreCall('projects.list', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(CoreRpcError);
    expect((error as Error).message).toBe('connection to harness-core closed');
  });

  it('leaves unknown shapes untouched', async () => {
    failWith('boom');
    await expect(coreCall('projects.list', {})).rejects.toBe('boom');
  });
});

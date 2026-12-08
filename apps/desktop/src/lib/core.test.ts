import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CoreTransport, coreErrorInfo, restartCore, setCoreTransport } from './core';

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

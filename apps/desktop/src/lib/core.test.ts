import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CoreTransport, restartCore, setCoreTransport } from './core';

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

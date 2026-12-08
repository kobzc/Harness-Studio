import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type NativeTransport,
  openExternal,
  pickFolder,
  revealInFolder,
  setNativeTransport,
} from './native';

function fakeTransport(overrides: Partial<NativeTransport> = {}): NativeTransport {
  return {
    pickFolder: vi.fn(async () => 'C:\\Área de Trabalho\\projeto ç'),
    openExternal: vi.fn(async () => undefined),
    revealInFolder: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('lib/native', () => {
  afterEach(() => {
    setNativeTransport(null);
    vi.unstubAllEnvs();
  });

  it('delegates to the injected transport', async () => {
    const transport = fakeTransport();
    setNativeTransport(transport);

    await expect(pickFolder()).resolves.toBe('C:\\Área de Trabalho\\projeto ç');
    await openExternal('vscode://file/C:/x');
    await revealInFolder('C:\\x\\y.md');

    expect(transport.openExternal).toHaveBeenCalledWith('vscode://file/C:/x');
    expect(transport.revealInFolder).toHaveBeenCalledWith('C:\\x\\y.md');
  });

  it('returns null when the user cancels the dialog', async () => {
    setNativeTransport(fakeTransport({ pickFolder: vi.fn(async () => null) }));
    await expect(pickFolder()).resolves.toBeNull();
  });

  it('returns VITE_HS_E2E_PICK_DIR without opening the dialog (E2E hook, ADR-0020)', async () => {
    const transport = fakeTransport();
    setNativeTransport(transport);
    vi.stubEnv('VITE_HS_E2E_PICK_DIR', 'C:\\e2e\\fixture dir');

    await expect(pickFolder()).resolves.toBe('C:\\e2e\\fixture dir');
    expect(transport.pickFolder).not.toHaveBeenCalled();
  });

  it('fails loudly outside Tauri when no transport is injected', async () => {
    await expect(pickFolder()).rejects.toThrow(/native/i);
    await expect(openExternal('https://example.com')).rejects.toThrow(/native/i);
    await expect(revealInFolder('C:\\x')).rejects.toThrow(/native/i);
  });
});

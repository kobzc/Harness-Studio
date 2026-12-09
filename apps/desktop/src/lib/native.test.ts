import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_A } from '../workspace/test-utils';
import { type NativeTransport, openProjectFile, pickProject, setNativeTransport } from './native';

function fakeTransport(overrides: Partial<NativeTransport> = {}): NativeTransport {
  return {
    pickProject: vi.fn(async () => PROJECT_A),
    openProjectFile: vi.fn(async () => undefined),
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

    await expect(pickProject()).resolves.toBe(PROJECT_A);
    await openProjectFile(PROJECT_A.rootPath, 'src/a.ts', 'vscode');
    await openProjectFile(PROJECT_A.rootPath, 'docs/spec.md', 'reveal');

    expect(transport.openProjectFile).toHaveBeenNthCalledWith(
      1,
      PROJECT_A.rootPath,
      'src/a.ts',
      'vscode',
    );
    expect(transport.openProjectFile).toHaveBeenNthCalledWith(
      2,
      PROJECT_A.rootPath,
      'docs/spec.md',
      'reveal',
    );
  });

  it('returns null when the user cancels the dialog', async () => {
    setNativeTransport(fakeTransport({ pickProject: vi.fn(async () => null) }));
    await expect(pickProject()).resolves.toBeNull();
  });

  it('does not take a project path from the previous frontend fixture variable', async () => {
    const transport = fakeTransport();
    setNativeTransport(transport);
    vi.stubEnv('VITE_HS_E2E_PICK_DIR', 'C:\\e2e\\fixture dir');

    await expect(pickProject()).resolves.toBe(PROJECT_A);
    expect(transport.pickProject).toHaveBeenCalledWith();
  });

  it('fails loudly outside Tauri when no transport is injected', async () => {
    await expect(pickProject()).rejects.toThrow(/native/i);
    await expect(openProjectFile(PROJECT_A.rootPath, 'src/a.ts', 'reveal')).rejects.toThrow(
      /native/i,
    );
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const cliPath = fileURLToPath(new URL('./cli.ts', import.meta.url));

describe('cli.ts module side effects (QA-B)', () => {
  const originalArgv1 = process.argv[1];
  const originalExitCode = process.exitCode;

  afterEach(() => {
    process.argv[1] = originalArgv1 as string;
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
  });

  it('importing cli.ts runs nothing even when argv[1] is the module itself (bundled core case)', async () => {
    // In the esbuild core bundle, import.meta.url of the inlined cli.ts IS main.mjs == argv[1].
    process.argv[1] = cliPath;
    process.exitCode = undefined;
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    vi.resetModules();
    await import('./cli.js');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(stderr).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });

  it('cli.ts has no direct-entry guard; the auto-run lives in bin.ts', () => {
    const cliSource = readFileSync(cliPath, 'utf8');
    expect(cliSource).not.toMatch(/process\.argv\[1\]/);
    expect(cliSource).not.toMatch(/import\.meta\.url/);
    const binSource = readFileSync(fileURLToPath(new URL('./bin.ts', import.meta.url)), 'utf8');
    expect(binSource).toMatch(/runScriptsCli\(process\.argv\.slice\(2\)\)/);
  });
});

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(scriptDir, '..');
const repoRoot = resolve(desktopRoot, '..', '..');
const coreBuildScript = resolve(repoRoot, 'packages/core/scripts/build.mjs');
const coreBundleSrc = resolve(repoRoot, 'packages/core/dist/main.mjs');
const coreBundleDest = resolve(desktopRoot, 'src-tauri/resources/core/main.mjs');

execFileSync(process.execPath, [coreBuildScript], {
  cwd: resolve(repoRoot, 'packages/core'),
  stdio: 'inherit',
});

mkdirSync(dirname(coreBundleDest), { recursive: true });
copyFileSync(coreBundleSrc, coreBundleDest);
copyFileSync(
  resolve(repoRoot, 'packages/core/dist/mcp-stdio.mjs'),
  resolve(dirname(coreBundleDest), 'mcp-stdio.mjs'),
);
copyFileSync(
  resolve(repoRoot, 'packages/core/dist/status-line.mjs'),
  resolve(dirname(coreBundleDest), 'status-line.mjs'),
);

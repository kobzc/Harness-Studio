import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

await build({
  entryPoints: [fileURLToPath(new URL('../src/hs.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../dist/hs.mjs', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: {
    js: "import { createRequire as __hsCreateRequire } from 'node:module';\nconst require = __hsCreateRequire(import.meta.url);",
  },
});

if (process.platform === 'win32') {
  const tauri = new URL('../../desktop/src-tauri/', import.meta.url);
  const destination = new URL('../dist/native/', import.meta.url);
  execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--release',
      '--bin',
      'hs-transport',
      '--target-dir',
      fileURLToPath(new URL('target/', tauri)),
    ],
    {
      cwd: fileURLToPath(tauri),
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  mkdirSync(destination, { recursive: true });
  const target = new URL('hs-transport.exe', destination);
  copyFileSync(new URL('target/release/hs-transport.exe', tauri), target);
  const sha256 = createHash('sha256').update(readFileSync(target)).digest('hex');
  writeFileSync(new URL('transport.json', destination), JSON.stringify({ version: 1, sha256 }));
}

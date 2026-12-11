import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(scriptDir, '..');
const entryPoint = resolve(pkgRoot, 'src/main.ts');
await build({
  entryPoints: {
    main: entryPoint,
    'status-line': resolve(pkgRoot, 'src/sessions/status-line-entry.ts'),
    'mcp-stdio': resolve(pkgRoot, 'src/bridge/stdio-entry.ts'),
  },
  outdir: resolve(pkgRoot, 'dist'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  packages: 'bundle',
  external: ['node:*'],
  banner: {
    js: [
      '// Bundled @hs/core daemon — standalone Node >= 24.14 ESM',
      "import { createRequire as __hsCreateRequire } from 'node:module';",
      'const require = __hsCreateRequire(import.meta.url);',
      '',
    ].join('\n'),
  },
});

#!/usr/bin/env node
// `hs-scripts` executable entry. Kept separate from cli.ts so importing the CLI module (as @hs/core
// does through the package index, and therefore its esbuild bundle) never runs it as a side effect.
import { runScriptsCli } from './cli.js';

runScriptsCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ error: message })}\n`);
    process.exitCode = 1;
  },
);

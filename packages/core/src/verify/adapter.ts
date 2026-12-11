import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VerifyBundleDeps, VerifyCommandRunInput, VerifyCommandRunResult } from '@hs/scripts';
import { getHeadSha } from '../git/git.js';
import { listUntrackedFiles, treeStateHash } from '../git/tree-hash.js';
import { killTree } from '../proc/kill-tree.js';
import { type ResolvedCommand, resolveCommand } from '../proc/resolve-command.js';
import { spawnSafe } from '../proc/run.js';
import { NdjsonRecorder, type NdjsonRecorderOptions } from '../raw/ndjson-recorder.js';
import { redact } from '../raw/redact.js';

function sanitizeFilenameToken(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'step';
}

async function resolveCoreCommand(
  cmd: string,
  env: Record<string, string>,
): Promise<ResolvedCommand> {
  if (cmd === process.execPath) {
    return {
      file: process.execPath,
      prefixArgs: [],
      via: 'exe',
    };
  }
  return resolveCommand(cmd, env);
}

/**
 * Creates `VerifyBundleDeps` backed by `@hs/core`'s process, Git, and NDJSON raw recording
 * primitives (`resolveCommand`, `spawnSafe`, `killTree`, `getHeadSha`, `treeStateHash`,
 * `listUntrackedFiles`, `NdjsonRecorder`, and `redact`).
 */
export function createCoreVerifyDeps(
  rawDir?: string,
  recording?: NdjsonRecorderOptions,
): VerifyBundleDeps {
  const logDir = rawDir ? join(rawDir, 'verify') : join(tmpdir(), 'harness-studio-verify');

  return {
    async runCommand(input: VerifyCommandRunInput): Promise<VerifyCommandRunResult> {
      const resolved = await resolveCoreCommand(input.cmd, input.env);
      const safeChild = spawnSafe(resolved, input.args, {
        cwd: input.cwd,
        env: input.env,
        timeoutMs: input.timeoutMs,
        maxStdoutBytes: input.maxOutputBytes,
        stdin: 'ignore',
      });
      const res = await safeChild.result;
      if (res.timedOut && safeChild.pid !== undefined) {
        // Guarantee the full descendant tree teardown has finished before returning.
        await killTree(safeChild.pid);
      }
      return {
        exitCode: res.code,
        stdout: res.stdout,
        stderr: res.stderr,
        timedOut: res.timedOut,
      };
    },
    getHeadSha(repoRoot, env) {
      return getHeadSha(repoRoot, { env });
    },
    treeStateHash(repoRoot, env) {
      return treeStateHash(repoRoot, { env });
    },
    listUntrackedFiles(repoRoot, env) {
      return listUntrackedFiles(repoRoot, { env });
    },
    async writeRawLog({ runId, stepId, stdout, stderr }) {
      const filePath = join(
        logDir,
        `${sanitizeFilenameToken(runId)}-${sanitizeFilenameToken(stepId)}.ndjson`,
      );
      const recorder = new NdjsonRecorder(filePath, recording);
      try {
        for (const line of stdout.split(/\r?\n/)) {
          if (line.length > 0) {
            recorder.record('out', line);
          }
        }
        for (const line of stderr.split(/\r?\n/)) {
          if (line.length > 0) {
            recorder.record('err', line);
          }
        }
      } finally {
        await recorder.close();
      }
      return filePath;
    },
    redact,
  };
}

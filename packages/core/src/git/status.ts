import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FileChange, FileChangeKind } from '@hs/protocol';
import { type DiffNumstatEntry, getDiffNumstat } from './diff.js';
import {
  canonicalizeRepoPath,
  compareCodePoints,
  countTextLines,
  getHeadSha,
  isBinaryBuffer,
  isPathInsideRoot,
  type RunGitOptions,
  runGit,
} from './git.js';

const MAX_MEASURE_BYTES = 16 * 1024 * 1024; // 16 MiB

interface ParsedStatusEntry {
  path: string;
  origPath?: string;
  kind: FileChangeKind;
}

function splitFirstNSpaces(
  record: string,
  fieldCount: number,
): { fields: string[]; rest: string } | null {
  const fields: string[] = [];
  let cursor = 0;

  for (let i = 0; i < fieldCount; i += 1) {
    const spaceIdx = record.indexOf(' ', cursor);
    if (spaceIdx === -1) {
      return null;
    }
    fields.push(record.slice(cursor, spaceIdx));
    cursor = spaceIdx + 1;
  }

  return {
    fields,
    rest: record.slice(cursor),
  };
}

function mapOrdinaryKind(xy: string): FileChangeKind {
  const x = xy[0] ?? '.';
  const y = xy[1] ?? '.';

  if (x === 'A' && y === 'D') {
    return 'deleted';
  }
  if (x === 'A') {
    return 'added';
  }
  if (x === 'D' || y === 'D') {
    return 'deleted';
  }
  return 'modified';
}

function parsePorcelainV2Z(stdout: string): ParsedStatusEntry[] {
  const entries: ParsedStatusEntry[] = [];
  if (stdout.length === 0) {
    return entries;
  }

  const tokens = stdout.split('\0');
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined || token.length === 0) {
      i += 1;
      continue;
    }

    if (token.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parsed = splitFirstNSpaces(token, 8);
      if (parsed && parsed.rest.length > 0) {
        const xy = parsed.fields[1] ?? '..';
        entries.push({
          path: parsed.rest,
          kind: mapOrdinaryKind(xy),
        });
      }
      i += 1;
      continue;
    }

    if (token.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>\0
      const parsed = splitFirstNSpaces(token, 9);
      const origPath = tokens[i + 1];
      if (parsed && parsed.rest.length > 0) {
        const xy = parsed.fields[1] ?? '..';
        const score = parsed.fields[8] ?? '';
        const isRename = score.startsWith('R') || xy.includes('R');
        entries.push({
          path: parsed.rest,
          ...(isRename && origPath !== undefined && origPath.length > 0 ? { origPath } : {}),
          kind: isRename ? 'renamed' : 'added',
        });
      }
      i += 2;
      continue;
    }

    if (token.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parsed = splitFirstNSpaces(token, 10);
      if (parsed && parsed.rest.length > 0) {
        entries.push({
          path: parsed.rest,
          kind: 'conflicted',
        });
      }
      i += 1;
      continue;
    }

    if (token.startsWith('? ')) {
      const path = token.slice(2);
      if (path.length > 0) {
        entries.push({
          path,
          kind: 'untracked',
        });
      }
      i += 1;
      continue;
    }

    // Ignore `!` ignored entries or unrecognized header lines
    i += 1;
  }

  return entries;
}

async function measureWorkingFile(
  canonicalRoot: string,
  relPath: string,
): Promise<{ added: number | null; removed: number | null }> {
  const targetPath = resolve(canonicalRoot, relPath);
  if (!isPathInsideRoot(canonicalRoot, targetPath)) {
    return { added: null, removed: null };
  }

  try {
    const linkInfo = await lstat(targetPath);
    if (linkInfo.isSymbolicLink()) {
      const realTarget = await realpath(targetPath);
      if (!isPathInsideRoot(canonicalRoot, realTarget)) {
        return { added: null, removed: null };
      }
    }

    const info = await stat(targetPath);
    if (!info.isFile() || info.size > MAX_MEASURE_BYTES) {
      return { added: null, removed: null };
    }

    const buf = await readFile(targetPath);
    if (isBinaryBuffer(buf)) {
      return { added: null, removed: null };
    }

    return {
      added: countTextLines(buf),
      removed: 0,
    };
  } catch {
    return { added: null, removed: null };
  }
}

/**
 * Returns normalized `FileChange[]` for a Git repository or worktree, combining
 * `git status --porcelain=v2 -z --untracked-files=all` with line diff counts and
 * binary detection (`added: null, removed: null`).
 */
export async function getGitStatus(
  repoRoot: string,
  options: RunGitOptions = {},
): Promise<FileChange[]> {
  const canonicalRoot = await canonicalizeRepoPath(repoRoot);
  const [statusRes, headSha] = await Promise.all([
    runGit(canonicalRoot, ['status', '--porcelain=v2', '-z', '--untracked-files=all'], options),
    getHeadSha(canonicalRoot, options),
  ]);

  const parsedEntries = parsePorcelainV2Z(statusRes.stdout);
  if (parsedEntries.length === 0) {
    return [];
  }

  const numstatByPath = new Map<string, DiffNumstatEntry>();
  if (headSha !== null) {
    const numstatEntries = await getDiffNumstat(canonicalRoot, { ...options, base: 'HEAD' });
    for (const entry of numstatEntries) {
      numstatByPath.set(entry.path, entry);
    }
  }

  const changes: FileChange[] = await Promise.all(
    parsedEntries.map(async (entry): Promise<FileChange> => {
      let added: number | null;
      let removed: number | null;

      if (entry.kind === 'untracked') {
        const measured = await measureWorkingFile(canonicalRoot, entry.path);
        added = measured.added;
        removed = measured.removed;
      } else if (headSha === null) {
        if (entry.kind === 'deleted') {
          added = 0;
          removed = 0;
        } else {
          const measured = await measureWorkingFile(canonicalRoot, entry.path);
          added = measured.added;
          removed = measured.removed;
        }
      } else {
        const statEntry = numstatByPath.get(entry.path);
        if (statEntry) {
          added = statEntry.added;
          removed = statEntry.removed;
        } else if (entry.kind === 'conflicted') {
          added = null;
          removed = null;
        } else {
          added = 0;
          removed = 0;
        }
      }

      return {
        path: entry.path,
        ...(entry.origPath !== undefined ? { origPath: entry.origPath } : {}),
        kind: entry.kind,
        added,
        removed,
        lastAgent: null,
      };
    }),
  );

  changes.sort((a, b) => compareCodePoints(a.path, b.path));
  return changes;
}

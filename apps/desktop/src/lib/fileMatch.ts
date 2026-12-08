import type { FileEntry } from './fs';

/** Lowercase, NFD-normalized and without diacritics: `Relatório` and `relatorio` compare equal. */
export function foldForMatch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export interface FileMatch {
  path: string;
  name: string;
}

export const DEFAULT_MATCH_LIMIT = 50;

/**
 * Accent- and case-insensitive file filter for the Explorer quick search and the palette's
 * "Go to file". Every whitespace-separated word must appear in the path; files whose name holds
 * more of the words rank first, then by path. Folders are never returned.
 */
export function matchFiles(
  entries: readonly FileEntry[],
  query: string,
  limit: number = DEFAULT_MATCH_LIMIT,
): FileMatch[] {
  const words = foldForMatch(query).split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: FileEntry; score: number }> = [];
  for (const entry of entries) {
    if (entry.isDir) {
      continue;
    }
    const path = foldForMatch(entry.path);
    if (!words.every((word) => path.includes(word))) {
      continue;
    }
    const name = foldForMatch(entry.name);
    scored.push({ entry, score: words.filter((word) => name.includes(word)).length });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path));
  return scored.slice(0, limit).map(({ entry }) => ({ path: entry.path, name: entry.name }));
}

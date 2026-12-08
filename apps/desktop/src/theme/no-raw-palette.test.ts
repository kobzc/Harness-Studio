import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard against raw Tailwind palette classes (ADR-0015, defect D-01).
 * Components must use semantic tokens (bg-surface, text-muted, border-line, var(--accent)...).
 *
 * EXCEPTIONS lists repo-relative paths (forward slashes) allowed to keep raw palette usage.
 * It must stay empty; add an entry only with an explicit ADR-backed reason next to it.
 */
const EXCEPTIONS: readonly string[] = [];

const SRC_DIR = join(__dirname, '..');
const APP_DIR = join(SRC_DIR, '..');

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const UTILITY =
  'bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|from|to|via|fill|stroke|outline|divide|placeholder|shadow|decoration|accent|caret';

const RAW_PALETTE = new RegExp(
  `(?<![\\w-])(?:${UTILITY})-(?:${PALETTE})-(?:50|[1-9]00|950)(?:\\/\\d{1,3})?(?![\\w-])`,
  'g',
);
const RAW_WHITE_BLACK = /(?<![\w-])(?:bg|text)-(?:white|black)(?:\/\d{1,3})?(?![\w-])/g;
const HEX_LITERAL = /(?<=['"`\s[(,:])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;

function findRawColorUsages(source: string): string[] {
  return [
    ...(source.match(RAW_PALETTE) ?? []),
    ...(source.match(RAW_WHITE_BLACK) ?? []),
    ...(source.match(HEX_LITERAL) ?? []),
  ];
}

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectSourceFiles(full));
    } else if (/\.(tsx|ts)$/.test(entry) && !/\.test\.(tsx|ts)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

describe('raw palette guard', () => {
  it('detects raw palette, white/black and hex colour literals, but not semantic tokens', () => {
    expect(
      findRawColorUsages(
        'bg-slate-950 hover:bg-indigo-500/20 focus:ring-indigo-500 border-l-emerald-400 placeholder-slate-500 text-white bg-[#123456]',
      ),
    ).toEqual([
      'bg-slate-950',
      'bg-indigo-500/20',
      'ring-indigo-500',
      'border-l-emerald-400',
      'placeholder-slate-500',
      'text-white',
      '#123456',
    ]);
    expect(
      findRawColorUsages(
        "bg-surface bg-surface-2 text-muted border-line text-accent bg-codex text-crit color: 'var(--fg)' #root",
      ),
    ).toEqual([]);
  });

  it('finds no raw palette classes in apps/desktop/src (exceptions list stays empty)', () => {
    const files = [...collectSourceFiles(SRC_DIR), join(APP_DIR, 'index.html')];
    expect(files.length).toBeGreaterThan(20);

    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(APP_DIR, file).split(sep).join('/');
      if (EXCEPTIONS.includes(rel)) {
        continue;
      }
      const usages = findRawColorUsages(readFileSync(file, 'utf8'));
      if (usages.length > 0) {
        offenders.push(`${rel}: ${[...new Set(usages)].join(' ')}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard against visible literal text outside the catalogs (ADR-0022 §8).
 * Scans JSX text nodes and the `title`, `placeholder`, `aria-label` and `alt` attributes of
 * `apps/desktop/src/**\/*.tsx` (tests excluded). Visible text must come from `useT()`.
 *
 * ALLOWED_WORDS: brand and technical names that are never translated.
 * EXCEPTIONS: repo-relative files exempt from the scan; must stay empty (add one only with a reason).
 */
const ALLOWED_WORDS: readonly string[] = [
  'Harness Studio',
  'Harness',
  'Studio',
  'Codex',
  'Claude Code',
  'Claude',
  'Antigravity',
  'Gemini',
  'VS Code',
  'Git',
  'Zero-Cota',
  'Mermaid',
  'JSON',
  'Markdown',
  'SQLite',
  'Tauri',
  'SDD',
  'CLI',
  'LLM',
  'TTL',
  'Spec',
  'Core',
  'Ctrl',
  'priority→standard',
];
const EXCEPTIONS: readonly string[] = [];

const SRC_DIR = join(__dirname, '..');

function stripAllowed(text: string): string {
  let result = text;
  for (const word of [...ALLOWED_WORDS].sort((a, b) => b.length - a.length)) {
    result = result.split(word).join(' ');
  }
  return result;
}

/** True when the text has a 3+ letter word that is not an allowed brand/technical name. */
export function hasTranslatableText(text: string): boolean {
  return /\p{L}{3,}/u.test(stripAllowed(text));
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const ATTRIBUTE =
  /(?<![\w-])(?:title|placeholder|aria-label|alt)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)')\s*\}|\{\s*`([^`]*)`\s*\})/g;
// JSX text: between a tag-closing `>` and the next `<`, no braces/operators of plain TS code.
const JSX_TEXT = /(?<![=-])>([^<>{}=;]*?\p{L}[^<>{}=;]*?)</gu;

/** Returns the offending literal strings found in a TSX source. */
export function findLiteralText(source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];

  for (const match of code.matchAll(ATTRIBUTE)) {
    const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '';
    const staticPart = value.replace(/\$\{[^}]*\}/g, ' ');
    if (hasTranslatableText(staticPart)) {
      found.push(staticPart.trim());
    }
  }
  for (const match of code.matchAll(JSX_TEXT)) {
    const text = (match[1] ?? '').replace(/\s+/g, ' ').trim();
    // TS code between JSX elements (`) : cond ? (`) is not visible text.
    const isCodeBetweenElements = /^[)\]}]|\(\s*$/.test(text);
    if (
      text.length > 0 &&
      !isCodeBetweenElements &&
      !/[&|]{2}|=>/.test(text) &&
      hasTranslatableText(text)
    ) {
      found.push(text);
    }
  }
  return found;
}

function collectTsx(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectTsx(full));
    } else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

describe('literal text guard', () => {
  it('flags Portuguese, Spanish and English literals in JSX text and attributes', () => {
    expect(findLiteralText('<button>Salvar alterações</button>')).toEqual(['Salvar alterações']);
    expect(findLiteralText('<p>\n  Guardar cambios\n</p>')).toEqual(['Guardar cambios']);
    expect(findLiteralText('<input placeholder="Buscar arquivo" />')).toEqual(['Buscar arquivo']);
    expect(findLiteralText('<div title="Fechar" />')).toEqual(['Fechar']);
    expect(findLiteralText('<svg aria-label="Close dialog" />')).toEqual(['Close dialog']);
    expect(findLiteralText("<b aria-label={'Abrir menu'} />")).toEqual(['Abrir menu']);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture is JSX source text
    expect(findLiteralText('<b aria-label={`Abrir ${name}`} />')).toEqual(['Abrir']);
  });

  it('accepts catalog lookups, brand names, symbols and TS operators', () => {
    expect(findLiteralText('<h1>{t("settings.title")}</h1>')).toEqual([]);
    expect(findLiteralText('<span>Harness Studio</span>')).toEqual([]);
    expect(findLiteralText('<span>VS Code · Git</span>')).toEqual([]);
    expect(findLiteralText('<span>{count}%</span>')).toEqual([]);
    expect(findLiteralText('<b title={t("x")} aria-label={label} />')).toEqual([]);
    expect(findLiteralText('const a = (x: number) => x > min && y < max;')).toEqual([]);
    expect(findLiteralText('// <p>Comentário em português</p>')).toEqual([]);
    expect(findLiteralText('<span>12</span><span>—</span>')).toEqual([]);
    expect(findLiteralText('</div> ) : turn.error ? ( <div>')).toEqual([]);
  });

  it('finds no visible literal text outside the catalogs in apps/desktop/src/**/*.tsx', () => {
    const offenders: string[] = [];
    for (const file of collectTsx(SRC_DIR)) {
      const rel = relative(SRC_DIR, file).split(sep).join('/');
      if (EXCEPTIONS.includes(rel)) {
        continue;
      }
      for (const text of findLiteralText(readFileSync(file, 'utf8'))) {
        offenders.push(`${rel}: ${text}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_NAMES } from './theme';

/**
 * Reads the real theme values from styles/themes.css (no duplicated constants) and checks
 * the DESIGN.md palette and WCAG contrast for the 6 theme × mode pairs.
 */
const THEMES_CSS = readFileSync(join(__dirname, '..', 'styles', 'themes.css'), 'utf8');

type Mode = 'dark' | 'light';

interface Block {
  order: number;
  selectors: Array<{ attrs: Record<string, string>; specificity: number }>;
  decls: Record<string, string>;
}

function parseBlocks(css: string): Block[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks: Block[] = [];
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of withoutComments.matchAll(blockRe)) {
    const selectorText = (match[1] ?? '').trim();
    const decls: Record<string, string> = {};
    for (const decl of (match[2] ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      decls[decl[1] as string] = (decl[2] as string).trim().toLowerCase();
    }
    const selectors = selectorText.split(',').map((raw) => {
      const sel = raw.trim();
      const attrs: Record<string, string> = {};
      for (const attr of sel.matchAll(/\[([\w-]+)="([\w-]+)"\]/g)) {
        attrs[attr[1] as string] = attr[2] as string;
      }
      const specificity = Object.keys(attrs).length + (sel.includes(':root') ? 1 : 0);
      const valid = sel === ':root' || /^(\[[\w-]+="[\w-]+"\])+$/.test(sel);
      return { attrs, specificity: valid ? specificity : -1 };
    });
    blocks.push({ order: blocks.length, selectors, decls });
  }
  return blocks;
}

function resolveTokens(name: string, mode: Mode): Record<string, string> {
  const ctx: Record<string, string> = { 'data-theme-name': name, 'data-theme': mode };
  const applicable: Array<{ specificity: number; order: number; decls: Record<string, string> }> =
    [];
  for (const block of parseBlocks(THEMES_CSS)) {
    const matching = block.selectors.filter(
      (sel) =>
        sel.specificity >= 0 && Object.entries(sel.attrs).every(([key, val]) => ctx[key] === val),
    );
    if (matching.length > 0) {
      const specificity = Math.max(...matching.map((sel) => sel.specificity));
      applicable.push({ specificity, order: block.order, decls: block.decls });
    }
  }
  applicable.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  return Object.assign({}, ...applicable.map((entry) => entry.decls));
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  expect(clean, `expected an opaque #rrggbb colour, got ${hex}`).toMatch(/^[0-9a-f]{6}$/);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = Number.parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const PAIRS = THEME_NAMES.flatMap((name) =>
  (['dark', 'light'] as const).map((mode) => ({ name, mode })),
);

describe('themes.css', () => {
  it('covers the 6 theme × mode pairs', () => {
    expect(PAIRS).toHaveLength(6);
  });

  it.each(PAIRS)(
    '$name/$mode: fg, muted and subtle reach WCAG AA (4.5:1) on every surface',
    ({ name, mode }) => {
      const t = resolveTokens(name, mode);
      for (const bg of ['--ground', '--chrome', '--surface', '--surface-2', '--panel', '--ed-bg']) {
        for (const fg of ['--fg', '--muted', '--subtle']) {
          const ratio = contrast(t[fg] as string, t[bg] as string);
          expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const accentRatio = contrast(t['--accent'] as string, t['--surface-2'] as string);
      expect(accentRatio, `accent on surface-2 = ${accentRatio.toFixed(2)}`).toBeGreaterThanOrEqual(
        4.5,
      );
      const edRatio = contrast(t['--ed-fg'] as string, t['--ed-bg'] as string);
      expect(edRatio, `ed-fg on ed-bg = ${edRatio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(PAIRS)(
    '$name/$mode: code comments reach 3.8:1 on the editor background',
    ({ name, mode }) => {
      const t = resolveTokens(name, mode);
      const ratio = contrast(t['--syn-comment'] as string, t['--ed-bg'] as string);
      expect(ratio, `syn-comment on ed-bg = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3.8);
    },
  );

  it.each(PAIRS)(
    '$name/$mode: defines every semantic, editor and syntax token',
    ({ name, mode }) => {
      const t = resolveTokens(name, mode);
      const required = [
        '--ground',
        '--chrome',
        '--surface',
        '--surface-2',
        '--panel',
        '--hover',
        '--active',
        '--line',
        '--line-strong',
        '--fg',
        '--muted',
        '--subtle',
        '--accent',
        '--accent-2',
        '--accent-fg',
        '--accent-soft',
        '--ok',
        '--warn',
        '--crit',
        '--info',
        '--codex',
        '--antigravity',
        '--claude',
        '--ed-bg',
        '--ed-fg',
        '--ed-gutter',
        '--ed-active-line',
        '--ed-selection',
        '--ed-cursor',
        '--syn-keyword',
        '--syn-string',
        '--syn-number',
        '--syn-function',
        '--syn-type',
        '--syn-property',
        '--syn-operator',
        '--syn-variable',
        '--syn-special',
        '--syn-comment',
      ];
      const missing = required.filter((token) => !t[token]);
      expect(missing).toEqual([]);
    },
  );

  it('matches the DESIGN.md palette (chrome / sidebar / editor / accents) and Ice light base', () => {
    const expected = {
      midnight: ['#060a14', '#080c19', '#0a0f1f', '#7aa2f7', '#bb9af7'],
      violet: ['#090714', '#0d0a19', '#110d20', '#a78bfa', '#e879f9'],
      neon: ['#030d13', '#05141e', '#071a24', '#00e1ea', '#5eead4'],
    } as const;
    for (const name of THEME_NAMES) {
      const dark = resolveTokens(name, 'dark');
      expect([
        dark['--chrome'],
        dark['--surface'],
        dark['--surface-2'],
        dark['--accent'],
        dark['--accent-2'],
      ]).toEqual(expected[name]);

      const light = resolveTokens(name, 'light');
      expect([light['--chrome'], light['--surface'], light['--surface-2']]).toEqual([
        '#e4e6eb',
        '#eceef2',
        '#f3f3f3',
      ]);
    }
    expect(resolveTokens('midnight', 'dark')['--codex']).toBe('#21aecb');
    expect(resolveTokens('midnight', 'light')['--codex']).toBe('#0a8fa8');
  });

  it('never uses pure white (#ffffff) as a token value', () => {
    const declarations = THEMES_CSS.replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase();
    expect(declarations).not.toMatch(/#fff(?:fff)?\b/);
  });
});

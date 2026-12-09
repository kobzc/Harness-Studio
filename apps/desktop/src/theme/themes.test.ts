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

/** Alpha-composites a #rrggbbaa token over an opaque #rrggbb background. */
function composite(top: string, bottom: string): string {
  const alpha = top.length === 9 ? Number.parseInt(top.slice(7, 9), 16) / 255 : 1;
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i, 3 + i), 16);
  return `#${[0, 2, 4]
    .map((i) =>
      Math.round(channel(top, i) * alpha + channel(bottom, i) * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const PAIRS = THEME_NAMES.flatMap((name) =>
  (['dark', 'light'] as const).map((mode) => ({ name, mode })),
);

const NEUTRALS = ['--ground', '--surface', '--surface-2', '--panel'];
const SOFT_TONES = ['accent', 'ok', 'warn', 'crit'] as const;
/** A background is either an opaque token or a translucent -soft tint laid over a surface. */
type Background = string | { tint: string; over: string };
const tintsOf = (tint: string): Background[] => [
  { tint, over: '--ground' },
  { tint, over: '--panel' },
];

/**
 * Where each tone pair is used in the UI and the minimum it must reach there
 * (4.5:1 for text, 3:1 for non-text such as icons, borders and rings). Tone text is never set on
 * its own -soft tint: tinted boxes use fg/muted text and keep the tone on icon and border.
 */
const TONE_RULES: Array<{ usage: string; fg: string[]; bg: Background[]; min: number }> = [
  {
    usage: 'text: warn/crit/info/accent status text, error messages and links on neutral surfaces',
    fg: ['--warn', '--crit', '--info', '--accent'],
    bg: NEUTRALS,
    min: 4.5,
  },
  {
    usage:
      'text: ok labels on raised surfaces only (settings "saved", quota %, diff +N); never on ground',
    fg: ['--ok'],
    bg: ['--surface', '--surface-2', '--panel'],
    min: 4.5,
  },
  {
    usage: 'text: neutral surface-2 chips with tone text (git status, routing class, stale spec)',
    fg: ['--ok', '--warn', '--crit', '--info', '--accent', '--accent-2'],
    bg: ['--surface-2'],
    min: 4.5,
  },
  {
    usage: 'text: fg/muted body text in tinted banners, badges and selected rows/tabs',
    fg: ['--fg', '--muted'],
    bg: SOFT_TONES.flatMap((tone) => tintsOf(`--${tone}-soft`)),
    min: 4.5,
  },
  {
    usage: 'text: primary button label on the accent fill',
    fg: ['--accent-fg'],
    bg: ['--accent'],
    min: 4.5,
  },
  {
    usage: 'non-text: tone icons, borders and rings on neutral surfaces',
    fg: ['--ok', '--warn', '--crit', '--info', '--accent', '--accent-2'],
    bg: NEUTRALS,
    min: 3,
  },
  ...SOFT_TONES.map((tone) => ({
    usage: `non-text: ${tone} icon/border on its own ${tone}-soft tint`,
    fg: [`--${tone}`],
    bg: tintsOf(`--${tone}-soft`),
    min: 3,
  })),
  {
    usage: 'non-text: subtle icons (chevrons, file glyphs) inside accent-soft selected rows',
    fg: ['--subtle'],
    bg: tintsOf('--accent-soft'),
    min: 3,
  },
];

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

  describe.each(PAIRS)('$name/$mode tone pairs', ({ name, mode }) => {
    const t = resolveTokens(name, mode);
    it.each(TONE_RULES)('$usage (≥ $min:1)', ({ fg, bg, min }) => {
      const failures: string[] = [];
      for (const background of bg) {
        const color =
          typeof background === 'string'
            ? (t[background] as string)
            : composite(t[background.tint] as string, t[background.over] as string);
        const label =
          typeof background === 'string'
            ? background
            : `${background.tint} over ${background.over}`;
        for (const token of fg) {
          const ratio = contrast(t[token] as string, color);
          if (ratio < min) {
            failures.push(`${token} on ${label} = ${ratio.toFixed(2)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  });

  it.each(PAIRS)(
    '$name/$mode: comments remain legible in the editor and on both diff backgrounds',
    ({ name, mode }) => {
      const t = resolveTokens(name, mode);
      const background = t['--ed-bg'] as string;
      const comment = t['--syn-comment'] as string;
      expect(contrast(t['--ed-gutter'] as string, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(comment, background)).toBeGreaterThanOrEqual(3.8);
      for (const tint of ['--crit-soft', '--ok-soft']) {
        const ratio = contrast(comment, composite(t[tint] as string, background));
        expect(ratio, `syn-comment on ${tint} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3.8);
      }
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

import { MergeView } from '@codemirror/merge';
import { afterEach, describe, expect, it } from 'vitest';
import { hsEditorTheme } from './codemirror';

function injectedCss(): string {
  return Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n');
}

/**
 * Declarations of our (token-based) rule for `.<theme-class><suffix>`, which must come after any
 * base-theme rule with the same selector shape (equal specificity: the later rule wins).
 */
function themeRule(css: string, suffix: string): string | null {
  const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rules = [
    ...css.matchAll(new RegExp(`\\.ͼ\\w+${escaped}(?=[\\s,{])[^{}]*\\{([^}]*)\\}`, 'g')),
  ];
  const ours = rules.filter((rule) => rule[1]?.includes('var(--'));
  const base = rules.filter((rule) => !rule[1]?.includes('var(--'));
  const last = ours.at(-1);
  if (!last || base.some((rule) => (rule.index ?? 0) > (last.index ?? 0))) {
    return null;
  }
  return last[1] ?? null;
}

describe('hsEditorTheme merge markers', () => {
  let view: MergeView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
  });

  it('overrides @codemirror/merge markers with tokens at the base theme specificity', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    view = new MergeView({
      a: { doc: 'one\ntwo\n', extensions: [hsEditorTheme] },
      b: { doc: 'one\nTWO\n', extensions: [hsEditorTheme] },
      parent,
    });
    const css = injectedCss();

    // Same shape as the base theme (`&.cm-merge-a .cm-changedLine`), so ours wins by order.
    expect(themeRule(css, '.cm-merge-a .cm-changedLine')).toContain('var(--crit-soft)');
    expect(themeRule(css, '.cm-merge-b .cm-changedLine')).toContain('var(--ok-soft)');
    // `background` (shorthand) replaces the base theme's light-only gradient underline.
    expect(themeRule(css, '.cm-merge-a .cm-changedText')).toMatch(/background:[^;]*var\(--crit\)/);
    expect(themeRule(css, '.cm-merge-b .cm-changedText')).toMatch(/background:[^;]*var\(--ok\)/);
    expect(themeRule(css, '.cm-merge-b .cm-deletedText')).toMatch(/background:[^;]*var\(--crit/);
    expect(themeRule(css, '.cm-merge-a .cm-changedLineGutter')).toContain('var(--crit)');
    expect(themeRule(css, '.cm-merge-b .cm-changedLineGutter')).toContain('var(--ok)');

    // The base theme's hard-coded light colours are still injected, but never by our theme.
    expect(css).toContain('#ee443366');
    const ours = css
      .split('}')
      .filter((rule) => /\.ͼ\w+\.cm-merge-[ab]/.test(rule) && rule.includes('var(--'));
    expect(ours.length).toBeGreaterThan(0);
    for (const rule of ours) {
      expect(rule).not.toMatch(/#[0-9a-f]{6}/i);
    }
  });
});

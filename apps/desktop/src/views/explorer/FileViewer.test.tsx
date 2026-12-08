import { EditorView } from '@codemirror/view';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../../store/ui';
import { installColorSchemeStub, type MediaStub } from '../../theme/test-utils';
import { applyTheme } from '../../theme/theme';
import { FileViewer } from './FileViewer';

function injectedCss(): string {
  return Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n');
}

describe('FileViewer theme', () => {
  let media: MediaStub;

  beforeEach(() => {
    localStorage.clear();
    useUiStore.getState().reset();
    media = installColorSchemeStub(true);
  });

  afterEach(() => {
    media.restore();
  });

  it('keeps the same CodeMirror instance when the theme changes and styles it with CSS variables', async () => {
    const { container } = render(
      <FileViewer
        path="src/main.ts"
        rootPath="C:/repo"
        file={{
          path: 'src/main.ts',
          content: 'const answer = 42; // comment\n',
          binary: false,
          truncated: false,
          sizeBytes: 31,
        }}
      />,
    );

    const editorNode = await waitFor(() => {
      const node = container.querySelector<HTMLElement>('.cm-editor');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    const view = EditorView.findFromDOM(editorNode);
    expect(view).not.toBeNull();

    const css = injectedCss();
    expect(css).toContain('var(--ed-bg)');
    expect(css).toContain('var(--syn-comment)');
    // one-dark's hard-coded background must be gone.
    expect(css).not.toContain('#282c34');

    for (const pref of [
      { name: 'violet', mode: 'light' },
      { name: 'neon', mode: 'dark' },
      { name: 'midnight', mode: 'system' },
    ] as const) {
      act(() => {
        useUiStore.getState().setThemeName(pref.name);
        useUiStore.getState().setTheme(pref.mode);
        applyTheme(pref);
      });
      const current = container.querySelector<HTMLElement>('.cm-editor');
      expect(current).toBe(editorNode);
      expect(EditorView.findFromDOM(current as HTMLElement)).toBe(view);
    }
  });
});

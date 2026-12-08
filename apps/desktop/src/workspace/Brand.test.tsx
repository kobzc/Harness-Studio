import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { Brand } from './Brand';

const STYLES = join(__dirname, '..', 'styles');

describe('Brand', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });

  it('shows the HS mark and a hidden-until-hover name with H and S highlighted', () => {
    render(<Brand />);
    const button = screen.getByRole('button', { name: 'Harness Studio · abrir o Dispatcher' });
    expect(button.querySelector('.hs-brand-mark')?.textContent).toBe('HS');
    const name = button.querySelector('.hs-brand-name');
    expect(name?.textContent).toBe('Harness Studio');
    expect([...(name?.querySelectorAll('b') ?? [])].map((b) => b.textContent)).toEqual(['H', 'S']);
  });

  it('focuses the Dispatcher when clicked', async () => {
    const user = userEvent.setup();
    useLayoutStore.getState().selectActivity('routing');
    render(<Brand />);
    await user.click(screen.getByRole('button'));
    expect(useLayoutStore.getState().editor.activeTabId).toBe('dispatcher');
  });

  it('reveals the name in 360 ms with the theme gradient, and reduced motion disables it', () => {
    const css = readFileSync(join(STYLES, 'workspace.css'), 'utf8');
    expect(css).toMatch(/\.hs-brand-name\s*\{[^}]*transition:[^}]*max-width 360ms/);
    expect(css).toMatch(/\.hs-brand-name b\s*\{[^}]*background:\s*var\(--grad/);
    expect(css).toMatch(/\.hs-brand:focus-visible \.hs-brand-name/);
    const index = readFileSync(join(STYLES, '..', 'index.css'), 'utf8');
    expect(index).toContain('@import "./styles/workspace.css"');
    const tokens = readFileSync(join(STYLES, 'tokens.css'), 'utf8');
    expect(tokens).toMatch(
      /prefers-reduced-motion: reduce[\s\S]*transition-duration: 0ms !important/,
    );
  });
});

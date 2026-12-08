import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../store/ui';
import { ContextRing } from './ContextRing';

describe('ContextRing', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it.each([
    [59, 'comfortable'],
    [60, 'attention'],
    [79, 'attention'],
    [80, 'near'],
    [89, 'near'],
    [90, 'critical'],
    [100, 'critical'],
  ] as const)('%s of 100 tokens is %s', (used, level) => {
    render(<ContextRing usedTokens={used} windowTokens={100} />);
    const ring = screen.getByTestId('context-ring');
    expect(ring.dataset.contextState).toBe('observed');
    expect(ring.dataset.level).toBe(level);
    expect(ring.textContent).toBe(`${used}%`);
  });

  it('pulses only when critical', () => {
    const { rerender } = render(<ContextRing usedTokens={89} windowTokens={100} />);
    expect(screen.getByTestId('context-ring').classList.contains('hs-ctx-critical')).toBe(false);
    rerender(<ContextRing usedTokens={90} windowTokens={100} />);
    expect(screen.getByTestId('context-ring').classList.contains('hs-ctx-critical')).toBe(true);
  });

  it('no session is "sem leitura" (never 0%)', () => {
    for (const used of [undefined, null]) {
      const { unmount } = render(<ContextRing usedTokens={used} windowTokens={200_000} />);
      const ring = screen.getByTestId('context-ring');
      expect(ring.dataset.contextState).toBe('no_reading');
      expect(ring.textContent).toBe('sem leitura');
      expect(ring.textContent).not.toContain('%');
      expect(screen.queryByTestId('context-arc')).toBeNull();
      unmount();
    }
  });

  it('unknown window is "janela desconhecida" and invents no size', () => {
    for (const windowTokens of [undefined, null, 0]) {
      const { unmount } = render(<ContextRing usedTokens={5_000} windowTokens={windowTokens} />);
      const ring = screen.getByTestId('context-ring');
      expect(ring.dataset.contextState).toBe('unknown_window');
      expect(ring.textContent).toBe('janela desconhecida');
      expect(ring.dataset.level).toBeUndefined();
      expect(ring.getAttribute('aria-label')).toContain('janela desconhecida');
      unmount();
    }
  });

  it('a session with zero tokens against a known window is a real 0%', () => {
    render(<ContextRing usedTokens={0} windowTokens={200_000} />);
    expect(screen.getByTestId('context-ring').textContent).toBe('0%');
  });

  it('exposes level and tokens to assistive tech', () => {
    render(<ContextRing usedTokens={170_000} windowTokens={200_000} />);
    const ring = screen.getByRole('img');
    expect(ring.getAttribute('aria-label')).toBe('Contexto: 85%, próximo do limite');
    expect(ring.getAttribute('title')).toContain('de');
  });
});

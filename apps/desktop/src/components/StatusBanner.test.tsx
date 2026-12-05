import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../store/ui';
import { StatusBanner } from './StatusBanner';

describe('StatusBanner', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('renders an actionable node_missing banner mentioning Node 24.14', () => {
    useUiStore.getState().setCoreStatus({
      state: 'node_missing',
      detail: 'Found v22.12.0',
    });

    render(<StatusBanner />);
    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent(/24\.14/);
    expect(banner).toHaveTextContent(/Found v22\.12\.0/);
  });

  it('renders starting and crashed status banners', () => {
    useUiStore.getState().setCoreStatus({ state: 'starting' });
    render(<StatusBanner />);
    expect(screen.getByRole('status')).toBeInTheDocument();

    act(() => {
      useUiStore.getState().setCoreStatus({ state: 'crashed', detail: 'Exit code 1' });
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/Exit code 1/);
  });

  it('renders nothing when core status is ready', () => {
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    const { container } = render(<StatusBanner />);
    expect(container).toBeEmptyDOMElement();
  });
});

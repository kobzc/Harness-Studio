import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MermaidBlock } from './MermaidBlock';

const initializeMock = vi.fn();
const renderMock = vi.fn();

vi.mock('mermaid', () => ({
  default: {
    initialize: initializeMock,
    render: renderMock,
  },
}));

describe('MermaidBlock', () => {
  beforeEach(() => {
    initializeMock.mockClear();
    renderMock.mockReset();
  });

  it('lazy-loads mermaid with securityLevel strict and sanitizes SVG output', async () => {
    renderMock.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><g><text>Flow</text></g><script>alert(1)</script></svg>',
    });

    const { container } = render(<MermaidBlock code="flowchart LR\nA-->B" />);

    const rendered = await screen.findByTestId('mermaid-block');
    expect(rendered).toBeInTheDocument();
    expect(rendered.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('script')).toBeNull();

    expect(initializeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
      }),
    );
  });

  it('displays fallback banner and raw source if mermaid rendering throws', async () => {
    renderMock.mockRejectedValueOnce(new Error('SVG layout unsupported'));

    render(<MermaidBlock code="graph TD\nX-->Y" />);

    const fallback = await screen.findByTestId('mermaid-block-fallback');
    expect(fallback).toHaveTextContent('SVG layout unsupported');
    expect(fallback).toHaveTextContent('graph TD');

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1);
    });
  });
});

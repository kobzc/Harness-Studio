import { render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../../store/ui';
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
    useUiStore.getState().reset();
    initializeMock.mockClear();
    renderMock.mockReset();
  });

  it('lazy-loads mermaid with securityLevel strict, pure SVG labels (htmlLabels: false), and strips SVG XSS vectors while preserving <text> labels', async () => {
    renderMock.mockResolvedValueOnce({
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(0)">',
        '<g><text>Desktop</text><tspan>Core</tspan></g>',
        '<a xlink:href="javascript:alert(1)"><text>BadLink</text></a>',
        '<foreignObject><script>alert(2)</script><div>unsafe</div></foreignObject>',
        '<script>alert(3)</script>',
        '</svg>',
      ].join(''),
    });

    const { container } = render(<MermaidBlock code="flowchart LR\nA[Desktop]-->B[Core]" />);

    const rendered = await screen.findByTestId('mermaid-block');
    expect(rendered).toBeInTheDocument();
    const svg = rendered.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('onload')).toBeNull();

    // Pure SVG text labels remain intact
    expect(rendered.textContent).toContain('Desktop');
    expect(rendered.textContent).toContain('Core');

    // XSS vectors stripped
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('foreignObject')).toBeNull();
    expect(container.innerHTML).not.toContain('onload');
    expect(container.innerHTML).not.toContain('javascript:');

    expect(initializeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        flowchart: expect.objectContaining({ htmlLabels: false }),
      }),
    );
  });

  it('uses distinct monotonic render IDs under React StrictMode double-effects', async () => {
    renderMock.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>OK</text></svg>',
    });

    render(
      <StrictMode>
        <MermaidBlock code="flowchart TD\nA-->B" />
      </StrictMode>,
    );

    await screen.findByTestId('mermaid-block');
    expect(renderMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    const ids = renderMock.mock.calls.map((call) => call[0]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('displays localized fallback banner and raw source if mermaid rendering throws', async () => {
    renderMock.mockRejectedValueOnce(new Error('SVG layout unsupported'));

    render(<MermaidBlock code="graph TD\nX-->Y" />);

    const fallback = await screen.findByTestId('mermaid-block-fallback');
    expect(fallback).toHaveTextContent('Pré-visualização do diagrama Mermaid indisponível');
    expect(fallback).toHaveTextContent('SVG layout unsupported');
    expect(fallback).toHaveTextContent('graph TD');

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1);
    });
  });
});

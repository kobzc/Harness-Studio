import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../../store/ui';
import { THEME_CHANGE_EVENT } from '../../theme/theme';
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
  it('keeps the previous diagram on screen while a theme re-render is pending (no placeholder flash)', async () => {
    renderMock.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>First</text></svg>',
    });
    render(<MermaidBlock code="flowchart LR\nA-->B" />);
    expect(await screen.findByTestId('mermaid-block')).toHaveTextContent('First');

    let resolveSecond: (value: { svg: string }) => void = () => {};
    renderMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSecond = resolve;
      }),
    );
    act(() => {
      window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
    });
    await waitFor(() => expect(renderMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('mermaid-block-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('mermaid-block')).toHaveTextContent('First');

    await act(async () => {
      resolveSecond({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Second</text></svg>' });
    });
    expect(await screen.findByText('Second')).toBeInTheDocument();
  });

  it('initializes mermaid with the base theme from CSS tokens and re-renders on hs:themechange', async () => {
    const root = document.documentElement;
    const setTokens = (tokens: Record<string, string>) => {
      for (const [name, value] of Object.entries(tokens)) {
        root.style.setProperty(name, value);
      }
    };
    setTokens({
      '--surface-2': 'rgb(10, 15, 31)',
      '--panel': 'rgb(17, 23, 51)',
      '--fg': 'rgb(205, 214, 244)',
      '--muted': 'rgb(37, 48, 99)',
      '--accent': 'rgb(122, 162, 247)',
    });
    renderMock.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>OK</text></svg>',
    });

    try {
      render(
        <MermaidBlock
          code="flowchart LR
A-->B"
        />,
      );
      await screen.findByTestId('mermaid-block');

      expect(initializeMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          theme: 'base',
          securityLevel: 'strict',
          themeVariables: expect.objectContaining({
            background: 'rgb(10, 15, 31)',
            primaryColor: 'rgb(17, 23, 51)',
            primaryTextColor: 'rgb(205, 214, 244)',
            lineColor: 'rgb(37, 48, 99)',
          }),
        }),
      );
      const rendersBefore = renderMock.mock.calls.length;

      setTokens({ '--surface-2': 'rgb(243, 243, 243)', '--fg': 'rgb(26, 35, 66)' });
      act(() => {
        window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
      });

      await waitFor(() => {
        expect(renderMock.mock.calls.length).toBeGreaterThan(rendersBefore);
      });
      await screen.findByTestId('mermaid-block');
      expect(initializeMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          theme: 'base',
          themeVariables: expect.objectContaining({
            background: 'rgb(243, 243, 243)',
            primaryTextColor: 'rgb(26, 35, 66)',
          }),
        }),
      );
    } finally {
      root.removeAttribute('style');
    }
  });
});

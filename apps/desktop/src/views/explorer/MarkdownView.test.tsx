import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownView } from './MarkdownView';

const mermaidBlockSpy = vi.fn();

vi.mock('./MermaidBlock', () => ({
  MermaidBlock: ({ code }: { code: string }) => {
    mermaidBlockSpy(code);
    return <div data-testid="mock-mermaid-block">{code}</div>;
  },
}));

describe('MarkdownView', () => {
  beforeEach(() => {
    mermaidBlockSpy.mockClear();
  });

  it('sanitizes <script>, onerror handlers, and javascript: URIs out of rendered HTML', () => {
    const malicious = [
      '# Safe Heading',
      '',
      '<script>alert("xss")</script>',
      '',
      '<img src="x" onerror="alert(1)" alt="bad-img" />',
      '',
      '[Click me](javascript:alert(2))',
      '',
      'Normal **bold** paragraph.',
    ].join('\n');

    const { container } = render(<MarkdownView content={malicious} />);

    expect(screen.getByRole('heading', { name: 'Safe Heading' })).toBeInTheDocument();
    expect(screen.getByText('bold')).toBeInTheDocument();

    // No script elements
    expect(container.querySelector('script')).toBeNull();
    expect(container.innerHTML).not.toContain('<script');
    expect(container.innerHTML).not.toContain('alert("xss")');

    // No inline event handlers
    const img = container.querySelector('img');
    if (img) {
      expect(img.getAttribute('onerror')).toBeNull();
    }
    expect(container.innerHTML).not.toContain('onerror');

    // No javascript: links
    const links = Array.from(container.querySelectorAll('a'));
    for (const link of links) {
      expect(link.getAttribute('href') ?? '').not.toMatch(/^\s*javascript:/i);
    }
  });

  it('delegates fenced mermaid code blocks to MermaidBlock while rendering surrounding markdown', () => {
    const doc = [
      '# Architecture',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Desktop] --> B[Core]',
      '```',
      '',
      'After diagram text.',
    ].join('\n');

    render(<MarkdownView content={doc} />);

    expect(screen.getByRole('heading', { name: 'Architecture' })).toBeInTheDocument();
    expect(screen.getByText('After diagram text.')).toBeInTheDocument();
    expect(mermaidBlockSpy).toHaveBeenCalledTimes(1);
    expect(mermaidBlockSpy).toHaveBeenCalledWith('flowchart LR\n  A[Desktop] --> B[Core]');
    expect(screen.getByTestId('mock-mermaid-block')).toHaveTextContent('flowchart LR');
  });

  it('adds target="_blank" and rel="noopener noreferrer" to rendered links', () => {
    render(<MarkdownView content="Read [Harness Docs](https://example.com/docs) for details." />);

    const link = screen.getByRole('link', { name: 'Harness Docs' });
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

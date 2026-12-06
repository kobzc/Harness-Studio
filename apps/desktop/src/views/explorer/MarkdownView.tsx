import DOMPurify from 'dompurify';
import { marked, type Token, type Tokens } from 'marked';
import { useMemo } from 'react';
import { MermaidBlock } from './MermaidBlock';

export interface MarkdownViewProps {
  content: string;
  className?: string;
}

type MarkdownSegment =
  | { kind: 'html'; html: string; key: string }
  | { kind: 'mermaid'; code: string; key: string };

function isMermaidCodeToken(token: Token): token is Tokens.Code {
  return token.type === 'code' && (token as Tokens.Code).lang?.trim().toLowerCase() === 'mermaid';
}

function sanitizeMarkdownHtml(rawHtml: string): string {
  const enforceSafeExternalLinks = (node: Element) => {
    if (node.tagName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  };

  DOMPurify.addHook('afterSanitizeAttributes', enforceSafeExternalLinks);
  try {
    return DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      ADD_ATTR: ['target', 'rel'],
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'style'],
    });
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes');
  }
}

function splitMarkdownSegments(content: string): MarkdownSegment[] {
  const tokens = marked.lexer(content);
  const segments: MarkdownSegment[] = [];
  let htmlBatch: Token[] = [];
  let idx = 0;

  const flushHtmlBatch = () => {
    if (htmlBatch.length === 0) {
      return;
    }
    const rawHtml = marked.parser(htmlBatch, { async: false });
    const sanitized = sanitizeMarkdownHtml(rawHtml);
    segments.push({
      kind: 'html',
      html: sanitized,
      key: `md-html-${idx++}`,
    });
    htmlBatch = [];
  };

  for (const token of tokens) {
    if (isMermaidCodeToken(token)) {
      flushHtmlBatch();
      segments.push({
        kind: 'mermaid',
        code: token.text,
        key: `md-mermaid-${idx++}`,
      });
    } else {
      htmlBatch.push(token);
    }
  }
  flushHtmlBatch();

  return segments;
}

export function MarkdownView({ content, className = '' }: MarkdownViewProps) {
  const segments = useMemo(() => splitMarkdownSegments(content), [content]);

  return (
    <article
      data-testid="markdown-view"
      className={`space-y-3 text-sm leading-relaxed text-slate-200 [&_a]:text-indigo-400 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-slate-700 [&_blockquote]:pl-3 [&_blockquote]:text-slate-400 [&_code]:rounded [&_code]:bg-slate-900 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:text-slate-100 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-100 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-slate-100 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-slate-800 [&_pre]:bg-slate-900 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-800 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-slate-800 [&_th]:bg-slate-900 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-5 ${className}`}
    >
      {segments.map((segment) =>
        segment.kind === 'mermaid' ? (
          <MermaidBlock key={segment.key} code={segment.code} />
        ) : (
          <div
            key={segment.key}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is strictly sanitized via DOMPurify before rendering.
            dangerouslySetInnerHTML={{ __html: segment.html }}
          />
        ),
      )}
    </article>
  );
}

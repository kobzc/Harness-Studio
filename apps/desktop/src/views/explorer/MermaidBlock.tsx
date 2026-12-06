import DOMPurify from 'dompurify';
import { useEffect, useId, useRef, useState } from 'react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';

export interface MermaidBlockProps {
  code: string;
  className?: string;
}

let mermaidInitialized = false;

export function MermaidBlock({ code, className = '' }: MermaidBlockProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const rawId = useId();
  const diagramId = `hs-mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const renderSeqRef = useRef(0);
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const renderId = `${diagramId}-${++renderSeqRef.current}`;
    setSvgMarkup(null);
    setError(null);

    void (async () => {
      try {
        const mermaidModule = await import('mermaid');
        const mermaid = mermaidModule.default;
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: 'dark',
            htmlLabels: false,
            flowchart: { htmlLabels: false },
            class: { htmlLabels: false },
          });
          mermaidInitialized = true;
        }
        const rendered = await mermaid.render(renderId, code);
        if (cancelled) {
          return;
        }
        const safeSvg = DOMPurify.sanitize(rendered.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        setSvgMarkup(safeSvg);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, diagramId]);

  if (error !== null) {
    return (
      <div
        data-testid="mermaid-block-fallback"
        className={`my-3 rounded-lg border border-amber-500/30 bg-slate-900/90 p-3 ${className}`}
      >
        <div className="mb-2 text-xs font-medium text-amber-300">
          {t('explorer.mermaid.unavailable')}
          {error ? ` (${error})` : ''}
        </div>
        <pre className="overflow-x-auto rounded bg-slate-950 p-2.5 font-mono text-xs text-slate-300">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (svgMarkup === null) {
    return (
      <div
        data-testid="mermaid-block-loading"
        className={`my-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400 ${className}`}
      >
        {t('explorer.mermaid.loading')}
      </div>
    );
  }

  return (
    <div
      data-testid="mermaid-block"
      className={`my-3 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/70 p-3 ${className}`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG is strictly rendered with Mermaid securityLevel='strict', pure SVG labels (htmlLabels=false), and sanitized with DOMPurify SVG profile.
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}

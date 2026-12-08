import DOMPurify from 'dompurify';
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { getMermaidTheme } from '../../theme/mermaid';
import { THEME_CHANGE_EVENT } from '../../theme/theme';

export interface MermaidBlockProps {
  code: string;
  className?: string;
}

export function MermaidBlock({ code, className = '' }: MermaidBlockProps) {
  const { t } = useT();

  const rawId = useId();
  const diagramId = `hs-mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const renderSeqRef = useRef(0);
  const renderedCodeRef = useRef<string | null>(null);
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [themeVersion, setThemeVersion] = useState(0);

  // Re-render the diagram with the new token values whenever the theme changes.
  useEffect(() => {
    const onThemeChange = () => setThemeVersion((version) => version + 1);
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: themeVersion only triggers a re-render with the new theme tokens.
  useEffect(() => {
    let cancelled = false;
    const renderId = `${diagramId}-${++renderSeqRef.current}`;
    // The previous SVG stays on screen until the new render resolves (no placeholder flash on
    // theme switch); only a new diagram source shows the placeholder.
    if (renderedCodeRef.current !== code) {
      setSvgMarkup(null);
    }
    setError(null);

    void (async () => {
      try {
        const mermaidModule = await import('mermaid');
        const mermaid = mermaidModule.default;
        // Mermaid config is global: re-initialize with the current theme before each render.
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          ...getMermaidTheme(),
          htmlLabels: false,
          flowchart: { htmlLabels: false },
          class: { htmlLabels: false },
        });
        const rendered = await mermaid.render(renderId, code);
        if (cancelled) {
          return;
        }
        const safeSvg = DOMPurify.sanitize(rendered.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        renderedCodeRef.current = code;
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
  }, [code, diagramId, themeVersion]);

  if (error !== null) {
    return (
      <div
        data-testid="mermaid-block-fallback"
        className={`my-3 rounded-lg border border-warn/30 bg-panel p-3 ${className}`}
      >
        <div className="mb-2 text-xs font-medium text-warn">
          {t('explorer.mermaid.unavailable')}
          {error ? ` (${error})` : ''}
        </div>
        <pre className="overflow-x-auto rounded bg-ground p-2.5 font-code text-xs text-fg">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (svgMarkup === null) {
    return (
      <div
        data-testid="mermaid-block-loading"
        className={`my-3 rounded-lg border border-line bg-panel/60 p-4 text-xs text-muted ${className}`}
      >
        {t('explorer.mermaid.loading')}
      </div>
    );
  }

  return (
    <div
      data-testid="mermaid-block"
      className={`my-3 overflow-x-auto rounded-lg border border-line bg-panel/70 p-3 ${className}`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG is strictly rendered with Mermaid securityLevel='strict', pure SVG labels (htmlLabels=false), and sanitized with DOMPurify SVG profile.
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}

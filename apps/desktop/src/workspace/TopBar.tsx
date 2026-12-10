import { Search } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { QuotaOrbs } from '../indicators/QuotaOrbs';
import { useUiStore } from '../store/ui';
import { Brand } from './Brand';
import { TopBarLayoutControls } from './LayoutControls';
import { WindowControls } from './WindowControls';

/** Gap between the brand and the orbs (Tailwind `gap-3`). */
const LEFT_GAP_PX = 12;
const LEFT_PADDING_PX = 8;
/** `.hs-brand` at rest: 2 px + 24 px mark + 6 px. Its hover expansion is deliberately excluded. */
const BRAND_AT_REST_PX = 32;

/**
 * Integrated title bar = identity + search + window. Brand and quota orbs on the left, search at
 * the geometric centre of the window, optional layout group and the caption buttons on the
 * right. Operational state lives in the status bar.
 *
 * Both side columns share one minimum width (the wider side's content), so the search stays
 * centred and never overlaps either side. The brand's hover expansion is not measured: it grows
 * inside the left column and never moves the search.
 *
 * The whole bar is a native drag region (`deep`): empty space drags the window and a double
 * click maximizes/restores; buttons and other controls keep their clicks.
 */
export function TopBar() {
  const { t } = useT();
  const setPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const layoutInTopBar = useUiStore((s) => s.layoutControlsInTopBar);
  const orbsRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);

  useLayoutEffect(() => {
    const measure = () => {
      const left =
        LEFT_PADDING_PX + BRAND_AT_REST_PX + LEFT_GAP_PX + (orbsRef.current?.offsetWidth ?? 0);
      const right = rightRef.current?.offsetWidth ?? 0;
      setSide(Math.ceil(Math.max(left, right)) + LEFT_GAP_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    for (const element of [orbsRef.current, rightRef.current]) {
      if (element) {
        observer.observe(element);
      }
    }
    return () => observer.disconnect();
  }, []);

  return (
    <header
      data-testid="workspace-topbar"
      data-tauri-drag-region="deep"
      style={{
        gridTemplateColumns: `minmax(${side}px, 1fr) minmax(32px, clamp(220px, 28vw, 380px)) minmax(${side}px, 1fr)`,
      }}
      className="grid h-[38px] shrink-0 items-center border-b border-line bg-chrome text-chrome-fg select-none"
    >
      <div className="flex h-full min-w-0 items-center gap-3 overflow-hidden pl-2">
        <Brand />
        <div ref={orbsRef} className="flex shrink-0 items-center">
          <QuotaOrbs />
        </div>
      </div>
      <div className="flex h-full min-w-0 items-center justify-center @container">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label={t('workspace.search.label')}
          title={t('workspace.search.label')}
          className="flex h-[26px] w-full min-w-0 items-center justify-center gap-2 rounded border border-line bg-surface/60 px-2 text-xs text-chrome-fg transition-colors hover:border-accent/45 @[150px]:justify-start @[150px]:pl-2.5"
        >
          <Search className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden flex-1 truncate text-left @[150px]:inline">
            {t('workspace.search.placeholder')}
          </span>
          <kbd className="hidden rounded border border-line-strong px-1 font-code text-[10px] text-muted @[260px]:inline">
            Ctrl+K
          </kbd>
        </button>
      </div>
      <div className="flex h-full min-w-0 items-center justify-end">
        <div ref={rightRef} className="flex h-full w-max items-center gap-2">
          {layoutInTopBar && <TopBarLayoutControls />}
          <WindowControls />
        </div>
      </div>
    </header>
  );
}

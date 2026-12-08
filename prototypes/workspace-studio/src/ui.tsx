import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PROVIDERS, type ProviderId } from './data';

export function HarnessMark({ provider, size = 18 }: { provider: ProviderId; size?: number }) {
  const p = PROVIDERS[provider];
  return (
    <span
      className="hs-harness-mark"
      style={{ background: p.colorVar, width: size, height: size }}
      aria-hidden="true"
      title={p.label}
    >
      {p.mark}
    </span>
  );
}

export function SimTag({ label = 'Simulado' }: { label?: string }) {
  return (
    <span className="hs-sim" title="Dado simulado no protótipo. Na versão real vem do core e dos adaptadores.">
      {label}
    </span>
  );
}

/** Divisor redimensionável com mouse e teclado (setas). */
export function Splitter({
  orientation,
  onDelta,
  onReset,
  label,
}: {
  orientation: 'vertical' | 'horizontal';
  onDelta: (delta: number) => void;
  onReset?: () => void;
  label: string;
}) {
  const [dragging, setDragging] = useState(false);
  const last = useRef(0);
  return (
    <div
      role="separator"
      aria-orientation={orientation === 'vertical' ? 'vertical' : 'horizontal'}
      aria-label={label}
      tabIndex={0}
      className="hs-splitter"
      data-orientation={orientation}
      data-dragging={dragging}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 12;
        if (orientation === 'vertical' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          onDelta(e.key === 'ArrowRight' ? step : -step);
        }
        if (orientation === 'horizontal' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          onDelta(e.key === 'ArrowDown' ? step : -step);
        }
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        last.current = orientation === 'vertical' ? e.clientX : e.clientY;
        setDragging(true);
        document.body.style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize';
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        const pos = orientation === 'vertical' ? e.clientX : e.clientY;
        const delta = pos - last.current;
        if (delta !== 0) {
          last.current = pos;
          onDelta(delta);
        }
      }}
      onPointerUp={() => {
        setDragging(false);
        document.body.style.cursor = '';
      }}
    />
  );
}

/** Popover ancorado num botão. Fecha com Esc ou clique fora. */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = 'start',
  placement = 'bottom',
  width,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  placement?: 'bottom' | 'top';
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const el = ref.current;
    const w = el?.offsetWidth ?? width ?? 240;
    const h = el?.offsetHeight ?? 200;
    let left = align === 'start' ? r.left : r.right - w;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = placement === 'bottom' ? r.bottom + 4 : r.top - h - 4;
    if (placement === 'bottom' && top + h > window.innerHeight - 8) top = r.top - h - 4;
    if (placement === 'top' && top < 8) top = r.bottom + 4;
    setPos({ left, top: Math.max(8, top) });
  }, [open, anchor, align, placement, width]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onDown = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open, onClose, anchor]);

  if (!open) return null;
  const host = document.querySelector('.hs-app') ?? document.body;
  return createPortal(
    <div
      ref={ref}
      className="hs-menu hs-enter"
      role="menu"
      style={{
        position: 'fixed',
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        width,
        zIndex: 60,
        maxHeight: '70vh',
        overflowY: 'auto',
      }}
    >
      {children}
    </div>,
    host,
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="hs-kbd">{children}</span>;
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 520,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  width?: number;
  labelledBy?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const host = document.querySelector('.hs-app') ?? document.body;
  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-start justify-center pt-[12vh]"
      style={{ background: 'color-mix(in srgb, var(--chrome) 55%, transparent)' }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="hs-menu hs-enter"
        style={{ width, maxWidth: 'calc(100vw - 32px)', padding: 0 }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div id={labelledBy} className="hs-h">
            {title}
          </div>
        </div>
        {children}
      </div>
    </div>,
    host,
  );
}

export function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

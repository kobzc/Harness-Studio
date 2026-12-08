import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

interface FooterPopoverProps {
  open: boolean;
  onClose: () => void;
  /** The trigger button: the popover opens above it and focus returns to it on close. */
  anchorRef: RefObject<HTMLElement | null>;
  label: string;
  width?: number;
  children: ReactNode;
}

const EDGE = 8;

/**
 * Non-modal popover that opens upwards from a footer item. Rendered in a portal because the
 * footer clips its overflow. Escape and an outside press close it; focus moves in on open
 * and returns to the trigger on close.
 */
export function FooterPopover({
  open,
  onClose,
  anchorRef,
  label,
  width = 360,
  children,
}: FooterPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(null);
  // Kept in a ref so a new `onClose` identity never re-runs the focus effect.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      return;
    }
    const rect = anchorRef.current.getBoundingClientRect();
    setPosition({
      left: Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE)),
      bottom: window.innerHeight - rect.top + 6,
    });
  }, [open, anchorRef, width]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('button, [href], input, [tabindex]');
    (first ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (panel?.contains(target) || anchor?.contains(target))) {
        return;
      }
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
      if (anchor?.isConnected && !document.activeElement?.closest('[role="dialog"]')) {
        anchor.focus();
      }
    };
  }, [open, anchorRef]);

  if (!open) {
    return null;
  }
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={{ width, left: position?.left ?? EDGE, bottom: position?.bottom ?? 32 }}
      className="fixed z-40 max-h-[70vh] overflow-y-auto rounded-lg border border-line-strong/80 bg-panel p-1.5 text-xs whitespace-normal text-fg shadow-2xl"
    >
      {children}
    </div>,
    document.body,
  );
}

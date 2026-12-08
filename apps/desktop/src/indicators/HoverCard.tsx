import {
  type FocusEventHandler,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

const SHOW_DELAY_MS = 90;
const HIDE_DELAY_MS = 140;
const EDGE = 8;

export interface HoverCardTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  open: boolean;
  /** Id of the popover; set `aria-describedby` to it while `open`. */
  tooltipId: string;
  bind: {
    onMouseEnter: MouseEventHandler;
    onMouseLeave: MouseEventHandler;
    onFocus: FocusEventHandler;
    onBlur: FocusEventHandler;
  };
}

/**
 * Accessible popover for the orbs: opens on hover or keyboard focus, closes on Escape or when
 * neither the trigger nor the popover (it holds the Refresh button) has pointer or focus.
 */
export function HoverCard({
  children,
  content,
  width = 300,
}: {
  children: (props: HoverCardTriggerProps) => ReactNode;
  content: ReactNode;
  width?: number;
}) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const show = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
  }, []);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), HIDE_DELAY_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const height = cardRef.current?.offsetHeight ?? 0;
    const left = Math.max(
      EDGE,
      Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - EDGE),
    );
    let top = rect.bottom + EDGE;
    if (top + height > window.innerHeight - EDGE && rect.top - height - EDGE >= EDGE) {
      top = rect.top - height - EDGE;
    }
    setPosition({ left, top });
  }, [open, width]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        window.clearTimeout(timer.current);
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      {children({
        ref: triggerRef,
        open,
        tooltipId,
        bind: { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide },
      })}
      {open &&
        createPortal(
          <div
            ref={cardRef}
            id={tooltipId}
            role="tooltip"
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={hide}
            style={{ width, left: position?.left ?? -9999, top: position?.top ?? -9999 }}
            className="fixed z-50 rounded-lg border border-line-strong/80 bg-panel text-xs whitespace-normal text-fg shadow-2xl"
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}

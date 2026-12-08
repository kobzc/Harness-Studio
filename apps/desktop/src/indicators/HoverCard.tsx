import {
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEvent,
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
    onKeyDown: KeyboardEventHandler;
  };
  /**
   * Call from the trigger's `onClick`. A keyboard activation (Enter/Space) pins the card open
   * and returns `true`; a mouse click returns `false` so the caller runs its own action.
   */
  activate: (event: MouseEvent) => boolean;
}

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/**
 * Accessible non-modal popover for the orbs. Hover or focus shows it; Enter/Space pins it open.
 * While open, Tab from the trigger moves focus into the card (portaled elsewhere in the DOM).
 * Escape closes it and returns focus to the trigger; focus leaving the card closes it.
 */
export function HoverCard({
  children,
  content,
  label,
  width = 300,
}: {
  children: (props: HoverCardTriggerProps) => ReactNode;
  content: ReactNode;
  /** Accessible name of the card (dialog). */
  label: string;
  width?: number;
}) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const suppressShow = useRef(false);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const show = useCallback(() => {
    if (suppressShow.current) {
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
  }, []);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    if (pinned) {
      return;
    }
    timer.current = window.setTimeout(() => setOpen(false), HIDE_DELAY_MS);
  }, [pinned]);

  const close = useCallback((returnFocus: boolean) => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setPinned(false);
    if (returnFocus && triggerRef.current) {
      suppressShow.current = true;
      triggerRef.current.focus();
      suppressShow.current = false;
    }
  }, []);

  const focusCard = useCallback(() => {
    const first = cardRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? cardRef.current)?.focus();
  }, []);

  const onFocusLeave: FocusEventHandler = (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && (cardRef.current?.contains(next) || triggerRef.current?.contains(next))) {
      return;
    }
    if (pinned) {
      close(false);
    } else {
      hide();
    }
  };

  const onTriggerKeyDown: KeyboardEventHandler = (event) => {
    if (event.key === 'Tab' && !event.shiftKey && open && cardRef.current) {
      event.preventDefault();
      focusCard();
    }
  };

  const onCardKeyDown: KeyboardEventHandler = (event) => {
    if (event.key !== 'Tab' || !cardRef.current) {
      return;
    }
    const items = [...cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const active = document.activeElement;
    if (event.shiftKey && (active === items[0] || active === cardRef.current)) {
      event.preventDefault();
      close(true);
    } else if (!event.shiftKey && active === items[items.length - 1]) {
      event.preventDefault();
      close(true);
    }
  };

  const activate = (event: MouseEvent) => {
    if (event.detail !== 0) {
      return false;
    }
    window.clearTimeout(timer.current);
    setOpen(true);
    setPinned(true);
    return true;
  };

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
        const inside = cardRef.current?.contains(document.activeElement) ?? false;
        close(inside || pinned);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pinned, close]);

  return (
    <>
      {children({
        ref: triggerRef,
        open,
        tooltipId,
        bind: {
          onMouseEnter: show,
          onMouseLeave: hide,
          onFocus: show,
          onBlur: onFocusLeave,
          onKeyDown: onTriggerKeyDown,
        },
        activate,
      })}
      {open &&
        createPortal(
          <div
            ref={cardRef}
            id={tooltipId}
            role="dialog"
            aria-modal="false"
            aria-label={label}
            tabIndex={-1}
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={onFocusLeave}
            onKeyDown={onCardKeyDown}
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

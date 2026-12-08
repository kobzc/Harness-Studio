import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type DispatcherLocation, useLayoutStore } from '../store/layout';
import { DispatcherView } from '../views/dispatcher';
import { ErrorBoundary } from './ErrorBoundary';

/**
 * Single Dispatcher instance (ADR-0014 §4, Arquitetura v4 §5).
 *
 * `DispatcherHost` is mounted once at the shell root and portals the Dispatcher into a host
 * node it owns for its whole life, so the React subtree is never unmounted. Each location
 * renders a `DispatcherSlot` that registers its container element in the layout store; the
 * host node is re-parented (appendChild) into the slot of the current `dispatcherLocation`.
 * Re-parenting resets scroll offsets and drops focus. Offsets are recorded live from scroll
 * events while the host is visible (a hidden tab panel reads 0), then restored after a move.
 */

type ScrollOffsets = Map<HTMLElement, { top: number; left: number }>;

function isHidden(host: HTMLElement): boolean {
  return !host.isConnected || host.closest('[hidden]') !== null;
}

/** Records scroll offsets of the host's descendants while the host is on screen. */
function trackScroll(host: HTMLElement, offsets: ScrollOffsets): () => void {
  const onScroll = (event: Event) => {
    const element = event.target;
    if (!(element instanceof HTMLElement) || element === host || isHidden(host)) {
      return;
    }
    if (element.scrollTop === 0 && element.scrollLeft === 0) {
      offsets.delete(element);
    } else {
      offsets.set(element, { top: element.scrollTop, left: element.scrollLeft });
    }
  };
  // Scroll events do not bubble; the capture phase sees every descendant's scroll.
  host.addEventListener('scroll', onScroll, { capture: true, passive: true });
  return () => host.removeEventListener('scroll', onScroll, { capture: true });
}

function moveHost(host: HTMLElement, target: HTMLElement, offsets: ScrollOffsets): void {
  const active = document.activeElement;
  const refocus = active instanceof HTMLElement && host.contains(active) ? active : null;

  target.appendChild(host);

  for (const [element, { top, left }] of offsets) {
    if (!host.contains(element)) {
      offsets.delete(element);
      continue;
    }
    element.scrollTop = top;
    element.scrollLeft = left;
  }
  refocus?.focus({ preventScroll: true });
}

export interface DispatcherHostProps {
  /** Content to host; defaults to the Dispatcher view (tests pass a probe). */
  children?: ReactNode;
}

export function DispatcherHost({ children }: DispatcherHostProps) {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'h-full min-h-0';
    element.dataset.dispatcherHost = '';
    return element;
  });
  const [offsets] = useState<ScrollOffsets>(() => new Map());
  const target = useLayoutStore((s) => s.dispatcherTargets[s.dispatcherLocation]);

  useEffect(() => trackScroll(host, offsets), [host, offsets]);

  useLayoutEffect(() => {
    if (target && host.parentElement !== target) {
      moveHost(host, target, offsets);
    }
  }, [host, offsets, target]);

  return createPortal(<ErrorBoundary>{children ?? <DispatcherView />}</ErrorBoundary>, host);
}

export interface DispatcherSlotProps {
  location: DispatcherLocation;
}

/** One target container per location, registered in the layout store while mounted. */
export function DispatcherSlot({ location }: DispatcherSlotProps) {
  const register = useLayoutStore((s) => s.registerDispatcherTarget);
  const unregister = useLayoutStore((s) => s.unregisterDispatcherTarget);

  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) {
        return;
      }
      register(location, element);
      return () => unregister(location, element);
    },
    [location, register, unregister],
  );

  return <div ref={ref} data-testid={`dispatcher-slot-${location}`} className="h-full min-h-0" />;
}

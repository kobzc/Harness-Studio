import { type ReactNode, useCallback, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type DispatcherLocation, useLayoutStore } from '../store/layout';
import { DispatcherView } from '../views/dispatcher';

/**
 * Single Dispatcher instance (ADR-0014 §4, Arquitetura v4 §5).
 *
 * `DispatcherHost` is mounted once at the shell root and portals the Dispatcher into a host
 * node it owns for its whole life, so the React subtree is never unmounted. Each location
 * renders a `DispatcherSlot` that registers its container element in the layout store; the
 * host node is re-parented (appendChild) into the slot of the current `dispatcherLocation`.
 * Re-parenting resets scroll offsets and drops focus, so both are saved and restored.
 */

type ScrollSnapshot = Array<[HTMLElement, number, number]>;

function captureScroll(root: HTMLElement): ScrollSnapshot {
  const snapshot: ScrollSnapshot = [];
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
      snapshot.push([element, element.scrollTop, element.scrollLeft]);
    }
  }
  return snapshot;
}

/** Scroll offsets saved when a slot unmounts while holding the host (e.g. Dock collapsed). */
let detachedScroll: ScrollSnapshot = [];

function moveHost(host: HTMLElement, target: HTMLElement): void {
  const snapshot = host.isConnected ? captureScroll(host) : detachedScroll;
  detachedScroll = [];
  const active = document.activeElement;
  const refocus = active instanceof HTMLElement && host.contains(active) ? active : null;

  target.appendChild(host);

  for (const [element, top, left] of snapshot) {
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
  const target = useLayoutStore((s) => s.dispatcherTargets[s.dispatcherLocation]);

  useLayoutEffect(() => {
    if (target && host.parentElement !== target) {
      moveHost(host, target);
    }
  }, [host, target]);

  return createPortal(children ?? <DispatcherView />, host);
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
      return () => {
        const host = element.querySelector<HTMLElement>('[data-dispatcher-host]');
        if (host) {
          detachedScroll = captureScroll(host);
        }
        unregister(location, element);
      };
    },
    [location, register, unregister],
  );

  return <div ref={ref} data-testid={`dispatcher-slot-${location}`} className="h-full min-h-0" />;
}

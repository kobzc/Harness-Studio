/**
 * Test helper: a controllable `window.matchMedia('(prefers-color-scheme: dark)')`.
 * jsdom has no matchMedia, so theme tests install this stub and flip it explicitly.
 */
export interface MediaStub {
  setDark(dark: boolean): void;
  listenerCount(): number;
  restore(): void;
}

export function installColorSchemeStub(initialDark: boolean): MediaStub {
  const original = window.matchMedia;
  let dark = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const matchMedia = (query: string): MediaQueryList => {
    const isDarkQuery = query.includes('prefers-color-scheme: dark');
    return {
      get matches() {
        return isDarkQuery ? dark : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (isDarkQuery) listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      addListener: (listener: (event: MediaQueryListEvent) => void) => {
        if (isDarkQuery) listeners.add(listener);
      },
      removeListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  };

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  });

  return {
    setDark(next: boolean) {
      dark = next;
      for (const listener of [...listeners]) {
        listener({ matches: next, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent);
      }
    },
    listenerCount: () => listeners.size,
    restore() {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: original,
      });
    },
  };
}

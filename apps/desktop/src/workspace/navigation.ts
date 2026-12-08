import { singletonTab, useLayoutStore } from '../store/layout';

/**
 * The core's Zero-Cota answers still link to the v0.1 view ids (`ChatLinkBlockData.view`).
 * This maps each one onto the workspace: a side-bar activity, a typed tab or the Dispatcher.
 * Prompt Lab has no surface in this phase, so its links are not navigable.
 */
export const NAVIGABLE_VIEW_IDS = [
  'overview',
  'dispatcher',
  'explorer',
  'tasks',
  'routing',
  'sessions',
] as const;
export type NavigableViewId = (typeof NAVIGABLE_VIEW_IDS)[number];

export function isNavigableViewId(value: string): value is NavigableViewId {
  return (NAVIGABLE_VIEW_IDS as readonly string[]).includes(value);
}

export function navigateToView(view: NavigableViewId): void {
  const layout = useLayoutStore.getState();
  switch (view) {
    case 'overview':
      layout.openTab(singletonTab('insights'));
      return;
    case 'dispatcher':
      layout.focusDispatcher();
      return;
    case 'explorer':
    case 'sessions':
      layout.showSidebar(view);
      return;
    case 'tasks':
      layout.openTab(singletonTab('report'));
      return;
    case 'routing':
      layout.openTab(singletonTab('routing'));
      return;
  }
}

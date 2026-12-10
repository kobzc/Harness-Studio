import {
  FileCode2,
  FlaskConical,
  Gauge,
  GitCompareArrows,
  ListChecks,
  MessageSquareText,
  Route,
  Settings,
  X,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { type UseT, useT } from '../i18n';
import { useActiveProject } from '../lib/projects';
import { bufferKey, isDirty, useEditorBuffers } from '../store/editorBuffers';
import { DISPATCHER_TAB_ID, type TabKind, type TabRef, useLayoutStore } from '../store/layout';
import { requestCloseTab } from './closeTab';

const ICONS: Record<TabKind, ComponentType<{ className?: string }>> = {
  dispatcher: MessageSquareText,
  file: FileCode2,
  diff: GitCompareArrows,
  report: ListChecks,
  insights: Gauge,
  routing: Route,
  settings: Settings,
  'prompt-lab': FlaskConical,
};

/** Singleton tabs are labelled from the catalog; file/diff tabs show their own title. */
export function tabLabel(tab: TabRef, t: UseT['t']): string {
  switch (tab.kind) {
    case 'dispatcher':
    case 'report':
    case 'insights':
    case 'routing':
    case 'settings':
    case 'prompt-lab':
      return t(`workspace.tab.${tab.kind}`);
    case 'file':
    case 'diff':
      return tab.title;
  }
}

export function tabPanelId(tabId: string): string {
  return `hs-tabpanel-${tabId.replace(/[^\w-]/g, '_')}`;
}

export function TabStrip() {
  const { t } = useT();
  const tabs = useLayoutStore((s) => s.editor.tabs);
  const activeTabId = useLayoutStore((s) => s.editor.activeTabId);
  const activateTab = useLayoutStore((s) => s.activateTab);
  const rootPath = useActiveProject()?.rootPath ?? null;
  const dirtyKeys = useEditorBuffers(
    useShallow((s) =>
      Object.entries(s.buffers)
        .filter(([, buffer]) => isDirty(buffer))
        .map(([key]) => key),
    ),
  );
  const closeTab = (id: string) => requestCloseTab(id, rootPath);

  return (
    <div
      role="tablist"
      aria-label={t('workspace.tabs.label')}
      className="flex h-[34px] shrink-0 overflow-x-auto border-b border-line bg-surface"
    >
      {tabs.map((tab) => {
        const Icon = ICONS[tab.kind];
        const selected = tab.id === activeTabId;
        const label = tabLabel(tab, t);
        const dirty =
          tab.kind === 'file' &&
          !!tab.path &&
          !!rootPath &&
          dirtyKeys.includes(bufferKey(rootPath, tab.path));
        return (
          <div
            key={tab.id}
            className={`relative flex h-full shrink-0 items-center gap-1 border-r border-line pr-1.5 pl-3 font-head text-xs whitespace-nowrap ${
              selected ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg'
            }`}
          >
            {selected && (
              <span
                className="absolute inset-x-0 top-0 h-0.5 bg-[image:var(--grad)]"
                aria-hidden="true"
              />
            )}
            <button
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={tabPanelId(tab.id)}
              onClick={() => activateTab(tab.id)}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  closeTab(tab.id);
                }
              }}
              title={tab.path ?? label}
              className="flex items-center gap-1.5"
            >
              <Icon className="size-3.5 text-muted" aria-hidden="true" />
              {label}
              {dirty && (
                <span
                  data-testid="tab-dirty"
                  role="img"
                  aria-label={t('editor.dirty')}
                  title={t('editor.dirty')}
                  className="size-2 rounded-full bg-accent"
                />
              )}
            </button>
            {tab.id !== DISPATCHER_TAB_ID ? (
              <button
                type="button"
                onClick={() => closeTab(tab.id)}
                aria-label={t('workspace.tabs.close', { title: label })}
                title={t('workspace.tabs.close', { title: label })}
                className="grid size-5 place-items-center rounded text-muted hover:bg-hover hover:text-fg"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            ) : (
              <span className="w-1" />
            )}
          </div>
        );
      })}
    </div>
  );
}

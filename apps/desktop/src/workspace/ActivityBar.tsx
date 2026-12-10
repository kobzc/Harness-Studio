import { Bot, FileCode2, Gauge, Route, Settings } from 'lucide-react';
import type { ComponentType } from 'react';
import { useT } from '../i18n';
import { type ActivityId, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { LayoutFlyoutGear } from './LayoutFlyout';

const ICONS: Record<ActivityId, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  explorer: FileCode2,
  sessions: Bot,
  routing: Route,
  insights: Gauge,
  settings: Settings,
};

const MAIN: readonly ActivityId[] = ['explorer', 'sessions', 'routing', 'insights'];

export function ActivityBar() {
  const { t } = useT();
  const sidebar = useLayoutStore((s) => s.sidebar);
  const activeTabId = useLayoutStore((s) => s.editor.activeTabId);
  const selectActivity = useLayoutStore((s) => s.selectActivity);
  const layoutInTopBar = useUiStore((s) => s.layoutControlsInTopBar);

  const isCurrent = (id: ActivityId) =>
    id === 'explorer' || id === 'sessions'
      ? sidebar.visible && sidebar.activity === id
      : activeTabId === id;

  const item = (id: ActivityId) => {
    const Icon = ICONS[id];
    const current = isCurrent(id);
    const label = t(`workspace.activity.${id}`);
    return (
      <button
        key={id}
        type="button"
        onClick={() => selectActivity(id)}
        aria-pressed={current}
        aria-label={label}
        title={label}
        className={`relative grid size-12 place-items-center transition-colors hover:text-fg ${
          current ? 'text-fg' : 'text-subtle'
        }`}
      >
        {current && (
          <span className="absolute top-2 bottom-2 left-0 w-0.5 bg-accent" aria-hidden="true" />
        )}
        <Icon className="size-5" strokeWidth={1.7} />
      </button>
    );
  };

  return (
    <nav
      aria-label={t('workspace.activity.label')}
      className="flex w-12 shrink-0 flex-col items-center border-r border-line bg-chrome"
    >
      {MAIN.map(item)}
      <span className="flex-1" />
      {/* With the layout controls collapsed out of the top bar, they live above the gear. */}
      {layoutInTopBar ? (
        item('settings')
      ) : (
        <LayoutFlyoutGear
          current={isCurrent('settings')}
          onOpenSettings={() => selectActivity('settings')}
        />
      )}
    </nav>
  );
}

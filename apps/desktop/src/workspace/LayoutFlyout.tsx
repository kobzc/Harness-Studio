import { Check, PanelTop, Settings } from 'lucide-react';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useT } from '../i18n';
import { useUiStore } from '../store/ui';
import { useLayoutToggles } from './LayoutControls';

/** Hover open/close delays: long enough to cross the gap between the gear and the flyout. */
export const FLYOUT_OPEN_DELAY_MS = 120;
export const FLYOUT_CLOSE_DELAY_MS = 260;

type OpenState = 'closed' | 'hover' | 'pinned';

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
}

const ITEM =
  'flex h-7 w-full items-center gap-2 rounded px-2 text-left text-xs text-fg outline-none transition-colors hover:bg-hover focus-visible:bg-hover';

function MenuItem({
  role,
  checked,
  onSelect,
  children,
}: {
  role: 'menuitem' | 'menuitemcheckbox';
  checked?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  if (role === 'menuitem') {
    return (
      <button type="button" role="menuitem" tabIndex={-1} onClick={onSelect} className={ITEM}>
        {children}
      </button>
    );
  }
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked === true}
      tabIndex={-1}
      onClick={onSelect}
      className={ITEM}
    >
      {children}
      <Check
        className={`ml-auto size-3.5 shrink-0 text-accent ${checked ? '' : 'invisible'}`}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * The Activity Bar gear while the layout controls are collapsed out of the top bar (DESIGN.md).
 * A compact menu above the gear holds the left/bottom/right panel toggles, the "show in the top
 * bar" preference and the way to Settings. It opens on hover (transient), on click (pinned) and
 * from the keyboard (Enter, Space or ArrowUp focus the first item); Escape returns to the gear.
 */
export function LayoutFlyoutGear({
  current,
  onOpenSettings,
}: {
  /** The Settings tab is the active tab (draws the Activity Bar indicator). */
  current: boolean;
  onOpenSettings: () => void;
}) {
  const { t } = useT();
  const toggles = useLayoutToggles();
  const inTopBar = useUiStore((s) => s.layoutControlsInTopBar);
  const setInTopBar = useUiStore((s) => s.setLayoutControlsInTopBar);
  const [open, setOpen] = useState<OpenState>('closed');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusFirst = useRef(false);
  const menuId = useId();
  const label = t('workspace.activity.settings');

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (open !== 'closed' && focusFirst.current) {
      focusFirst.current = false;
      menuItems(menuRef.current)[0]?.focus();
    }
  }, [open]);

  // A pinned flyout closes on a pointer press anywhere else.
  useEffect(() => {
    if (open !== 'pinned') {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen('closed');
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const close = (refocus: boolean) => {
    clearTimer();
    setOpen('closed');
    if (refocus) {
      gearRef.current?.focus();
    }
  };

  const onPointerEnter = () => {
    clearTimer();
    if (open === 'closed') {
      timer.current = setTimeout(() => setOpen('hover'), FLYOUT_OPEN_DELAY_MS);
    }
  };
  const onPointerLeave = () => {
    clearTimer();
    if (open === 'hover') {
      timer.current = setTimeout(() => setOpen('closed'), FLYOUT_CLOSE_DELAY_MS);
    }
  };

  const onGearClick = (event: MouseEvent<HTMLButtonElement>) => {
    clearTimer();
    // A keyboard activation (detail 0) moves focus into the menu.
    focusFirst.current = event.detail === 0;
    setOpen((state) => (state === 'pinned' ? 'closed' : 'pinned'));
  };

  const onGearKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      clearTimer();
      focusFirst.current = true;
      setOpen('pinned');
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = menuItems(menuRef.current);
    const index = list.indexOf(document.activeElement as HTMLElement);
    const move = (next: number) => {
      event.preventDefault();
      list[(next + list.length) % list.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        move(index + 1);
        break;
      case 'ArrowUp':
        move(index - 1);
        break;
      case 'Home':
        move(0);
        break;
      case 'End':
        move(list.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
    }
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (open !== 'closed' && !wrapperRef.current?.contains(event.relatedTarget as Node | null)) {
      if (event.relatedTarget !== null) {
        setOpen('closed');
      }
    }
  };

  const select = (action: () => void, keepOpen = true) => {
    action();
    if (!keepOpen) {
      close(false);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover-intent area spanning the gear and its menu; the gear button and the menu carry the keyboard interaction
    <div
      ref={wrapperRef}
      className="relative"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onBlur={onBlur}
    >
      <button
        ref={gearRef}
        type="button"
        onClick={onGearClick}
        onKeyDown={onGearKeyDown}
        aria-haspopup="menu"
        aria-expanded={open !== 'closed'}
        aria-controls={open !== 'closed' ? menuId : undefined}
        aria-label={label}
        // No tooltip over the open menu: it would cover the panel it describes.
        title={open === 'closed' ? t('workspace.layoutFlyout.title') : undefined}
        className={`relative grid size-12 place-items-center transition-colors hover:text-fg ${
          current || open !== 'closed' ? 'text-fg' : 'text-subtle'
        }`}
      >
        {current && (
          <span className="absolute top-2 bottom-2 left-0 w-0.5 bg-accent" aria-hidden="true" />
        )}
        <Settings className="size-5" strokeWidth={1.7} aria-hidden="true" />
      </button>
      {open !== 'closed' && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('workspace.layoutFlyout.label')}
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          data-testid="layout-flyout"
          className="hs-flyout absolute bottom-[calc(100%+2px)] left-1.5 z-50 w-72 rounded-md border border-line-strong bg-surface p-1 shadow-lg"
        >
          <p className="px-2 pt-1 pb-1.5 font-head text-[11px] font-semibold tracking-wide text-muted uppercase">
            {t('workspace.layout.label')}
          </p>
          {toggles.map(({ id, label: toggleLabel, pressed, icon: Icon, toggle }) => (
            <MenuItem
              key={id}
              role="menuitemcheckbox"
              checked={pressed}
              onSelect={() => select(toggle)}
            >
              <Icon className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">{toggleLabel}</span>
            </MenuItem>
          ))}
          <hr className="my-1 border-line" />
          <MenuItem
            role="menuitemcheckbox"
            checked={inTopBar}
            onSelect={() => select(() => setInTopBar(!inTopBar), false)}
          >
            <PanelTop className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="truncate">{t('workspace.layoutFlyout.showInTopBar')}</span>
          </MenuItem>
          <hr className="my-1 border-line" />
          <MenuItem role="menuitem" onSelect={() => select(onOpenSettings, false)}>
            <Settings className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="truncate">{t('workspace.layoutFlyout.openSettings')}</span>
          </MenuItem>
        </div>
      )}
    </div>
  );
}

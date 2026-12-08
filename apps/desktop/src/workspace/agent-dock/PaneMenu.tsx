import { ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../i18n';

export interface PaneMenuProps {
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  /** Only session panes can be closed; the Dispatcher pane returns to the tabs from the dock header. */
  onClose?: () => void;
}

const ITEM =
  'flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:cursor-not-allowed disabled:text-subtle disabled:hover:bg-transparent';

/** "More pane actions": move up/down (keyboard path for reordering) and close the pane. */
export function PaneMenu({ canMoveUp, canMoveDown, onMoveUp, onMoveDown, onClose }: PaneMenuProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) {
      trigger.current?.focus();
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    const items = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
        []),
    ];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    items[(next + items.length) % items.length]?.focus();
  };

  const run = (action: () => void) => () => {
    action();
    close(false);
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t('workspace.dock.pane.menu')}
        title={t('workspace.dock.pane.menu')}
        onClick={() => setOpen((value) => !value)}
        className="grid size-6 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-fg"
      >
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={t('workspace.dock.pane.menu')}
          onKeyDown={onMenuKeyDown}
          className="absolute top-full right-0 z-30 mt-1 w-56 rounded-lg border border-line-strong bg-surface-2 p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            disabled={!canMoveUp}
            onClick={run(onMoveUp)}
            className={ITEM}
          >
            {t('workspace.dock.pane.moveUp')}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canMoveDown}
            onClick={run(onMoveDown)}
            className={ITEM}
          >
            {t('workspace.dock.pane.moveDown')}
          </button>
          {onClose && (
            <>
              <hr className="my-1 border-line" />
              <button type="button" role="menuitem" onClick={run(onClose)} className={ITEM}>
                {t('workspace.dock.pane.close')}
              </button>
              <p className="px-2 pt-0.5 pb-1 text-[11px] text-muted">
                {t('workspace.dock.pane.closeNote')}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

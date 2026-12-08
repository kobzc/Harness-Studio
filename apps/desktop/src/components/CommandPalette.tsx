import { Command } from 'cmdk';
import { PanelLeft, Search, Settings } from 'lucide-react';
import { useEffect } from 'react';
import { translate } from '../lib/i18n';
import { useUiStore, VIEW_IDS } from '../store/ui';

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const locale = useUiStore((s) => s.locale);

  const t = (key: string) => translate(locale, key);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(!useUiStore.getState().commandPaletteOpen);
      } else if (event.key === 'Escape' && useUiStore.getState().commandPaletteOpen) {
        event.preventDefault();
        setOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setOpen]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ground/75 px-4 pt-24 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.title')}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-line-strong/80 bg-panel shadow-2xl"
      >
        <Command label={t('palette.title')} className="flex flex-col">
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search className="h-4 w-4 text-muted" />
            <Command.Input
              autoFocus
              placeholder={t('palette.placeholder')}
              className="h-11 w-full bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
            />
          </div>

          <Command.List className="max-h-72 overflow-y-auto p-2 text-sm">
            <Command.Empty className="py-6 text-center text-xs text-muted">
              {t('palette.empty')}
            </Command.Empty>

            <Command.Group
              heading={t('palette.groupNavigation')}
              className="mb-2 text-[11px] font-medium text-muted"
            >
              {VIEW_IDS.map((viewId) => {
                const label = t(`nav.${viewId}`);
                return (
                  <Command.Item
                    key={viewId}
                    value={`${label} ${viewId}`}
                    onSelect={() => {
                      setActiveView(viewId);
                      setOpen(false);
                    }}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-fg aria-selected:bg-accent/20 aria-selected:text-accent"
                  >
                    <span>{label}</span>
                    <span className="font-code text-[11px] text-subtle">{viewId}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group
              heading={t('palette.groupActions')}
              className="text-[11px] font-medium text-muted"
            >
              <Command.Item
                value={t('palette.openSettings')}
                onSelect={() => {
                  setOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-fg aria-selected:bg-accent/20 aria-selected:text-accent"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{t('palette.openSettings')}</span>
              </Command.Item>
              <Command.Item
                value={t('palette.toggleSidebar')}
                onSelect={() => {
                  toggleSidebar();
                  setOpen(false);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-fg aria-selected:bg-accent/20 aria-selected:text-accent"
              >
                <PanelLeft className="h-3.5 w-3.5" />
                <span>{t('palette.toggleSidebar')}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </div>
    </div>
  );
}

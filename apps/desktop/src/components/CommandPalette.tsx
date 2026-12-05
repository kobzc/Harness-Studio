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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 px-4 pt-24 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.title')}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl"
      >
        <Command label={t('palette.title')} className="flex flex-col">
          <div className="flex items-center gap-2 border-b border-slate-800 px-3">
            <Search className="h-4 w-4 text-slate-400" />
            <Command.Input
              autoFocus
              placeholder={t('palette.placeholder')}
              className="h-11 w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          <Command.List className="max-h-72 overflow-y-auto p-2 text-sm">
            <Command.Empty className="py-6 text-center text-xs text-slate-400">
              {t('palette.empty')}
            </Command.Empty>

            <Command.Group
              heading={t('palette.groupNavigation')}
              className="mb-2 text-[11px] font-medium text-slate-400"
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
                    className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-slate-200 aria-selected:bg-indigo-500/20 aria-selected:text-indigo-200"
                  >
                    <span>{label}</span>
                    <span className="font-mono text-[11px] text-slate-500">{viewId}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group
              heading={t('palette.groupActions')}
              className="text-[11px] font-medium text-slate-400"
            >
              <Command.Item
                value={t('palette.openSettings')}
                onSelect={() => {
                  setOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-slate-200 aria-selected:bg-indigo-500/20 aria-selected:text-indigo-200"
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
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-slate-200 aria-selected:bg-indigo-500/20 aria-selected:text-indigo-200"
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

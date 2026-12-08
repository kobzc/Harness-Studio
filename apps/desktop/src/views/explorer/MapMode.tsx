import type { FileChange } from '@hs/protocol';
import { ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FileEntry } from '../../lib/fs';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { getStatusBadgeMeta } from './ChangesMode';
import { type FileRole, groupByRole } from './groupByRole';

export interface MapModeProps {
  files: readonly FileEntry[];
  changesByPath: ReadonlyMap<string, FileChange>;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  loading?: boolean;
}

export function MapMode({
  files,
  changesByPath,
  selectedPath,
  onSelectFile,
  loading = false,
}: MapModeProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const [collapsedRoles, setCollapsedRoles] = useState<Partial<Record<FileRole, boolean>>>({});

  const groups = useMemo(() => {
    const onlyFiles = files.filter((entry) => !entry.isDir);
    return groupByRole(onlyFiles);
  }, [files]);

  const toggleRole = (role: FileRole) => {
    setCollapsedRoles((prev) => ({ ...prev, [role]: !prev[role] }));
  };

  if (loading) {
    return <div className="p-4 text-xs text-muted">{t('explorer.loadingFiles')}</div>;
  }

  if (groups.length === 0) {
    return <div className="p-4 text-xs text-muted">{t('explorer.noFiles')}</div>;
  }

  return (
    <div data-testid="map-mode" className="divide-y divide-line/70">
      {groups.map(({ role, items }) => {
        const isCollapsed = Boolean(collapsedRoles[role]);
        const changedCount = items.reduce(
          (count, item) => count + (changesByPath.has(item.path) ? 1 : 0),
          0,
        );

        return (
          <section key={role} data-testid={`map-role-${role}`}>
            <button
              type="button"
              onClick={() => toggleRole(role)}
              aria-expanded={!isCollapsed}
              className="flex w-full items-center justify-between bg-panel/50 px-3 py-2 text-left text-xs font-medium text-fg hover:bg-hover"
            >
              <span className="flex items-center gap-1.5">
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-subtle" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-subtle" aria-hidden="true" />
                )}
                <span>{t(`explorer.role.${role}`)}</span>
              </span>
              <span className="flex items-center gap-1.5 font-code text-[11px]">
                {changedCount > 0 && (
                  <span className="rounded bg-warn-soft px-1.5 py-0.5 text-[10px] text-fg">
                    {changedCount}
                  </span>
                )}
                <span className="text-subtle">{items.length}</span>
              </span>
            </button>

            {!isCollapsed && (
              <div className="py-1">
                {items.map((item) => {
                  const change = changesByPath.get(item.path);
                  const badgeMeta = change ? getStatusBadgeMeta(change.kind) : null;
                  const isSelected = selectedPath === item.path;

                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => onSelectFile(item.path)}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-1.5 text-left text-xs transition ${
                        isSelected ? 'bg-accent-soft text-fg' : 'text-fg hover:bg-hover'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden="true" />
                        <span className="truncate font-code text-[11px]" title={item.path}>
                          {item.path}
                        </span>
                      </span>
                      {badgeMeta && (
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded font-code text-[10px] font-semibold ring-1 ${badgeMeta.className}`}
                        >
                          {badgeMeta.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

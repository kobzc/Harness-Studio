import type { FileChange, FileChangeKind, ProviderId } from '@hs/protocol';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';

export interface ChangesModeProps {
  changes: readonly FileChange[];
  selectedPath: string | null;
  onSelect: (change: FileChange) => void;
  loading?: boolean;
}

const STATUS_META: Record<FileChangeKind, { badge: string; className: string }> = {
  modified: {
    badge: 'M',
    className: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  },
  added: {
    badge: 'A',
    className: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  },
  deleted: {
    badge: 'D',
    className: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
  },
  renamed: {
    badge: 'R',
    className: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
  },
  untracked: {
    badge: '?',
    className: 'bg-violet-500/15 text-violet-300 ring-violet-500/30',
  },
  conflicted: {
    badge: 'C',
    className: 'bg-rose-600/20 text-rose-200 ring-rose-500/50',
  },
};

const AGENT_LABELS: Record<ProviderId, string> = {
  codex: 'Codex',
  antigravity: 'Antigravity',
  claude: 'Claude',
};

export function getStatusBadgeMeta(kind: FileChangeKind): { badge: string; className: string } {
  return STATUS_META[kind];
}

export function ChangesMode({
  changes,
  selectedPath,
  onSelect,
  loading = false,
}: ChangesModeProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  if (loading) {
    return <div className="p-4 text-xs text-slate-400">{t('explorer.loadingChanges')}</div>;
  }

  if (changes.length === 0) {
    return (
      <div className="p-4 text-xs text-slate-400" data-testid="changes-empty">
        {t('explorer.noChanges')}
      </div>
    );
  }

  return (
    <div data-testid="changes-mode" className="divide-y divide-slate-800/60">
      {changes.map((change) => {
        const meta = STATUS_META[change.kind];
        const isSelected = selectedPath === change.path;
        const isBinary = change.added === null && change.removed === null;
        const agentLabel = change.lastAgent ? AGENT_LABELS[change.lastAgent] : '—';

        return (
          <button
            key={change.path}
            type="button"
            data-testid={`change-item-${change.path}`}
            onClick={() => onSelect(change)}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
              isSelected
                ? 'bg-indigo-500/15 text-indigo-100'
                : 'text-slate-200 hover:bg-slate-900/80'
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                data-testid={`status-badge-${change.kind}`}
                data-status={change.kind}
                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold ring-1 ${meta.className}`}
                title={change.kind}
              >
                {meta.badge}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs">{change.path}</div>
                {change.kind === 'renamed' && change.origPath && (
                  <div className="truncate font-mono text-[10px] text-slate-500">
                    {change.origPath} → {change.path}
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span
                data-testid="agent-badge"
                className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                title={t('explorer.agentBadgeTooltip')}
              >
                {agentLabel}
              </span>

              {isBinary ? (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  bin
                </span>
              ) : (
                <span className="flex items-center gap-1 font-mono text-[11px]">
                  <span className="text-emerald-400">+{change.added ?? 0}</span>
                  <span className="text-rose-400">-{change.removed ?? 0}</span>
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

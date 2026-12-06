import type { SpecEvidenceStatus, SpecItemStatus } from '@hs/protocol';
import { AlertTriangle, CheckCircle2, Circle, Clock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';

export interface SpecStatusListProps {
  items: SpecItemStatus[];
  isLoading?: boolean;
  error?: string | null;
  selectedSpecRef?: string | null;
  onSelectSpecRef?: (specId: string) => void;
}

type SpecFilter = 'all' | SpecEvidenceStatus;

function statusBadgeClasses(status: SpecEvidenceStatus): string {
  switch (status) {
    case 'done_verified':
      return 'border-emerald-700/60 bg-emerald-950/60 text-emerald-300';
    case 'done_unverified':
      return 'border-amber-600/70 bg-amber-950/60 text-amber-300';
    case 'verified_stale':
      return 'border-orange-600/70 bg-orange-950/60 text-orange-300';
    case 'pending':
      return 'border-slate-700 bg-slate-900 text-slate-400';
  }
}

function StatusIcon({ status }: { status: SpecEvidenceStatus }) {
  switch (status) {
    case 'done_verified':
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
    case 'done_unverified':
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />;
    case 'verified_stale':
      return <Clock className="h-3.5 w-3.5 shrink-0 text-orange-400" />;
    case 'pending':
      return <Circle className="h-3.5 w-3.5 shrink-0 text-slate-500" />;
  }
}

export function SpecStatusList({
  items,
  isLoading = false,
  error = null,
  selectedSpecRef = null,
  onSelectSpecRef,
}: SpecStatusListProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);
  const [filter, setFilter] = useState<SpecFilter>('all');

  const counts = useMemo(() => {
    const result = {
      all: items.length,
      done_verified: 0,
      done_unverified: 0,
      verified_stale: 0,
      pending: 0,
    };
    for (const item of items) {
      result[item.status] += 1;
    }
    return result;
  }, [items]);

  const filteredItems = useMemo(
    () => (filter === 'all' ? items : items.filter((item) => item.status === filter)),
    [items, filter],
  );

  const filterButtons: Array<{ id: SpecFilter; label: string; count: number }> = [
    { id: 'all', label: t('tasks.specFilter.all'), count: counts.all },
    { id: 'done_verified', label: t('tasks.spec.done_verified'), count: counts.done_verified },
    {
      id: 'done_unverified',
      label: t('tasks.spec.done_unverified'),
      count: counts.done_unverified,
    },
    { id: 'verified_stale', label: t('tasks.spec.verified_stale'), count: counts.verified_stale },
    { id: 'pending', label: t('tasks.spec.pending'), count: counts.pending },
  ];

  return (
    <section
      data-testid="spec-status-list"
      className="rounded-lg border border-slate-800 bg-slate-900/60 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-100">{t('tasks.specTitle')}</h2>
        <span className="text-xs text-slate-400">{items.length}</span>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {filterButtons.map((btn) => {
          const active = filter === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`rounded-md border px-2 py-0.5 text-xs transition ${
                active
                  ? 'border-indigo-500/70 bg-indigo-950/60 text-indigo-200'
                  : 'border-slate-800 bg-slate-950/50 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {btn.label} ({btn.count})
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <p className="text-xs text-slate-400">{t('tasks.loading')}</p>
      ) : error ? (
        <p className="text-xs text-rose-400">{error}</p>
      ) : filteredItems.length === 0 ? (
        <p className="text-xs text-slate-400">{t('tasks.specEmpty')}</p>
      ) : (
        <ul className="space-y-2">
          {filteredItems.map((item) => {
            const isSelected = selectedSpecRef === item.id;
            const badgeText = t(`tasks.spec.${item.status}`);
            return (
              <li
                key={`${item.file}:${item.line}:${item.id}`}
                data-testid={`spec-item-${item.id}`}
                className={`rounded-md border p-2.5 text-xs transition ${
                  isSelected
                    ? 'border-indigo-500/70 bg-indigo-950/30'
                    : 'border-slate-800 bg-slate-950/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <StatusIcon status={item.status} />
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onSelectSpecRef ? (
                          <button
                            type="button"
                            onClick={() => onSelectSpecRef(item.id)}
                            className="font-mono font-semibold text-indigo-300 hover:underline"
                          >
                            {item.id}
                          </button>
                        ) : (
                          <span className="font-mono font-semibold text-slate-200">{item.id}</span>
                        )}
                        <span className="font-mono text-[11px] text-slate-500">
                          {item.file}:{item.line}
                        </span>
                      </div>
                      <p className="text-slate-200">{item.text}</p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium ${statusBadgeClasses(item.status)}`}
                  >
                    {badgeText}
                  </span>
                </div>

                {item.evidence ? (
                  <div className="mt-1.5 flex flex-wrap gap-2 pl-5 font-mono text-[11px] text-slate-400">
                    <span>SHA: {item.evidence.headSha.slice(0, 7)}</span>
                    <span>run: {item.evidence.runId}</span>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

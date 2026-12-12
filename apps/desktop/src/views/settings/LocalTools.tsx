import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Package, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { isNavigableViewId, navigateToView } from '../../workspace/navigation';
import { AnswerCard } from '../dispatcher/AnswerCard';
import { runButton } from '../runs/RunDetails';
import { Agenda } from './Schedule';

type Entry = { kind: 'agent' | 'skill' | 'plugin' | 'extension'; title: string; value: string };
export function parseCatalog(text: string): Entry[] {
  if (text.length > 50000) throw Error();
  const list = JSON.parse(text);
  if (
    !Array.isArray(list) ||
    !list.length ||
    list.length > 40 ||
    list.some(
      (row) =>
        !row ||
        typeof row !== 'object' ||
        !['agent', 'skill', 'extension', 'plugin'].includes(row.kind) ||
        typeof row.title !== 'string' ||
        !row.title.trim() ||
        row.title.length > 80 ||
        typeof row.value !== 'string' ||
        !row.value.trim() ||
        row.value.length > 3000 ||
        Object.keys(row).length !== 3 ||
        (row.kind === 'extension' && !isNavigableViewId(row.value)),
    )
  )
    throw Error();
  return list;
}
function catalog(key: string) {
  try {
    return parseCatalog(localStorage.getItem(key) ?? '');
  } catch {
    return [];
  }
}
function Market({ projectId }: { projectId: string }) {
  const { t, locale } = useT();
  const client = useQueryClient();
  const key = `hs.market.${projectId}`;
  const [saved, save] = useState(() => catalog(key));
  const [extra, change] = useState<Entry[]>([]);
  const [invalid, error] = useState(false);
  const builtins: Entry[] = [
    { kind: 'agent', title: t('routing.studio.role.review'), value: t('tools.review') },
    { kind: 'skill', title: t('sdd.start'), value: t('tools.spec') },
    { kind: 'plugin', title: t('zero.agents'), value: t('zero.agents') },
    { kind: 'extension', title: t('studio.profiles'), value: 'routing' },
  ];
  const id = (item: Entry) => JSON.stringify([item.kind, item.title, item.value]);
  const items = [
    ...new Map([...builtins, ...saved, ...extra].map((row) => [id(row), row])).values(),
  ];
  const run = useMutation({
    mutationFn: async (entry: Entry) => {
      if (entry.kind === 'extension' && isNavigableViewId(entry.value)) {
        navigateToView(entry.value);
        return;
      }
      if (entry.kind === 'plugin')
        return coreCall('chat.ask', { projectId, text: entry.value, locale });
      await coreCall('drafts.import', { projectId, text: entry.value });
      await client.invalidateQueries({ queryKey: ['drafts', projectId] });
    },
  });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{t('tools.marketHint')}</p>
      <label className="block text-xs">
        {t('tools.import')}
        <input
          className="ml-2 max-w-full"
          type="file"
          accept=".json"
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            try {
              if (file.size > 50000) throw Error();
              change(parseCatalog(await file.text()));
              error(false);
            } catch {
              error(true);
              change([]);
            }
          }}
        />
      </label>
      {(invalid || run.error) && (
        <p role="alert" className="text-crit">
          {t('tools.marketError')}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => {
          const enabled = saved.some((row) => id(row) === id(item));
          return (
            <article
              className="space-y-2 rounded-xl border border-line bg-surface p-3"
              key={id(item)}
            >
              <p className="text-xs text-accent">{t(`tools.${item.kind}`)}</p>
              <details>
                <summary className="cursor-pointer break-words text-sm font-semibold">
                  {item.title}
                </summary>
                <p className="my-2 whitespace-pre-wrap break-words text-xs text-muted">
                  {item.value}
                </p>
              </details>
              <div className="flex gap-2">
                {enabled && (
                  <button
                    type="button"
                    className={runButton}
                    disabled={run.isPending}
                    onClick={() => run.mutate(item)}
                  >
                    {t('tools.use')}
                  </button>
                )}
                <button
                  type="button"
                  className={runButton}
                  onClick={() => {
                    const next = enabled
                      ? saved.filter((row) => id(row) !== id(item))
                      : [...saved, item];
                    try {
                      const serialized = JSON.stringify(next);
                      if (next.length) parseCatalog(serialized);
                      localStorage.setItem(key, serialized);
                      save(next);
                      error(false);
                    } catch {
                      error(true);
                    }
                  }}
                >
                  {t(enabled ? 'tools.remove' : 'tools.enable')}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {run.data && <AnswerCard answer={run.data} disabled />}
      {run.isSuccess && run.variables && ['skill', 'agent'].includes(run.variables.kind) && (
        <p role="status">{t('tools.inbox')}</p>
      )}
    </div>
  );
}
function Mobile({ projectId }: { projectId: string }) {
  const { t } = useT();
  const start = useMutation({
    mutationFn: () => coreCall('companion.start', { projectId }),
    gcTime: 0,
  });
  const stop = useMutation({
    mutationFn: () => coreCall('companion.stop', {}),
    onSuccess: () => start.reset(),
  });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{t('tools.mobileHint')}</p>
      <div className="flex flex-wrap gap-2">
        <button
          className={runButton}
          type="button"
          disabled={start.isPending || stop.isPending}
          onClick={() => start.mutate()}
        >
          {t('tools.start')}
        </button>
        <button
          className={runButton}
          type="button"
          disabled={start.isPending || stop.isPending}
          onClick={() => stop.mutate()}
        >
          {t('tools.stop')}
        </button>
      </div>
      {start.data && (
        <details>
          <summary className="cursor-pointer">
            {start.data.url} · {new Date(start.data.expiresAt).toLocaleTimeString()}
          </summary>
          <code className="select-all break-all">{start.data.token}</code>
        </details>
      )}
      {(start.error || stop.error) && (
        <p role="alert" className="text-crit">
          {t('tools.mobileError')}
        </p>
      )}
    </div>
  );
}
export function LocalTools({ projectId }: { projectId: string }) {
  const { t } = useT();
  return (
    <div className="grid gap-2">
      {(['market', 'schedule', 'mobile'] as const).map((item) => {
        const Icon = { market: Package, schedule: CalendarClock, mobile: Smartphone }[item];
        const Panel = { market: Market, schedule: Agenda, mobile: Mobile }[item];
        return (
          <details
            key={item}
            className="space-y-3 rounded-xl border border-line bg-panel p-4 text-sm"
          >
            <summary className="cursor-pointer font-head font-semibold">
              <Icon size={17} className="mr-2 inline text-accent" />
              {t(`tools.${item}`)}
            </summary>
            <Panel projectId={projectId} />
          </details>
        );
      })}
    </div>
  );
}

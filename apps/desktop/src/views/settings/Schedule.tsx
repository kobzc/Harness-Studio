import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runButton } from '../runs/RunDetails';

type Job = {
  id: string;
  at: number;
  kind: 'task' | 'draft';
  text: string;
  state: 'waiting' | 'started' | 'failed' | 'done';
};
const event = 'hs-schedule';
const key = (projectId: string) => `hs.schedule.${projectId}`;
function read(projectId: string): Job[] {
  try {
    const list = JSON.parse(localStorage.getItem(key(projectId)) ?? '[]');
    return Array.isArray(list)
      ? list.filter(
          (row) =>
            row &&
            typeof row.id === 'string' &&
            typeof row.text === 'string' &&
            Number.isFinite(row.at) &&
            ['task', 'draft'].includes(row.kind) &&
            ['waiting', 'started', 'failed', 'done'].includes(row.state),
        )
      : [];
  } catch {
    return [];
  }
}
function save(projectId: string, jobs: Job[]) {
  localStorage.setItem(key(projectId), JSON.stringify(jobs));
  window.dispatchEvent(new Event(event));
}
export async function tick(projectId: string, now: number) {
  const update = (id: string, state: Job['state']) =>
    save(
      projectId,
      read(projectId).map((job) => (job.id === id ? { ...job, state } : job)),
    );
  const current = read(projectId).find((job) => job.state === 'waiting' && job.at <= now);
  if (!current || useUiStore.getState().activeProjectId !== projectId) return;
  update(current.id, 'started');
  try {
    if (current.kind === 'task') await coreCall('tasks.create', { projectId, title: current.text });
    else await coreCall('drafts.import', { projectId, text: current.text });
    update(current.id, 'done');
    return current;
  } catch {
    update(current.id, 'failed');
    return { ...current, state: 'failed' as const };
  }
}
export function Scheduler() {
  const project = useUiStore((s) => s.activeProjectId);
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const [notice, set] = useState<Job>();
  const client = useQueryClient();
  const { t } = useT();
  useEffect(() => {
    if (!project || !ready) return;
    let active = true;
    const run = () =>
      void tick(project, Date.now()).then((job) => {
        if (!job || !active) return;
        set(job);
        void client.invalidateQueries({
          queryKey: [job.kind === 'task' ? 'tasks' : 'drafts', project],
        });
      });
    run();
    const timer = setInterval(run, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [project, client, ready]);
  return notice ? (
    <aside
      role="status"
      className="fixed bottom-10 right-4 z-40 max-w-sm space-x-2 rounded-xl border border-line-strong bg-panel p-4 shadow-lg"
    >
      <span className="hs-brand-mark">{'HS'}</span>
      <p className="my-2 break-words">
        {notice.text} · {t(notice.state === 'failed' ? 'tools.failed' : 'tools.done')}
      </p>
      <button className={runButton} type="button" onClick={() => set(undefined)}>
        {t('workspace.window.close')}
      </button>
    </aside>
  ) : null;
}
export function Agenda({ projectId }: { projectId: string }) {
  const [list, update] = useState(() => read(projectId));
  const { t, locale } = useT();
  useEffect(() => {
    const refresh = () => update(read(projectId));
    window.addEventListener(event, refresh);
    return () => window.removeEventListener(event, refresh);
  }, [projectId]);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{t('tools.scheduleHint')}</p>
      <form
        className="flex flex-wrap gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fields = new FormData(form);
          const at = new Date(String(fields.get('at'))).getTime();
          const text = String(fields.get('text')).trim();
          if (!text || !Number.isFinite(at)) return;
          save(projectId, [
            ...read(projectId),
            {
              id: crypto.randomUUID(),
              at,
              kind: fields.get('kind') === 'task' ? 'task' : 'draft',
              text,
              state: 'waiting',
            },
          ]);
          form.reset();
        }}
      >
        <input
          aria-label={t('tools.text')}
          placeholder={t('tools.text')}
          className="w-full rounded border border-line bg-ground p-2"
          name="text"
          required
          maxLength={500}
        />
        <select className={runButton} name="kind" aria-label={t('tools.schedule')}>
          <option value="task">{t('tools.task')}</option>
          <option value="draft">{t('tools.draft')}</option>
        </select>
        <input
          className={runButton}
          type="datetime-local"
          name="at"
          required
          aria-label={t('tools.when')}
        />
        <button type="submit" className={runButton}>
          {t('tools.add')}
        </button>
      </form>
      {list.map((job) => (
        <div
          key={job.id}
          className="flex flex-wrap items-center gap-2 rounded-lg bg-surface p-3 text-xs"
        >
          <span className="mr-auto break-words">
            {job.text} · {t(`tools.${job.state}`)}
          </span>
          <time>{new Date(job.at).toLocaleString(locale)}</time>
          <button
            type="button"
            className={runButton}
            onClick={() =>
              save(
                projectId,
                read(projectId).filter((row) => row.id !== job.id),
              )
            }
          >
            {t('tools.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}

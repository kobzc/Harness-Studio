import {
  type SpecItemStatus,
  TASK_CLASSES,
  type Task,
  type TaskClass,
  type VerifyResult,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Play, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { coreCall, subscribeCoreNotification } from '../../lib/core';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { ReportView } from './ReportView';
import { SpecStatusList } from './SpecStatusList';
import { TaskDetail, VerifyProgressPanel, type VerifyProgressStep } from './TaskDetail';

function TasksWorkspace({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const locale = useUiStore((s) => s.locale);
  const coreStatus = useUiStore((s) => s.coreStatus);
  const t = (key: string) => translate(locale, key);

  const isCoreReady = coreStatus.state === 'ready';

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [specRef, setSpecRef] = useState('');
  const [taskClass, setTaskClass] = useState<'' | TaskClass>('');
  const [verifySteps, setVerifySteps] = useState<VerifyProgressStep[]>([]);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const tasksQuery = useQuery<Task[]>({
    queryKey: ['tasks', projectId],
    queryFn: () => coreCall('tasks.list', { projectId }),
    enabled: isCoreReady,
  });

  const specStatusQuery = useQuery<SpecItemStatus[]>({
    queryKey: ['spec-status', projectId],
    queryFn: () => coreCall('spec.status', { projectId }),
    enabled: isCoreReady,
  });

  // Subscribe to real-time `verify.progress` notifications for the active project.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void subscribeCoreNotification((notification) => {
      if (!active || notification.method !== 'verify.progress') {
        return;
      }
      if (notification.params.projectId !== projectId) {
        return;
      }
      const { stepId, status } = notification.params;
      setVerifySteps((prev) => {
        const idx = prev.findIndex((s) => s.stepId === stepId);
        if (idx === -1) {
          return [...prev, { stepId, status }];
        }
        const next = [...prev];
        next[idx] = { stepId, status };
        return next;
      });
    }).then((fn) => {
      if (!active) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [projectId]);

  const createTaskMutation = useMutation({
    mutationFn: async () =>
      coreCall('tasks.create', {
        projectId,
        title: title.trim(),
        ...(specRef.trim().length > 0 ? { specRef: specRef.trim() } : {}),
        ...(taskClass !== '' ? { class: taskClass } : {}),
      }),
    onSuccess: (created) => {
      setTitle('');
      setSpecRef('');
      setTaskClass('');
      setSelectedTaskId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async (taskId?: string) => {
      setVerifySteps([]);
      setVerifyResult(null);
      setVerifyError(null);
      return coreCall('verify.run', {
        projectId,
        ...(taskId ? { taskId } : {}),
      });
    },
    onSuccess: (result) => {
      setVerifyResult(result);
      setVerifySteps(result.steps.map((s) => ({ stepId: s.id, status: s.status })));
      void queryClient.invalidateQueries({ queryKey: ['spec-status', projectId] });
    },
    onError: (err) => {
      setVerifyError(err instanceof Error ? err.message : String(err));
      void queryClient.invalidateQueries({ queryKey: ['spec-status', projectId] });
    },
  });

  const tasks = tasksQuery.data ?? [];
  const specItems = specStatusQuery.data ?? [];
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;

  const handleCreateSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim().length === 0 || createTaskMutation.isPending) {
      return;
    }
    createTaskMutation.mutate();
  };

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">{t('nav.tasks')}</h1>
          <p className="text-sm text-slate-400">{t('view.tasks.description')}</p>
        </div>

        {!selectedTask ? (
          <button
            type="button"
            onClick={() => verifyMutation.mutate(undefined)}
            disabled={verifyMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
          >
            {verifyMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {verifyMutation.isPending ? t('tasks.verifying') : t('tasks.verifyRun')}
          </button>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          {/* New Task form */}
          <form
            onSubmit={handleCreateSubmit}
            className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4"
          >
            <h2 className="text-sm font-semibold text-slate-100">{t('tasks.createTitle')}</h2>

            <div className="space-y-1">
              <label htmlFor="task-title-input" className="text-xs font-medium text-slate-300">
                {t('tasks.titleLabel')}
              </label>
              <input
                id="task-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('tasks.titlePlaceholder')}
                className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="task-specref-select" className="text-xs font-medium text-slate-300">
                  {t('tasks.specRefLabel')}
                </label>
                <select
                  id="task-specref-select"
                  value={specRef}
                  onChange={(e) => setSpecRef(e.target.value)}
                  className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">{t('tasks.specRefNone')}</option>
                  {specItems.map((item) => (
                    <option key={`${item.file}:${item.line}:${item.id}`} value={item.id}>
                      {item.id} — {item.text}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="task-class-select" className="text-xs font-medium text-slate-300">
                  {t('tasks.classLabel')}
                </label>
                <select
                  id="task-class-select"
                  value={taskClass}
                  onChange={(e) => setTaskClass(e.target.value as '' | TaskClass)}
                  className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">{t('tasks.classNone')}</option>
                  {TASK_CLASSES.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {createTaskMutation.isError ? (
              <p className="text-xs text-rose-400">
                {createTaskMutation.error instanceof Error
                  ? createTaskMutation.error.message
                  : String(createTaskMutation.error)}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={title.trim().length === 0 || createTaskMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              {createTaskMutation.isPending ? t('tasks.creating') : t('tasks.createSubmit')}
            </button>
          </form>

          {/* Tasks list */}
          <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">{t('tasks.listTitle')}</h2>
              <span className="text-xs text-slate-400">{tasks.length}</span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedTaskId(null)}
              className={`w-full rounded-md border px-3 py-2 text-left text-xs transition ${
                selectedTaskId === null
                  ? 'border-indigo-500/70 bg-indigo-950/40 text-indigo-200'
                  : 'border-slate-800 bg-slate-950/50 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {t('tasks.projectScope')}
            </button>

            {tasksQuery.isLoading ? (
              <p className="text-xs text-slate-400">{t('tasks.loading')}</p>
            ) : tasks.length === 0 ? (
              <p className="text-xs text-slate-400">{t('tasks.emptyList')}</p>
            ) : (
              <ul className="space-y-1.5">
                {tasks.map((task) => {
                  const selected = selectedTaskId === task.id;
                  return (
                    <li key={task.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedTaskId(task.id)}
                        className={`w-full rounded-md border p-2.5 text-left transition ${
                          selected
                            ? 'border-indigo-500/80 bg-indigo-950/40'
                            : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-100">{task.title}</span>
                          {task.class ? (
                            <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                              {task.class}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 font-mono text-[11px] text-slate-500">
                          <span>{task.status}</span>
                          {task.specRef ? <span>{task.specRef}</span> : null}
                          <span>base:{task.baseSha.slice(0, 7)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Spec Status List */}
          <SpecStatusList
            items={specItems}
            isLoading={specStatusQuery.isLoading}
            error={
              specStatusQuery.isError
                ? specStatusQuery.error instanceof Error
                  ? specStatusQuery.error.message
                  : String(specStatusQuery.error)
                : null
            }
            selectedSpecRef={specRef || selectedTask?.specRef || null}
            onSelectSpecRef={(id) => setSpecRef(id)}
          />
        </div>

        <div className="space-y-4 lg:col-span-7">
          {selectedTask ? (
            <TaskDetail
              key={selectedTask.id}
              projectId={projectId}
              task={selectedTask}
              verifySteps={verifySteps}
              isVerifying={verifyMutation.isPending}
              verifyResult={verifyResult}
              verifyError={verifyError}
              onRunVerify={(taskId) => verifyMutation.mutate(taskId)}
            />
          ) : (
            <>
              <VerifyProgressPanel
                verifySteps={verifySteps}
                verifyResult={verifyResult}
                verifyError={verifyError}
              />
              <ReportView key={`${projectId}:project`} projectId={projectId} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function TasksView() {
  const locale = useUiStore((s) => s.locale);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const t = (key: string) => translate(locale, key);

  if (!activeProjectId) {
    return (
      <div className="space-y-3 p-6">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">{t('nav.tasks')}</h1>
        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
          {t('tasks.noActiveProject')}
        </div>
      </div>
    );
  }

  return <TasksWorkspace key={activeProjectId} projectId={activeProjectId} />;
}

export default TasksView;

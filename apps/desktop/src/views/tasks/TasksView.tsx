import {
  type SpecItemStatus,
  TASK_CLASSES,
  type Task,
  type TaskClass,
  type VerifyResult,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Play, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, subscribeCoreNotification } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ReportView } from './ReportView';
import { SpecBuilder } from './SpecBuilder';
import { SpecStatusList } from './SpecStatusList';
import { TaskDetail, VerifyProgressPanel, type VerifyProgressStep } from './TaskDetail';

function TasksWorkspace({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const coreStatus = useUiStore((s) => s.coreStatus);
  const { t } = useT();

  const isCoreReady = coreStatus.state === 'ready';

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [specRef, setSpecRef] = useState('');
  const [taskClass, setTaskClass] = useState<'' | TaskClass>('');
  const [verifySteps, setVerifySteps] = useState<VerifyProgressStep[]>([]);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyTaskId, setVerifyTaskId] = useState<string | null>(null);
  const pendingVerify = useRef<{ taskId?: string } | null>(null);
  const latestVerify = useQuery({
    queryKey: ['verify-latest', projectId, selectedTaskId],
    enabled: isCoreReady && selectedTaskId !== null,
    queryFn: () => coreCall('verify.latest', { projectId, taskId: selectedTaskId ?? '' }),
  });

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
      if (
        notification.params.projectId !== projectId ||
        !pendingVerify.current ||
        notification.params.taskId !== pendingVerify.current.taskId
      ) {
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
      pendingVerify.current = { taskId };
      setVerifyTaskId(taskId ?? null);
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
    onSettled: () => {
      pendingVerify.current = null;
      void queryClient.invalidateQueries({ queryKey: ['verify-latest', projectId] });
    },
  });

  const tasks = tasksQuery.data ?? [];
  const specItems = specStatusQuery.data ?? [];
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;

  const showingVerify = selectedTaskId === verifyTaskId;
  const visibleVerify =
    (showingVerify ? verifyResult : null) ??
    (showingVerify && verifyMutation.isPending ? null : (latestVerify.data ?? null));
  const visibleSteps =
    showingVerify && verifySteps.length > 0
      ? verifySteps
      : (visibleVerify?.steps.map((step) => ({ stepId: step.id, status: step.status })) ?? []);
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
          <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.tasks')}</h1>
          <p className="text-sm text-muted">{t('view.tasks.description')}</p>
        </div>

        {!selectedTask ? (
          <button
            type="button"
            onClick={() => verifyMutation.mutate(undefined)}
            disabled={verifyMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg hover:brightness-110 disabled:opacity-60"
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
      <SpecBuilder key={projectId} projectId={projectId} tasks={tasks} select={setSelectedTaskId} />

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          {/* New Task form */}
          <form
            onSubmit={handleCreateSubmit}
            className="space-y-3 rounded-lg border border-line bg-panel/60 p-4"
          >
            <h2 className="text-sm font-semibold text-fg">{t('tasks.createTitle')}</h2>

            <div className="space-y-1">
              <label htmlFor="task-title-input" className="text-xs font-medium text-fg">
                {t('tasks.titleLabel')}
              </label>
              <input
                id="task-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('tasks.titlePlaceholder')}
                className="w-full rounded-md border border-line bg-ground px-2.5 py-1.5 text-xs text-fg placeholder-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="task-specref-select" className="text-xs font-medium text-fg">
                  {t('tasks.specRefLabel')}
                </label>
                <select
                  id="task-specref-select"
                  value={specRef}
                  onChange={(e) => setSpecRef(e.target.value)}
                  className="w-full rounded-md border border-line bg-ground px-2 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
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
                <label htmlFor="task-class-select" className="text-xs font-medium text-fg">
                  {t('tasks.classLabel')}
                </label>
                <select
                  id="task-class-select"
                  value={taskClass}
                  onChange={(e) => setTaskClass(e.target.value as '' | TaskClass)}
                  className="w-full rounded-md border border-line bg-ground px-2 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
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
              <p className="text-xs text-crit">
                {createTaskMutation.error instanceof Error
                  ? createTaskMutation.error.message
                  : String(createTaskMutation.error)}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={title.trim().length === 0 || createTaskMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg hover:brightness-110 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              {createTaskMutation.isPending ? t('tasks.creating') : t('tasks.createSubmit')}
            </button>
          </form>

          {/* Tasks list */}
          <section className="space-y-2 rounded-lg border border-line bg-panel/60 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">{t('tasks.listTitle')}</h2>
              <span className="text-xs text-muted">{tasks.length}</span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedTaskId(null)}
              className={`w-full rounded-md border px-3 py-2 text-left text-xs transition ${
                selectedTaskId === null
                  ? 'border-accent/70 bg-accent-soft text-fg'
                  : 'border-line bg-ground/50 text-muted hover:border-line-strong hover:text-fg'
              }`}
            >
              {t('tasks.projectScope')}
            </button>

            {tasksQuery.isLoading ? (
              <p className="text-xs text-muted">{t('tasks.loading')}</p>
            ) : tasks.length === 0 ? (
              <p className="text-xs text-muted">{t('tasks.emptyList')}</p>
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
                            ? 'border-accent/80 bg-surface-2'
                            : 'border-line bg-ground/50 hover:border-line-strong'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-fg">{task.title}</span>
                          {task.class ? (
                            <span className="rounded border border-line-strong bg-panel px-1.5 py-0.5 font-code text-[10px] text-accent">
                              {task.class}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 font-code text-[11px] text-subtle">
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
              verifySteps={visibleSteps}
              isVerifying={verifyMutation.isPending}
              verifyResult={visibleVerify}
              verifyError={showingVerify ? verifyError : null}
              onRunVerify={(taskId) => verifyMutation.mutate(taskId)}
            />
          ) : (
            <>
              <VerifyProgressPanel
                verifySteps={visibleSteps}
                verifyResult={visibleVerify}
                verifyError={showingVerify ? verifyError : null}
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
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const { t } = useT();

  if (!activeProjectId) {
    return (
      <div className="space-y-3 p-6">
        <h1 className="text-xl font-semibold tracking-tight text-fg">{t('nav.tasks')}</h1>
        <div className="rounded-lg border border-line bg-panel/60 p-6 text-sm text-muted">
          {t('tasks.noActiveProject')}
        </div>
      </div>
    );
  }

  return <TasksWorkspace key={activeProjectId} projectId={activeProjectId} />;
}

export default TasksView;

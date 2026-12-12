import type { DispatchTarget, OperationalAttempt, RoutingRole } from '@hs/protocol';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { WarmthChip } from '../sessions/WarmthChip';
import { planKey, TaskPlanView } from '../tasks/TaskPlanView';
import { ContextResources, IsolatedDraft } from './ContextResources';
import { QuotaContinuation } from './Intelligence';
import { DeliveryRating } from './NextControls';
import { openRunInDock, runKey } from './queries';
import { runButton } from './RunDetails';

function useOperations(projectId: string, taskId?: string, enabled = true) {
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  return useQuery({
    queryKey: [...runKey(projectId), 'operational', taskId],
    enabled: ready && projectId !== '' && enabled,
    queryFn: () => coreCall('operations.list', { projectId, taskId }),
  });
}

export function OperationalLaunch({
  projectId,
  target,
  prompt,
  role = 'implementation',
  coordinator,
  resumeRun,
  readOnly = false,
  onStarted,
}: {
  projectId: string;
  target: DispatchTarget | null;
  prompt: string;
  role?: RoutingRole;
  coordinator?: 'copilot' | 'semi_autonomous';
  resumeRun?: OperationalAttempt | null;
  readOnly?: boolean;
  onStarted?: (run: OperationalAttempt) => void;
}) {
  const { t } = useT();
  const id = useId();
  const [open, setOpen] = useState(Boolean(resumeRun));
  const [taskId, setTaskId] = useState(resumeRun?.taskId ?? '');
  const [stepId, setStepId] = useState('');
  const [access, setAccess] = useState<'read_only' | 'isolated_write'>('read_only');
  const [native, setNative] = useState(false);
  const [preparedPrompt, setPreparedPrompt] = useState('');
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const tasks = useQuery({
    queryKey: ['tasks', projectId],
    enabled: ready && open,
    queryFn: () => coreCall('tasks.list', { projectId }),
  });
  const checkpointId =
    resumeRun?.taskId === taskId ? (resumeRun?.checkpointId ?? undefined) : undefined;
  const previousRunId = resumeRun?.status === 'done' ? resumeRun.id : undefined;
  const plan = useQuery({
    queryKey: planKey(projectId, taskId),
    enabled: ready && open && !!taskId,
    queryFn: () => coreCall('taskPlan.get', { projectId, taskId }),
  });
  const prepare = useMutation({
    mutationFn: async () => {
      if (!target?.effort) throw new Error(t('ops.selectTarget'));
      return coreCall('dispatch.operation.prepare', {
        projectId,
        taskId,
        prompt,
        checkpointId,
        previousRunId,
        stepId: !resumeRun && stepId ? stepId : undefined,
        access,
        role,
        coordinator,
        resume: previousRunId || (checkpointId && native) ? 'native' : 'capsule',
        target: { ...target, serviceTier: 'standard' },
      });
    },
  });
  const confirm = useMutation({
    mutationFn: (proposalId: string) =>
      coreCall('dispatch.operation.confirm', { projectId, proposalId }),
    onSuccess: (run) => {
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
      void client.invalidateQueries({ queryKey: ['tasks', projectId] });
      openRunInDock(run);
      onStarted?.(run);
    },
  });
  const proposal = prepare.data;
  const sameDraft =
    proposal &&
    proposal.taskId === taskId &&
    proposal.target.provider === target?.provider &&
    proposal.target.model === target?.model &&
    proposal.target.effort === target?.effort &&
    preparedPrompt === prompt.trim() &&
    proposal.access === access &&
    proposal.role === role &&
    proposal.coordinator === coordinator &&
    proposal.resume === (previousRunId || (checkpointId && native) ? 'native' : 'capsule') &&
    (proposal.stepId ?? '') === stepId &&
    (proposal.checkpointId ?? undefined) === checkpointId;
  const error = prepare.error ?? confirm.error;

  return (
    <details
      open={open}
      className="space-y-2 border-t border-line px-3 py-2 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium text-fg">{t('ops.launch')}</summary>
      <p className="text-muted">{t('ops.launchHelp')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-muted">
          {t('runs.task')}
        </label>
        <select
          id={id}
          value={taskId}
          onChange={(e) => {
            setTaskId(e.target.value);
            setStepId('');
            setNative(false);
          }}
          disabled={Boolean(resumeRun)}
          className="max-w-full rounded border border-line bg-ground px-2 py-1.5"
        >
          <option value="">{t('runs.chooseTask')}</option>
          {Array.isArray(tasks.data) &&
            tasks.data.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
        </select>
        {!resumeRun && Array.isArray(plan.data?.steps) && plan.data.steps.length > 0 && (
          <select
            aria-label={t('plan.stepTitle')}
            className="rounded border border-line bg-ground p-1.5"
            value={stepId}
            onChange={(event) => setStepId(event.currentTarget.value)}
          >
            <option value="">{t('plan.noStep')}</option>
            {plan.data.steps
              .filter(
                (step) =>
                  step.state !== 'done' &&
                  step.state !== 'blocked' &&
                  step.dependencies.every(
                    (id) => plan.data?.steps.find((item) => item.id === id)?.state === 'done',
                  ),
              )
              .map((step) => (
                <option key={step.id} value={step.id}>
                  {step.title}
                </option>
              ))}
          </select>
        )}
        {role === 'implementation' && !coordinator && !readOnly && (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={access === 'isolated_write'}
              onChange={(event) =>
                setAccess(event.currentTarget.checked ? 'isolated_write' : 'read_only')
              }
            />
            {t('next.isolatedWrite')}
          </label>
        )}
        {checkpointId && !coordinator && (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={native}
              onChange={(event) => setNative(event.currentTarget.checked)}
            />
            {t('next.nativeResume')}
          </label>
        )}
        <button
          type="button"
          className={runButton}
          disabled={
            !ready ||
            !taskId ||
            !target?.effort ||
            !prompt.trim() ||
            prepare.isPending ||
            confirm.isPending
          }
          onClick={() => {
            confirm.reset();
            setPreparedPrompt(prompt.trim());
            prepare.mutate();
          }}
        >
          {t('ops.prepare')}
        </button>
      </div>
      {checkpointId && (
        <p className="break-words text-muted">
          {t('runs.fromCheckpoint')} <code>{checkpointId}</code>
        </p>
      )}
      {sameDraft && (
        <div className="space-y-1.5" aria-live="polite">
          <p className="text-muted">{t(`ops.admission.${proposal.authorization}`)}</p>
          {proposal.authorization === 'requires_confirmation' && !confirm.isSuccess && (
            <button
              type="button"
              className={runButton}
              disabled={confirm.isPending}
              onClick={() => confirm.mutate(proposal.id)}
            >
              {t('ops.confirm')}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </p>
      )}
    </details>
  );
}

export function OperationalDetails({ projectId, runId }: { projectId: string; runId: string }) {
  const { t, locale } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const run = useQuery({
    queryKey: [...runKey(projectId), 'operational', runId],
    enabled: ready,
    queryFn: () => coreCall('operations.get', { projectId, runId }),
  });
  const events = useInfiniteQuery({
    queryKey: [...runKey(projectId), 'operational', runId, 'events'],
    enabled: ready && run.isSuccess,
    queryFn: ({ pageParam }) =>
      coreCall('runs.events', { projectId, runId, after: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const stop = useMutation({
    mutationFn: () => coreCall('operations.stop', { projectId, runId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  const verify = useMutation({
    mutationFn: (taskId: string) =>
      coreCall('verify.run', { projectId, taskId, operationalRunId: runId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(projectId) }),
  });
  const sessions = useQuery({
    queryKey: ['sessions', 'list', projectId],
    enabled: ready && run.isSuccess,
    queryFn: () => coreCall('sessions.list', { projectId }),
  });
  if (run.isError)
    return (
      <p className="p-3 text-xs text-crit" role="alert">
        {t('ops.readError')}
      </p>
    );
  if (!run.data) return <p className="p-3 text-xs text-muted">{t('runs.loading')}</p>;
  const row = run.data;
  const session = Array.isArray(sessions.data)
    ? sessions.data.find((entry) => entry.id === row.sessionId)
    : undefined;
  return (
    <div className="min-h-0 space-y-2 overflow-y-auto break-words p-3 text-xs">
      <p>
        {formatProviderName(row.provider)} · {row.model} · {t(`ops.status.${row.status}`)}
      </p>
      <p className="font-code text-muted">
        {row.runtime} · {row.worktree}
      </p>
      {session && <WarmthChip warmth={session.warmth} />}
      {row.result && <p className="whitespace-pre-wrap">{row.result}</p>}
      {row.error && (
        <p className="text-crit" role="alert">
          {row.failureDetail ?? row.error}
        </p>
      )}
      {row.checkpointId && (
        <p className="text-muted">
          {t('runs.checkpoint')} · {row.checkpointId}
        </p>
      )}
      {row.queue && (
        <p className="text-muted">
          {t(`ops.queue.${row.queue.state}`)} ·{' '}
          {new Date(row.queue.nextCheckAt).toLocaleString(locale)}
        </p>
      )}
      <QuotaContinuation run={row} />
      {row.access === 'isolated_write' && <AssistedRewind run={row} />}
      <ApprovalCards projectId={projectId} runId={runId} active={row.status === 'running'} />
      <DeliveryRating key={row.id} run={row} />
      {row.access === 'isolated_write' && row.status === 'done' && (
        <IsolatedDraft projectId={projectId} taskId={row.taskId} runId={row.id} />
      )}
      <ContextResources projectId={projectId} taskId={row.taskId} sessionId={row.sessionId} />
      <TaskPlanView projectId={projectId} taskId={row.taskId} />
      {row.worktree &&
        (row.status === 'done' || row.status === 'interrupted' || row.status === 'failed') && (
          <WorktreeRetirement projectId={projectId} runId={runId} />
        )}
      {(row.status === 'running' || row.status === 'starting') && (
        <button
          type="button"
          className={runButton}
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          {t('ops.stop')}
        </button>
      )}
      {row.status === 'done' && row.worktree && (
        <button
          type="button"
          className={runButton}
          disabled={verify.isPending}
          onClick={() => verify.mutate(row.taskId)}
        >
          {t('tasks.verifyRun')}
        </button>
      )}
      {verify.data && <p role="status">{verify.data.status}</p>}
      {(stop.error || verify.error) && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(stop.error ?? verify.error).message}
        </p>
      )}
      <h3 className="font-medium">{t('runs.events')}</h3>
      <ul className="space-y-1 text-muted">
        {events.data?.pages
          .flatMap((page) => page.events)
          .map((event) => {
            const tool = (event.payload as { tool?: unknown } | null)?.tool;
            return (
              <li key={event.eventId}>
                {new Date(event.ts).toLocaleTimeString(locale)} · {event.type}
                {typeof tool === 'string' && ` · ${tool}`}
              </li>
            );
          })}
      </ul>
      {events.hasNextPage && (
        <button
          type="button"
          className={runButton}
          disabled={events.isFetchingNextPage}
          onClick={() => void events.fetchNextPage()}
        >
          {t('runs.moreEvents')}
        </button>
      )}
    </div>
  );
}

function WorktreeRetirement({ projectId, runId }: { projectId: string; runId: string }) {
  const { t } = useT();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const preview = useQuery({
    queryKey: [...runKey(projectId), runId, 'worktree-retention'],
    enabled: open,
    queryFn: () => coreCall('storage.worktree.preview', { projectId, runId }),
  });
  const remove = useMutation({
    mutationFn: (digest: string) =>
      coreCall('storage.worktree.remove', { projectId, runId, digest }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: runKey(projectId) });
    },
  });
  return (
    <details
      className="rounded border border-line p-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">{t('storage.worktree')}</summary>
      {preview.data?.reasons?.map((reason) => (
        <p key={reason}>{t(`storage.reason.${reason}` as Parameters<typeof t>[0])}</p>
      ))}
      {preview.data && !preview.data.reasons.length && (
        <button
          className={runButton}
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            if (preview.data) remove.mutate(preview.data.digest);
          }}
        >
          {t('storage.worktreeRemove')}
        </button>
      )}
      {(preview.error || remove.error) && (
        <p role="alert">{coreErrorInfo(preview.error ?? remove.error).message}</p>
      )}
    </details>
  );
}

function AssistedRewind({ run }: { run: OperationalAttempt }) {
  const { t } = useT();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const key = [...runKey(run.projectId), 'rewinds', run.id];
  const source = { projectId: run.projectId, runId: run.id };
  const history = useQuery({
    queryKey: key,
    enabled: open,
    queryFn: () => coreCall('workspace.rewinds', source),
  });
  const inspect = useMutation({ mutationFn: () => coreCall('workspace.rewindPlan', source) });
  const candidates = useQuery({
    queryKey: [...key, 'recovery', recovery],
    enabled: open && recovery !== null,
    queryFn: () =>
      coreCall('workspace.recoveryPlan', { ...source, checkpointId: recovery ?? '', paths: [] }),
  });
  const restore = useMutation({
    mutationFn: async ({ checkpointId, paths }: { checkpointId: string; paths: string[] }) => {
      const request = { ...source, checkpointId, paths };
      const plan = await coreCall('workspace.recoveryPlan', request);
      return coreCall('workspace.recoverFiles', { ...request, digest: plan.digest });
    },
    onSuccess: () => {
      setRecovery(null);
      setPicked([]);
      void client.invalidateQueries({ queryKey: runKey(run.projectId) });
    },
  });
  const apply = useMutation({
    mutationFn: (digest: string) => coreCall('workspace.rewind', { ...source, digest }),
    onSuccess: () => {
      inspect.reset();
      void client.invalidateQueries({ queryKey: runKey(run.projectId) });
    },
  });
  const allowed =
    !run.queue &&
    !run.continuedByRunId &&
    ['failed', 'interrupted', 'reconciliation_required'].includes(run.status);
  if (!allowed && run.status !== 'done') return null;
  const error = inspect.error ?? apply.error ?? history.error ?? candidates.error ?? restore.error;
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded border border-line p-2"
    >
      <summary className="cursor-pointer font-medium">{t('rewind.title')}</summary>
      {open && (
        <div className="mt-2 space-y-2">
          {allowed && (
            <button
              type="button"
              className={runButton}
              disabled={inspect.isPending || apply.isPending}
              onClick={() => inspect.mutate()}
            >
              {t('rewind.preview')}
            </button>
          )}
          {inspect.data && (
            <div className="space-y-2">
              <p className="text-muted">{t('rewind.preserve')}</p>
              <code>{inspect.data.baseSha}</code>
              <ul className="max-h-36 overflow-auto">
                {inspect.data.paths.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={runButton}
                disabled={apply.isPending}
                onClick={() => {
                  if (inspect.data) apply.mutate(inspect.data.digest);
                }}
              >
                {t('rewind.confirm')}
              </button>
            </div>
          )}
          {history.data?.map((item) => (
            <div key={item.checkpointId} className="space-y-1 break-all text-muted">
              <p>
                {t('rewind.previous')} <code>{item.previousPath}</code>
              </p>
              {allowed && (
                <button
                  type="button"
                  className={runButton}
                  disabled={restore.isPending}
                  onClick={() => {
                    setPicked([]);
                    setRecovery(item.checkpointId);
                  }}
                >
                  {t('rewind.chooseFiles')}
                </button>
              )}
            </div>
          ))}
          {candidates.data && (
            <fieldset className="space-y-2">
              <legend className="font-medium">{t('rewind.chooseFiles')}</legend>
              <ul className="max-h-40 overflow-auto">
                {candidates.data.paths.map((path) => (
                  <li key={path}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={picked.includes(path)}
                        disabled={
                          restore.isPending || (!picked.includes(path) && picked.length >= 40)
                        }
                        onChange={(event) =>
                          setPicked(
                            event.currentTarget.checked
                              ? [...picked, path]
                              : picked.filter((item) => item !== path),
                          )
                        }
                      />
                      <code className="break-all">{path}</code>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={runButton}
                disabled={!recovery || !picked.length || restore.isPending}
                onClick={() => {
                  if (recovery) restore.mutate({ checkpointId: recovery, paths: picked });
                }}
              >
                {t('rewind.restoreFiles')}
              </button>
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
        </div>
      )}
    </details>
  );
}

export function ApprovalCards({
  projectId,
  runId,
  active,
}: {
  projectId: string;
  runId: string;
  active: boolean;
}) {
  const { t } = useT();
  const client = useQueryClient();
  const key = [...runKey(projectId), 'approvals', runId];
  const approvals = useQuery({
    queryKey: key,
    enabled: active,
    refetchInterval: active ? 750 : false,
    queryFn: () => coreCall('approvals.list', { projectId, runId }),
  });
  const resolve = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      coreCall('approvals.resolve', { projectId, runId, id, approve }),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  if (active && approvals.isError) return <p role="alert">{t('direct.approvalError')}</p>;
  if (!active || !approvals.data?.length) return null;
  return (
    <section aria-label={t('bridge.approvals')} className="space-y-2" aria-live="polite">
      {approvals.data.map((card) => (
        <div key={card.id} className="space-y-3 rounded-xl border border-warn/50 bg-panel p-4">
          <div className="flex items-center gap-2 text-warn">
            <span className="hs-brand-mark" aria-hidden="true">
              {'HS'}
            </span>
            {t('bridge.approvals')}
          </div>
          <p className="font-medium">
            {t(
              card.operation === 'browser'
                ? 'browser.name'
                : card.operation === 'project_command'
                  ? 'direct.command'
                  : card.operation === 'read_file'
                    ? 'bridge.readFile'
                    : card.operation === 'project_patch'
                      ? 'direct.projectPatch'
                      : 'bridge.patch',
            )}
          </p>
          {card.remoteReview && <p className="text-accent">{t('tools.remote')}</p>}
          <p className="break-all whitespace-pre-line font-code">{card.paths.join('\n')}</p>
          {resolve.isError && resolve.variables?.id === card.id && (
            <p role="alert">{t('direct.approvalExpired')}</p>
          )}
          {card.detail && (
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-code">
              {card.detail}
            </pre>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className={runButton}
              disabled={resolve.isPending}
              onClick={() => resolve.mutate({ id: card.id, approve: true })}
            >
              {t('bridge.allow')}
            </button>
            <button
              type="button"
              className={runButton}
              disabled={resolve.isPending}
              onClick={() => resolve.mutate({ id: card.id, approve: false })}
            >
              {t('bridge.decline')}
            </button>
          </div>
        </div>
      ))}
      {resolve.error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(resolve.error).message}
        </p>
      )}
    </section>
  );
}

export function OperationalHistory({ projectId, taskId }: { projectId: string; taskId?: string }) {
  const { t } = useT();
  const entries = useOperations(projectId, taskId);
  if (!Array.isArray(entries.data) || !entries.data.length) return null;
  const open = (run: OperationalAttempt) => openRunInDock(run);
  return (
    <section className="space-y-2 rounded-lg border border-line bg-panel/50 p-3 text-xs">
      <h3 className="font-semibold">{t('ops.history')}</h3>
      <ul className="space-y-2">
        {entries.data.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-2">
            <span>
              {formatProviderName(row.provider)} · {row.model} · {t(`ops.status.${row.status}`)}
            </span>
            <button type="button" className={runButton} onClick={() => open(row)}>
              {t('runs.openDock')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
